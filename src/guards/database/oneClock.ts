import type { Finding, Guard, GuardContext } from "../../gate/contract.ts";
import { branchPoint, git, MAIN_BRANCHES } from "./branchDiff.ts";

const SQL_CLOCK_WORDS = [
    "current_timestamp",
    "current_date",
    "current_time",
    "localtimestamp",
    "localtime",
    "transaction_timestamp",
    "statement_timestamp",
    "clock_timestamp",
    "timeofday",
];
const SQL_CLOCK_IN_SCRIPT = new RegExp(`\\bnow\\s*\\(\\s*\\)|\\b(?:${SQL_CLOCK_WORDS.join("|")})\\b`, "i");
const SQL_CASED_WORDS = [...SQL_CLOCK_WORDS, ...SQL_CLOCK_WORDS.map((word) => word.toUpperCase())];
const SQL_CLOCK_IN_CSHARP = new RegExp(`\\b(?:now|NOW)\\s*\\(\\s*\\)|\\b(?:${SQL_CASED_WORDS.join("|")})\\b`);
const BROWSER_CLOCK = /\bnew\s+Date\s*\(\s*\)|\bDate\.now\s*\(|\bTemporal\.Now\b/;
const WEB_CODE = /\.[cm]?[jt]sx?$/;
const WEB_TEST = /\.(test|spec|e2e|visual|stories)\.[cm]?[jt]sx?$/;

const SQL_FIX =
    "the database reads the machine's clock here, so a replay or a test that sets the day gets a different time: pass the time of the injected TimeProvider as a parameter (@now = clock.GetUtcNow()) and give a column no DEFAULT of the clock";
const BROWSER_FIX =
    "the browser reads its own clock here, so the page and the server can disagree on what today is: take the time from the server's clock (an endpoint that returns it) and pass it down";

function lines(text: string): { line: number; text: string }[] {
    return text.split("\n").map((line, index) => ({ line: index + 1, text: line }));
}

function addedOnBranch(root: string): ReadonlySet<string> {
    const base = branchPoint(root);
    if (base === null) return new Set();
    const diff = git(root, ["diff", "--name-status", "--no-renames", base]) ?? "";
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard"]) ?? "";
    const onMain = new Set(MAIN_BRANCHES.flatMap((branch) => (git(root, ["ls-tree", "-r", "--name-only", branch]) ?? "").split("\n")));
    return new Set(
        [
            ...diff
                .split("\n")
                .map((line) => line.split("\t"))
                .filter(([status]) => status === "A")
                .map(([, file = ""]) => file),
            ...untracked.split("\n").filter((file) => file.length > 0),
        ].filter((file) => !onMain.has(file)),
    );
}

function findingsIn(context: GuardContext, files: readonly string[], pattern: RegExp, message: string): Finding[] {
    return files.flatMap((file) =>
        lines(context.read(file))
            .filter(({ text }) => pattern.test(text))
            .map(({ line }) => ({ target: file, line, message })),
    );
}

export const oneClock: Guard = {
    id: "one-clock",
    description:
        "The app takes the time from one injected clock: no SQL clock function in C# or in a script added on the branch, and no new Date() or Date.now() in the web app's src/ outside the tests",
    profiles: ["web", "database"],
    set: "stack",
    check(context) {
        const findings: Finding[] = [];
        if (context.profiles.includes("database")) {
            const added = addedOnBranch(context.root);
            const csharp = context.files.filter((file) => file.endsWith(".cs"));
            const scripts = context.files.filter((file) => file.endsWith(".sql") && added.has(file));
            findings.push(...findingsIn(context, csharp, SQL_CLOCK_IN_CSHARP, SQL_FIX));
            findings.push(...findingsIn(context, scripts, SQL_CLOCK_IN_SCRIPT, SQL_FIX));
        }
        if (context.profiles.includes("web")) {
            const web = context.directories.web;
            const source = web === undefined ? "src/" : `${web.replace(/\/+$/, "")}/src/`;
            const code = context.files.filter((file) => file.startsWith(source) && WEB_CODE.test(file) && !WEB_TEST.test(file));
            findings.push(...findingsIn(context, code, BROWSER_CLOCK, BROWSER_FIX));
        }
        return findings;
    },
};
