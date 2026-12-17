import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { HISTORY_FILE, historyFile, readRuns, recordRun, type RunRecord } from "./history.ts";

const folders: string[] = [];

function repository(): string {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-history-"));
    folders.push(root);
    execFileSync("git", ["init", "-q", "-b", "master"], { cwd: root });
    return root;
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const record = (at: string): RunRecord => ({
    at,
    mode: "quick",
    source: "cli",
    branch: "master",
    verdict: "green",
    seconds: 1.2,
    overBudget: false,
    steps: [{ id: "guards", verdict: "pass", seconds: 0.4 }],
    ran: ["hooks"],
    guards: {},
    excepted: {},
    ci: false,
});

describe("the run history", () => {
    it("lives in the git common directory, which every worktree of a repository shares", () => {
        const root = repository();
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "first"], { cwd: root });
        const linked = path.join(root, "linked");
        execFileSync("git", ["worktree", "add", "-q", "-b", "other", linked], { cwd: root });

        expect(historyFile(linked)).toBe(historyFile(root));
        expect(historyFile(root)).toBe(path.join(root, ".git", HISTORY_FILE));
    });

    it("appends one line of JSON per run and reads them back", () => {
        const root = repository();

        recordRun(root, record("2026-01-01T00:00:00.000Z"));
        recordRun(root, record("2026-01-02T00:00:00.000Z"));

        const text = readFileSync(historyFile(root) ?? "", "utf8");
        expect(text.split("\n")).toHaveLength(3);
        expect(readRuns(root).map((run) => run.at)).toEqual(["2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z"]);
    });

    it("drops the oldest half of the lines when the file is larger than its limit, then appends", () => {
        const root = repository();
        const file = historyFile(root) ?? "";
        const lines = Array.from({ length: 10 }, (_, index) =>
            JSON.stringify(record(`2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`)),
        );
        writeFileSync(file, `${lines.join("\n")}\n`);

        recordRun(root, record("2026-02-01T00:00:00.000Z"), statSync(file).size - 1);

        expect(readRuns(root).map((run) => run.at.slice(0, 10))).toEqual([
            "2026-01-06",
            "2026-01-07",
            "2026-01-08",
            "2026-01-09",
            "2026-01-10",
            "2026-02-01",
        ]);
    });

    it("keeps a file under its limit whole", () => {
        const root = repository();

        recordRun(root, record("2026-01-01T00:00:00.000Z"));
        recordRun(root, record("2026-01-02T00:00:00.000Z"), 1_000_000);

        expect(readRuns(root)).toHaveLength(2);
    });

    it("swallows a write error", () => {
        const root = repository();
        mkdirSync(historyFile(root) ?? "");

        expect(() => recordRun(root, record("2026-01-01T00:00:00.000Z"))).not.toThrow();
        expect(existsSync(historyFile(root) ?? "")).toBe(true);
    });

    it("reads no history outside a repository and skips lines that are not records", () => {
        const outside = mkdtempSync(path.join(tmpdir(), "suwgate-history-outside-"));
        folders.push(outside);
        expect(readRuns(outside)).toEqual([]);

        const root = repository();
        writeFileSync(historyFile(root) ?? "", `not json\n${JSON.stringify(record("2026-01-01T00:00:00.000Z"))}\n`);
        expect(readRuns(root)).toHaveLength(1);
    });

    it("reads the structure a full gate measured, and skips a record whose structure is not one", () => {
        const root = repository();
        const part = { profile: "web", files: 2, reach: 0.75, tangle: [], worst: [{ file: "a.ts", dependencies: 1, tangledWith: [] }] };
        const lines = [
            { ...record("2026-01-01T00:00:00.000Z"), mode: "full", structure: [part] },
            { ...record("2026-01-02T00:00:00.000Z"), mode: "full", structure: [{ ...part, reach: "high" }] },
        ];
        writeFileSync(historyFile(root) ?? "", lines.map((line) => `${JSON.stringify(line)}\n`).join(""));

        expect(readRuns(root).map((run) => run.structure)).toEqual([[part]]);
    });
});
