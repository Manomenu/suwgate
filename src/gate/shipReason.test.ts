import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { run } from "./dashboardTesting.ts";
import type { RunRecord } from "./history.ts";
import { parseShipReason, shipReason } from "./shipReason.ts";

const folders: string[] = [];

function git(root: string, ...args: string[]): string {
    return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" }).trim();
}

function commit(root: string, file: string): string {
    writeFileSync(path.join(root, file), file);
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", file);
    return git(root, "rev-parse", "HEAD");
}

function repository(): string {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-reason-"));
    folders.push(root);
    git(root, "init", "-q", "-b", "master");
    commit(root, "a");
    git(root, "checkout", "-q", "-b", "feature/x");
    return root;
}

function shipAt(commitId: string, at = "2026-12-01T10:00:00.000Z"): RunRecord {
    return run({ at, mode: "ship", branch: "feature/x", commit: commitId });
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("why a round of ship runs", () => {
    it("AC-dashboard-30: is the first round of a branch with no ship of its own yet", () => {
        const root = repository();
        commit(root, "b");

        expect(shipReason(root, undefined, [run({ mode: "ship", branch: "feature/other", commit: "abc" })])).toBe("first");
    });

    it("AC-dashboard-30: is the first round again on a branch name reused after its pull request merged", () => {
        const root = repository();
        const shipped = commit(root, "b");
        git(root, "checkout", "-q", "master");
        git(root, "merge", "-q", "--no-edit", "--no-ff", "feature/x");
        git(root, "checkout", "-q", "feature/x");
        git(root, "merge", "-q", "--ff-only", "master");
        commit(root, "c");

        expect(shipReason(root, undefined, [shipAt(shipped)])).toBe("first");
    });

    it("AC-dashboard-30: follows a merge of the main branch since the last ship", () => {
        const root = repository();
        const shipped = commit(root, "b");
        git(root, "checkout", "-q", "master");
        commit(root, "c");
        git(root, "checkout", "-q", "feature/x");
        git(root, "merge", "-q", "--no-edit", "--no-ff", "master");

        expect(shipReason(root, undefined, [shipAt(shipped)])).toBe("main");
    });

    it("AC-dashboard-30: follows a red run of CI on the branch after the last ship, else it is another change", () => {
        const root = repository();
        const shipped = commit(root, "b");
        commit(root, "c");
        const red = run({ at: "2026-12-01T11:00:00.000Z", ci: true, mode: "full", verdict: "red", branch: "feature/x" });

        expect(shipReason(root, undefined, [shipAt(shipped), red])).toBe("ci");
        expect(shipReason(root, undefined, [shipAt(shipped)])).toBe("change");
    });

    it("AC-dashboard-30: takes the reason it was given, review after the fixes of a review, and refuses one it does not know", () => {
        const root = repository();

        expect(shipReason(root, "review", [])).toBe("review");
        expect(parseShipReason("review")).toBe("review");
        expect(parseShipReason("because")).toEqual({
            problem: "suwgate ship: --reason takes one of first, review, main, ci, change, not 'because': pass e.g. --reason review",
        });
    });
});
