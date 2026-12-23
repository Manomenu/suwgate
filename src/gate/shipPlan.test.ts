import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { run } from "./dashboardTesting.ts";

const CLI = path.resolve(import.meta.dirname, "../cli.ts");
const SPEC = "docs/visual/spec/thing.html";
const id = (number: number): string => ["AC", "thing", String(number)].join("-");
const folders: string[] = [];

function git(root: string, ...args: string[]): string {
    return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" }).trim();
}

function commit(root: string, files: Record<string, string>): string {
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
    }
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", "change");
    return git(root, "rev-parse", "HEAD");
}

const spec = (...criteria: string[]): string =>
    `<section data-role="acceptance"><ul>${criteria.map((text) => `<li>${text}</li>`).join("")}</ul></section>\n`;

const lines = (count: number): string => Array.from({ length: count }, (_, index) => `export const n${index} = ${index};\n`).join("");

function repository(): { root: string; base: string } {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-plan-"));
    folders.push(root);
    git(root, "init", "-q", "-b", "master");
    const base = commit(root, { "suwgate.yml": "profiles: [library]\n", [SPEC]: spec(`<code>${id(1)}</code> It works.`) });
    git(root, "checkout", "-q", "-b", "feature/x");
    return { root, base };
}

function plan(root: string): string[] {
    const result = spawnSync(process.execPath, [CLI, "ship", "--plan"], { cwd: root, encoding: "utf8" });
    expect([result.status, result.stderr]).toEqual([0, ""]);
    return result.stdout.trimEnd().split("\n").slice(0, 4);
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("suwgate ship --plan", () => {
    it("AC-ship-plan-1: calls a change small up to 50 lines of product code with no spec, and normal above it or with a spec, and says the numbers", () => {
        const { root } = repository();
        commit(root, { "src/a.ts": lines(50), "src/a.test.ts": lines(200), "docs/a.md": "text\n" });
        expect(plan(root)[0]).toBe("size: small change (50 lines of code, no spec)");

        commit(root, { "src/b.ts": lines(1) });
        expect(plan(root)[0]).toBe("size: normal change (51 lines of code, no spec)");

        const other = repository().root;
        commit(other, { [SPEC]: spec(`<code>${id(1)}</code> It works twice.`) });
        expect(plan(other)[0]).toBe("size: normal change (0 lines of code, 1 spec)");
    });

    it("AC-ship-plan-2: says the kind, what its PR proof shows, and the phases, with the recording before the push only for a kind that has a proof", () => {
        const kinds: [Record<string, string>, string[]][] = [
            [
                { [SPEC]: spec(`<code>${id(1)}</code> It works.`, `<code>${id(2)}</code> New.`) },
                [
                    "kind: feature",
                    "PR proof: the behaviour after, and before where it already existed",
                    "phases: simplify, record, review, suwgate ship, push, CI, PR proof",
                ],
            ],
            [
                { [SPEC]: spec(`<code>${id(1)}</code> It works twice.`) },
                [
                    "kind: behaviour change",
                    "PR proof: one scenario, before and after",
                    "phases: simplify, record, review, suwgate ship, push, CI, PR proof",
                ],
            ],
            [
                { "src/a.ts": lines(1), "visual/snapshots/a.png": "x" },
                ["kind: UI", "PR proof: screenshots and video, before and after", "phases: record, suwgate ship, push, CI, PR proof"],
            ],
            [
                { "suwgate.yml": "profiles: [library]\nguardSets: [stack]\n" },
                ["kind: gate change", "PR proof: none, behaviour unchanged", "phases: suwgate ship, push, CI"],
            ],
            [{ "docs/a.md": "x\n" }, ["kind: no code", "PR proof: none, behaviour unchanged", "phases: suwgate ship, push, CI"]],
            [
                { "src/a.ts": lines(60) },
                ["kind: refactor", "PR proof: none, behaviour unchanged", "phases: simplify, review, suwgate ship, push, CI"],
            ],
        ];
        for (const [files, expected] of kinds) {
            const { root } = repository();
            commit(root, files);
            expect(plan(root).slice(1)).toEqual(expected);
        }
    });

    it("AC-ship-plan-2: calls it a bug fix once the branch's test was seen red on the merge base", () => {
        const { root, base } = repository();
        commit(root, { "src/a.ts": lines(1), "src/a.test.ts": "test" });
        const red = run({
            at: new Date(Date.now() + 60_000).toISOString(),
            mode: "step",
            verdict: "red",
            branch: "HEAD",
            commit: base,
            clean: false,
        });
        expect(plan(root)[1]).toBe("kind: refactor");
        appendFileSync(path.join(root, ".git", "suwgate-runs.jsonl"), `${JSON.stringify(red)}\n`);
        expect(plan(root).slice(1)).toEqual(["kind: bug fix", "PR proof: none, behaviour unchanged", "phases: suwgate ship, push, CI"]);
        commit(root, { "visual/snapshots/a.png": "x" });
        expect(plan(root)[1]).toBe("kind: UI");
    });

    it("AC-ship-plan-3: runs no step, writes no ship record, and refuses with a reason where there is nothing to ship", () => {
        const { root } = repository();
        const refused = spawnSync(process.execPath, [CLI, "ship", "--plan"], { cwd: root, encoding: "utf8" });
        expect(refused.status).toBe(2);
        expect(refused.stderr).toContain("on a feature branch with commits master lacks");

        commit(root, { "src/a.ts": lines(1) });
        writeFileSync(path.join(root, "src/b.ts"), lines(80));
        const dirty = spawnSync(process.execPath, [CLI, "ship", "--plan"], { cwd: root, encoding: "utf8" });
        expect([dirty.status, dirty.stderr.includes("commit first")]).toEqual([2, true]);
        rmSync(path.join(root, "src/b.ts"));
        const before = execFileSync("ls", ["-A", path.join(root, ".git")], { encoding: "utf8" });
        plan(root);
        expect(execFileSync("ls", ["-A", path.join(root, ".git")], { encoding: "utf8" })).toBe(before);
    });
});
