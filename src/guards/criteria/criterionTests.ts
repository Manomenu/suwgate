import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Finding, Guard, GuardContext } from "../../gate/contract.ts";

export const REWORDED_FILE = "criteria-reworded.json";

const CRITERIA_FILE = "criteria.json";
const DEFAULT_SPECS = "docs/visual/spec";
const MAIN_BRANCHES = ["master", "origin/master"];
const ACCEPTANCE = /<section\b[^>]*data-role="acceptance"[^>]*>([\s\S]*?)<\/section>/g;
const ITEM = /<li\b[^>]*>([\s\S]*?)<\/li>/g;
const ID = /\bAC-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+\b/;
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm;
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };

type Criteria = ReadonlyMap<string, string>;

interface Reworded {
    id: string;
    was: string;
    now: string;
}

function git(root: string, args: readonly string[]): string | null {
    try {
        return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
    } catch {
        return null;
    }
}

function lines(output: string | null): string[] {
    return (output ?? "").split("\n").filter((line) => line.length > 0);
}

function branchPoint(root: string): string | null {
    for (const branch of MAIN_BRANCHES) {
        const base = git(root, ["merge-base", "HEAD", branch])?.trim();
        if (base !== undefined && base.length > 0) return base;
    }
    return null;
}

function plain(html: string): string {
    return html
        .replace(/<[^>]+>/g, "")
        .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITIES[name] ?? "")
        .replace(/\s+/g, " ")
        .trim();
}

export function criteriaOf(html: string): Map<string, string> {
    const found = new Map<string, string>();
    for (const section of html.matchAll(ACCEPTANCE)) {
        for (const item of (section[1] ?? "").matchAll(ITEM)) {
            const text = plain(item[1] ?? "");
            const id = ID.exec(text);
            if (id?.index === 0) found.set(id[0], text.slice(id[0].length).trim());
        }
    }
    return found;
}

function joined(specs: readonly string[]): Criteria {
    return new Map(specs.flatMap((html) => [...criteriaOf(html)]));
}

function fingerprint(text: string): string {
    return createHash("sha256").update(text).digest("hex");
}

function specsFolder(read: (file: string) => string | null): string {
    const text = read(CRITERIA_FILE);
    try {
        const specs = text === null ? undefined : (JSON.parse(text) as { specs?: unknown }).specs;
        return (typeof specs === "string" ? specs : DEFAULT_SPECS).replace(/\/+$/, "");
    } catch {
        return DEFAULT_SPECS;
    }
}

const isSpec = (folder: string) => (file: string) => file.startsWith(`${folder}/`) && file.endsWith(".html");

function changedLines(root: string, base: string, file: string): Set<number> {
    const touched = new Set<number>();
    for (const hunk of (git(root, ["diff", "-U0", "--no-color", "--no-ext-diff", base, "--", file]) ?? "").matchAll(HUNK)) {
        const start = Number(hunk[1]);
        const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
        const span = count === 0 ? [start, start + 1] : Array.from({ length: count }, (_, offset) => start + offset);
        for (const line of span) touched.add(line);
    }
    return touched;
}

export function testLines(text: string, id: string): Set<number> {
    const all = text.split("\n");
    const names = all.map((line) => ID.test(line));
    const own = new Set<number>();
    all.forEach((line, at) => {
        if (!line.includes(id)) return;
        let start = at;
        let chain = true;
        while (start > 0 && (all[start - 1] ?? "").trim() !== "" && (chain || names[start - 1] !== true)) {
            chain &&= names[start - 1] === true;
            start--;
        }
        let end = at + 1;
        while (end < all.length && names[end] === true) end++;
        while (end < all.length && names[end] !== true) end++;
        for (let line = start; line < end; line++) own.add(line + 1);
    });
    return own;
}

function testedOnBranch(root: string, base: string, files: readonly string[], present: (file: string) => string | null) {
    const before = new Map<string, string>();
    const touched = new Map<string, Set<number>>();
    const remembered = <T>(cache: Map<string, T>, file: string, load: () => T): T => {
        const value = cache.get(file) ?? load();
        cache.set(file, value);
        return value;
    };
    return (id: string): boolean =>
        files.some((file) => {
            const text = present(file);
            if (!text?.includes(id)) return remembered(before, file, () => git(root, ["show", `${base}:${file}`]) ?? "").includes(id);
            const changed = remembered(touched, file, () => changedLines(root, base, file));
            return [...testLines(text, id)].some((line) => changed.has(line));
        });
}

function confirmations(text: string | null): Record<string, string> | null {
    if (text === null) return {};
    try {
        const parsed = JSON.parse(text) as unknown;
        return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : null;
    } catch {
        return null;
    }
}

function rewordedOnBranch(was: Criteria, now: Criteria): Reworded[] {
    return [...now].flatMap(([id, text]) => {
        const before = was.get(id);
        return before === undefined || before === text ? [] : [{ id, was: before, now: text }];
    });
}

function finding(change: Reworded): Finding {
    return {
        target: change.id,
        message: `its text changed on this branch, but no test that names ${change.id} changed: it was "${change.was}" and is now "${change.now}"; make the test of ${change.id} check the new text, or, when only the wording changed, run suwgate reworded ${change.id} and commit ${REWORDED_FILE}`,
    };
}

function check(context: GuardContext): Finding[] {
    const present = (file: string): string | null => (context.files.includes(file) ? context.read(file) : null);
    const base = branchPoint(context.root);
    if (base === null) return [];
    const folder = specsFolder(present);
    const living = isSpec(folder);
    const was = joined(
        lines(git(context.root, ["ls-tree", "-r", "--name-only", base, "--", folder]))
            .filter(living)
            .map((file) => git(context.root, ["show", `${base}:${file}`]) ?? ""),
    );
    const now = joined(context.files.filter(living).map((file) => context.read(file)));
    const changes = rewordedOnBranch(was, now);
    if (changes.length === 0) return [];
    const confirmed = confirmations(present(REWORDED_FILE));
    if (confirmed === null) {
        return [
            {
                target: REWORDED_FILE,
                message:
                    "not a JSON object of criterion ids and the SHA-256 of their text: delete it and run suwgate reworded <id> again for each criterion it confirmed",
            },
        ];
    }
    const candidates = [
        ...new Set([
            ...lines(git(context.root, ["diff", "--name-only", "--no-renames", base])),
            ...lines(git(context.root, ["ls-files", "--others", "--exclude-standard"])),
        ]),
    ].filter((file) => !living(file) && file !== REWORDED_FILE && !file.endsWith(".md") && !file.startsWith("docs/"));
    const tested = testedOnBranch(context.root, base, candidates, present);
    return changes.filter((change) => confirmed[change.id] !== fingerprint(change.now) && !tested(change.id)).map(finding);
}

export const criterionTests: Guard = {
    id: "criterion-tests",
    description:
        "A criterion whose text changed on the branch has a changed test that names its id, or a confirmation in criteria-reworded.json that only its wording changed",
    profiles: "every",
    check,
};

export function confirmReworded(root: string, id: string): { exitCode: 0 | 2; message: string } {
    const read = (file: string): string | null => (existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), "utf8") : null);
    const folder = specsFolder(read);
    const specs = lines(git(root, ["ls-files", "--cached", "--others", "--exclude-standard", "--", folder])).filter(isSpec(folder));
    const text = joined(specs.map((file) => read(file) ?? "")).get(id);
    if (text === undefined)
        return { exitCode: 2, message: `suwgate reworded: no living spec in ${folder} has the criterion ${id}: name one of its ids` };
    const confirmed = confirmations(read(REWORDED_FILE));
    if (confirmed === null)
        return { exitCode: 2, message: `suwgate reworded: ${REWORDED_FILE} is not a JSON object of criterion ids: fix or delete it` };
    const entries = Object.entries({ ...confirmed, [id]: fingerprint(text) }).sort(([a], [b]) => a.localeCompare(b));
    const file = path.join(root, REWORDED_FILE);
    writeFileSync(`${file}.part`, `${JSON.stringify(Object.fromEntries(entries), null, 4)}\n`);
    renameSync(`${file}.part`, file);
    return { exitCode: 0, message: `confirmed that only the wording of ${id} changed, for its text "${text}": commit ${REWORDED_FILE}` };
}
