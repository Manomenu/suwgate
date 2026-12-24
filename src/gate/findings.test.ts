import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Gh } from "./ciHistory.ts";
import { findingsOf, openGardenPulls, parseFindings, readMergedPulls, readOpenPulls } from "./findings.ts";
import { formatReviewKinds, kindOf, REVIEW_KINDS } from "./reviewKinds.ts";

let parent = "";
let counter = 0;

function repository(): string {
    counter += 1;
    const root = path.join(parent, `repo-${counter}`);
    execFileSync("git", ["init", "-q", "-b", "master", root]);
    return root;
}

type Answers = (path: string) => unknown;

function rest(answers: Answers): { run: Gh; asked: string[] } {
    const asked: string[] = [];
    const run: Gh = (_root, [command = "", url = ""]) => {
        if (command !== "api") return Promise.resolve({ ok: false, stdout: "", stderr: "HTTP 403: only the REST API answers here\n" });
        const path = url.replace("repos/{owner}/{repo}/", "");
        asked.push(path);
        return Promise.resolve({ ok: true, stdout: JSON.stringify(answers(path)), stderr: "" });
    };
    return { run, asked };
}

interface Given {
    number: number;
    mergedAt: string | null;
    body: string;
    title?: string;
    mergeCommit?: string;
    files?: string[];
}

function github(pulls: readonly Given[]) {
    const listed = pulls.map((pull) => ({
        number: pull.number,
        title: pull.title ?? "A change",
        body: pull.body,
        head: { ref: `feature/${pull.number}` },
        created_at: pull.mergedAt ?? "2026-12-01T00:00:00Z",
        updated_at: pull.mergedAt ?? "2026-12-31T00:00:00Z",
        merged_at: pull.mergedAt,
        merge_commit_sha: pull.mergeCommit ?? null,
    }));
    return rest((path) => {
        const files = /^pulls\/(\d+)\/files/.exec(path)?.[1];
        if (files !== undefined) return pulls.find((pull) => pull.number === Number(files))?.files?.map((filename) => ({ filename })) ?? [];
        const page = Number(/[?&]page=(\d+)/.exec(path)?.[1]);
        return listed.toSorted((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice((page - 1) * 100, page * 100);
    });
}

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-findings-"));
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

describe("review kinds", () => {
    it("AC-dashboard-54: suwgate review-kinds prints the closed list, as text and as data", () => {
        const cli = path.join(import.meta.dirname, "..", "cli.ts");
        const text = execFileSync("node", [cli, "review-kinds"], { encoding: "utf8" });
        const data = JSON.parse(execFileSync("node", [cli, "review-kinds", "--json"], { encoding: "utf8" })) as unknown;

        expect(data).toEqual(REVIEW_KINDS);
        expect(text.trimEnd()).toBe(formatReviewKinds());
    });

    it("lists a closed set that ends in other and maps an unknown word to other", () => {
        expect(REVIEW_KINDS.at(-1)?.kind).toBe("other");
        expect(kindOf(" Weak Test ")).toBe("weak test");
        expect(kindOf("typo in a name")).toBe("other");
        expect(formatReviewKinds().split("\n")).toHaveLength(REVIEW_KINDS.length);
    });
});

describe("parseFindings", () => {
    it("reads kind, severity, guard, text and location of each line of the section", () => {
        const body = [
            "Summary",
            "",
            "## Review findings",
            "- weak test · should-fix · a test at the boundary · the sum is never asserted (src/a.ts:12)",
            "- surprise · nit · none · a name · with a dot (src/b.ts:3)",
            "- hidden failure · blocker · lint rule · catch drops the error",
            "",
            "## Other",
            "- not · a · finding",
        ].join("\n");

        expect(parseFindings(body, 7, "2026-12-10T00:00:00Z").findings).toEqual([
            {
                kind: "weak test",
                severity: "should-fix",
                guard: "a test at the boundary",
                text: "the sum is never asserted",
                location: "src/a.ts:12",
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
                fixed: true,
                why: null,
            },
            {
                kind: "other",
                severity: "nit",
                guard: "none",
                text: "a name · with a dot",
                location: "src/b.ts:3",
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
                fixed: true,
                why: null,
            },
            {
                kind: "hidden failure",
                severity: "blocker",
                guard: "lint rule",
                text: "catch drops the error",
                location: null,
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
                fixed: true,
                why: null,
            },
        ]);
    });

    it("AC-dashboard-54: leaves out the old section of guard candidates, which has no kinds, and reads the single line none as a review with no finding", () => {
        expect(parseFindings("## Guard candidates\n- a guard · a finding (f.ts:1)\n", 3, "2026-12-01T00:00:00Z")).toEqual({
            reviewed: false,
            findings: [],
        });
        expect(parseFindings("## Review findings\nnone\n", 3, "2026-12-01T00:00:00Z")).toEqual({ reviewed: true, findings: [] });
        expect(parseFindings("no section", 3, "2026-12-01T00:00:00Z")).toEqual({ reviewed: false, findings: [] });
    });

    it("AC-dashboard-60: reads whether the pull request fixed each finding and why it left one, and counts a line without it as fixed", () => {
        const body = [
            "## Review findings",
            "- weak test · nit · none · a (a.ts:1) · fixed",
            "- loose type · nit · none · b (b.ts:2) · left: the type comes from a library",
            "- surprise · nit · none · c (c.ts:3)",
        ].join("\n");

        expect(parseFindings(body, 1, "2026-12-01T00:00:00Z").findings.map((one) => [one.text, one.location, one.fixed, one.why])).toEqual([
            ["a", "a.ts:1", true, null],
            ["b", "b.ts:2", false, "the type comes from a library"],
            ["c", "c.ts:3", true, null],
        ]);
    });

    it("AC-dashboard-60: reads a finding left unfixed in free text, on its line or as the list under it or under such a heading, and never none, when the description has no findings section", () => {
        const left = (body: string) =>
            parseFindings(body, 4, "2026-12-01T00:00:00Z").findings.map((one) => [one.text, one.kind, one.fixed]);

        expect(left("CI green. Review findings left unfixed: `Scope.Ran` lets any holder add an entry (nit).")).toEqual([
            ["`Scope.Ran` lets any holder add an entry (nit).", "other", false],
        ]);
        expect(left("Left unfixed after review (the owner decides):\n- should-fix: a\n- nit: b\n\nmore text")).toEqual([
            ["should-fix: a", "other", false],
            ["nit: b", "other", false],
        ]);
        expect(left("## What remains (review findings left unfixed)\n\n- nit · c\n\n## Guard candidates\n- d")).toEqual([
            ["nit · c", "other", false],
        ]);
        expect(left("Behaviour unchanged. Review findings left unfixed: none (small change, no review).")).toEqual([]);
        expect(left("Review: nothing was left unfixed: all three fixed.")).toEqual([]);
        expect(parseFindings("## Review findings\nnone\n\nReview findings left unfixed: a", 4, "2026-12-01T00:00:00Z")).toEqual({
            reviewed: true,
            findings: [],
        });
    });
});

describe("readMergedPulls", () => {
    it("reads every page the first time, then only the pages newer than the last pull request it kept, and never reads a kept pull request again", async () => {
        const root = repository();
        const old = Array.from({ length: 150 }, (_, index) => ({
            number: index + 1,
            mergedAt: new Date(Date.UTC(2026, 8, 1) + index * 3_600_000).toISOString(),
            body: "## Review findings\n- weak test · nit · none · a (x:1)",
        }));
        const first = github([...old, { number: 200, mergedAt: null, body: "closed without a merge" }]);
        const one = await readMergedPulls(root, first.run);
        const second = github([
            ...old.map((pull) => ({ ...pull, body: "edited" })),
            { number: 201, mergedAt: "2026-12-12T10:00:00Z", body: "## Review findings\n- loose type · nit · none · b (y:2)" },
        ]);
        const two = await readMergedPulls(root, second.run);

        const lists = (asked: readonly string[]) => asked.filter((path) => path.startsWith("pulls?")).length;
        expect(one.pulls).toHaveLength(150);
        expect(lists(first.asked)).toBe(2);
        expect(lists(second.asked)).toBe(1);
        expect(second.asked.filter((path) => path.includes("/files"))).toEqual(["pulls/201/files?per_page=100&page=1"]);
        expect(two.pulls.at(-1)).toMatchObject({ number: 201, branch: "feature/201" });
        expect(findingsOf(two).findings.map((finding) => finding.kind)).toEqual([...old.map(() => "weak test"), "loose type"]);
    });

    it("answers with every pull request also when the time for their files is over, and reads the missing files the next time", async () => {
        const root = repository();
        const { run } = github([{ number: 1, mergedAt: "2026-12-10T10:00:00Z", body: "", files: ["a.ts"] }]);

        expect((await readMergedPulls(root, run, 0)).pulls.map((pull) => [pull.number, pull.files])).toEqual([[1, []]]);
        expect((await readMergedPulls(root, run)).pulls.map((pull) => [pull.number, pull.files])).toEqual([[1, ["a.ts"]]]);
    });

    it("takes the files of a pull request from its squash commit when the clone has it, else from GitHub, also for the last commit of a rebase", async () => {
        const root = repository();
        const inRoot = (...args: string[]) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" }).trim();
        inRoot("commit", "-q", "--allow-empty", "-m", "start");
        writeFileSync(path.join(root, "local.ts"), "");
        inRoot("add", ".");
        inRoot("commit", "-q", "-m", "one (#1)");
        const squashed = inRoot("rev-parse", "HEAD");
        inRoot("commit", "-q", "--allow-empty", "-m", "the last of three");
        const at = "2026-12-10T10:00:00Z";
        const { run, asked } = github([
            { number: 1, mergedAt: at, body: "", mergeCommit: squashed },
            { number: 2, mergedAt: at, body: "", mergeCommit: "0".repeat(40), files: ["remote.ts"] },
            { number: 3, mergedAt: at, body: "", mergeCommit: inRoot("rev-parse", "HEAD"), files: ["first.ts", "last.ts"] },
        ]);

        const read = await readMergedPulls(root, run);

        expect(read.pulls.map((pull) => pull.files)).toEqual([["local.ts"], ["remote.ts"], ["first.ts", "last.ts"]]);
        expect(asked.filter((path) => path.includes("/files"))).toEqual([
            "pulls/2/files?per_page=100&page=1",
            "pulls/3/files?per_page=100&page=1",
        ]);
    });

    it("AC-dashboard-54, AC-dashboard-79: takes a pull request with no findings and no word of a skipped review for a missing one, from the first recorded on", async () => {
        const pull = (number: number, body: string) => ({ number, mergedAt: `2026-12-1${number}T10:00:00Z`, body });
        const read = await readMergedPulls(
            repository(),
            github([
                pull(0, "before the first record"),
                pull(1, "## Review findings\n- weak test · nit · none · a (x:1) · fixed"),
                pull(2, "Reviewed by a separate agent, all fixed."),
                pull(3, "## Review findings\nno review: small change (12 lines of code, no spec)"),
                pull(4, "Small change (3 lines of code, no spec): no simplify, no review"),
                pull(5, "## Review findings\nnone"),
            ]).run,
        );

        expect(findingsOf(read).silent).toEqual([{ number: 2, at: "2026-12-12T10:00:00Z" }]);
    });

    it("AC-dashboard-51: marks a pull request a bug fix when its description says so on a line of its own, or its title or its commit on master starts with fix:", async () => {
        const root = repository();
        const at = "2026-12-10T10:00:00Z";
        const inRoot = (...args: string[]) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" }).trim();
        inRoot("commit", "-q", "--allow-empty", "-m", "fix: the list keeps its order (#6)");
        const squashed = inRoot("rev-parse", "HEAD");

        const read = await readMergedPulls(
            root,
            github([
                { number: 1, mergedAt: at, body: "Summary\n\nBehaviour unchanged: bug fix, restores what the spec says." },
                { number: 2, mergedAt: at, body: "**Kind:** bug fix" },
                { number: 3, mergedAt: at, body: "Not a bug fix: a new feature." },
                { number: 4, mergedAt: at, body: "", title: "fix(api): the list keeps its order" },
                { number: 5, mergedAt: at, body: "", title: "Fix the order of the list" },
                { number: 6, mergedAt: at, body: "", title: "Keep the order", mergeCommit: squashed },
            ]).run,
        );

        expect(read.pulls.map((pull) => [pull.number, pull.bugFix])).toEqual([
            [1, true],
            [2, true],
            [3, false],
            [4, true],
            [5, false],
            [6, true],
        ]);
    });

    it("AC-garden-trigger-6: takes a merged pull request for a cleaning by its branch or by a title that starts with Garden:, whatever its branch", async () => {
        const at = "2026-12-10T10:00:00Z";
        const read = await readMergedPulls(
            repository(),
            github([
                { number: 1, mergedAt: at, body: "", title: "Garden: the docs match the code" },
                { number: 2, mergedAt: at, body: "", title: "Garden runs in a thread of its own" },
                { number: 3, mergedAt: at, body: "", title: "garden: the skill asks for a goal" },
            ]).run,
        );

        expect(read.pulls.map((pull) => [pull.number, pull.garden])).toEqual([
            [1, true],
            [2, false],
            [3, false],
        ]);
    });

    it("keeps what it read and says why when gh fails, and keeps every pull request it read for good", async () => {
        const root = repository();
        await readMergedPulls(
            root,
            github([{ number: 1, mergedAt: "2026-12-10T10:00:00Z", body: "## Review findings\n- weak test · nit · none · a" }]).run,
        );
        const failing: Gh = () => Promise.resolve({ ok: false, stdout: "", stderr: "not logged in\n" });

        const failed = await readMergedPulls(root, failing);
        const later = await readMergedPulls(root, github([]).run);

        expect(failed).toMatchObject({ state: "unavailable", reason: "not logged in" });
        expect(findingsOf(failed).findings).toHaveLength(1);
        expect(findingsOf(later).findings).toHaveLength(1);
    });
});

describe("open pull requests", () => {
    const checksOf: Record<string, { conclusion: string | null; completed_at: string | null }[]> = {
        a: [
            { conclusion: "success", completed_at: "2026-12-17T23:48:25Z" },
            { conclusion: "skipped", completed_at: "2026-12-17T23:38:44Z" },
        ],
        d: [
            { conclusion: "success", completed_at: "2026-12-17T05:00:00Z" },
            { conclusion: null, completed_at: null },
        ],
        b: [
            { conclusion: "success", completed_at: "2026-12-17T03:00:00Z" },
            { conclusion: "failure", completed_at: "2026-12-17T03:10:00Z" },
        ],
        c: [],
        e: [{ conclusion: "success", completed_at: "2026-12-17T04:00:00Z" }],
    };
    const open = [
        {
            number: 152,
            head: { ref: "feature/a", sha: "a" },
            body: "Text.\n\n## PR proof\n\nOne scenario before and after: https://claude.ai/artifact/abc",
        },
        { number: 141, head: { ref: "feature/d", sha: "d" }, body: "## PR proof\n\nhttps://claude.ai/artifact/ghi" },
        { number: 138, head: { ref: "feature/b", sha: "b" }, body: "**PR proof:** https://claude.ai/artifact/def" },
        { number: 140, head: { ref: "chore/garden-2026-12-17", sha: "c" }, body: "Behaviour unchanged: refactor, CI green." },
        { number: 139, head: { ref: "feature/e", sha: "e" }, body: "**PR proof:** https://claude.ai/artifact/jkl" },
        { number: 137, head: { ref: "claude/thread-x", sha: "g" }, title: "Garden: the docs match the code", body: "" },
    ];
    const github = () =>
        rest((path) => {
            const [, commit = "", what = ""] = /^commits\/(\w+)\/([\w-]+)/.exec(path) ?? [];
            if (what === "check-runs") return { check_runs: checksOf[commit] ?? [] };
            if (what === "status") return { statuses: commit === "e" ? [{ state: "failure", updated_at: "2026-12-17T04:10:00Z" }] : [] };
            return open;
        });
    const offline: Gh = () => Promise.resolve({ ok: false, stdout: "", stderr: "no network" });

    it("AC-dashboard-74: finds a PR proof link in the description and calls CI green only when every check and status passed and none still runs, with the time the last one finished", async () => {
        expect(await readOpenPulls("/repo", github().run)).toEqual([
            { number: 152, branch: "feature/a", proof: true, green: true, checkedAt: "2026-12-17T23:48:25Z" },
            { number: 141, branch: "feature/d", proof: true, green: false, checkedAt: "2026-12-17T05:00:00Z" },
            { number: 138, branch: "feature/b", proof: true, green: false, checkedAt: "2026-12-17T03:10:00Z" },
            { number: 140, branch: "chore/garden-2026-12-17", proof: false, green: false, checkedAt: null },
            { number: 139, branch: "feature/e", proof: true, green: false, checkedAt: "2026-12-17T04:10:00Z" },
            { number: 137, branch: "claude/thread-x", proof: false, green: false, checkedAt: null },
        ]);
        expect(await readOpenPulls("/repo", offline)).toEqual([]);
    });

    it("AC-garden-trigger-5: finds the open cleaning pull requests by their branch or their title, and says it does not know when GitHub does not answer", async () => {
        expect(await openGardenPulls("/repo", github().run)).toEqual([
            { number: 140, branch: "chore/garden-2026-12-17" },
            { number: 137, branch: "claude/thread-x" },
        ]);
        expect(await openGardenPulls("/repo", offline)).toBeNull();
    });
});
