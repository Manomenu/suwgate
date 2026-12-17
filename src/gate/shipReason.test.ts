import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { run } from "./dashboardTesting.ts";
import type { RunRecord } from "./history.ts";
import { shipReason } from "./shipReason.ts";
import type { TimingEvent } from "./timing.ts";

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

function reviewer(at: string): TimingEvent {
    return { at, event: "SubagentStart", session: "s", agent: "r", agentType: "suwagent:reviewer" };
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("why a round of ship runs", () => {
    it("AC-dashboard-30: is the first round of a branch with no ship of its own yet", () => {
        const root = repository();
        commit(root, "b");

        expect(shipReason(root, [run({ mode: "ship", branch: "feature/other", commit: "abc" })], [])).toBe("first");
    });

    it("AC-dashboard-30: is the first round again on a branch name reused after its pull request merged", () => {
        const root = repository();
        const shipped = commit(root, "b");
        git(root, "checkout", "-q", "master");
        git(root, "merge", "-q", "--no-edit", "--no-ff", "feature/x");
        git(root, "checkout", "-q", "feature/x");
        git(root, "merge", "-q", "--ff-only", "master");
        commit(root, "c");

        expect(shipReason(root, [shipAt(shipped)], [])).toBe("first");
    });

    it("AC-dashboard-30: follows a merge of the main branch since the last ship", () => {
        const root = repository();
        const shipped = commit(root, "b");
        git(root, "checkout", "-q", "master");
        commit(root, "c");
        git(root, "checkout", "-q", "feature/x");
        git(root, "merge", "-q", "--no-edit", "--no-ff", "master");

        expect(shipReason(root, [shipAt(shipped)], [])).toBe("main");
    });

    it("AC-dashboard-30: follows a red ship round on the branch before anything else since it", () => {
        const root = repository();
        const shipped = commit(root, "b");
        commit(root, "c");
        const red = { ...shipAt(shipped), verdict: "red" as const };

        expect(shipReason(root, [red], [reviewer("2026-12-01T10:30:00.000Z")])).toBe("ship");
    });

    it("AC-dashboard-30: follows a review recorded since the last round on this branch, or with no branch recorded", () => {
        const root = repository();
        const shipped = commit(root, "b");
        commit(root, "c");

        expect(shipReason(root, [shipAt(shipped)], [reviewer("2026-12-01T10:30:00.000Z")])).toBe("review");
        expect(shipReason(root, [shipAt(shipped)], [{ ...reviewer("2026-12-01T10:30:00.000Z"), branch: "feature/x" }])).toBe("review");
        expect(shipReason(root, [shipAt(shipped)], [{ ...reviewer("2026-12-01T10:30:00.000Z"), branch: "feature/other" }])).toBe("change");
        expect(shipReason(root, [shipAt(shipped)], [reviewer("2026-12-01T09:30:00.000Z")])).toBe("change");
    });

    it("AC-dashboard-30: follows a recording for the PR proof since the last round", () => {
        const root = repository();
        const shipped = commit(root, "b");
        commit(root, "c");
        const recording: TimingEvent = { at: "2026-12-01T10:30:00.000Z", event: "PostToolUse", session: "s", step: "proof: record" };

        expect(shipReason(root, [shipAt(shipped)], [recording])).toBe("proof");
        expect(shipReason(root, [shipAt(shipped)], [recording, reviewer("2026-12-01T10:40:00.000Z")])).toBe("review");
    });

    it("AC-dashboard-30: follows a red run of CI on the branch after the last ship, a flaky one when every failed test passed on rerun", () => {
        const root = repository();
        const shipped = commit(root, "b");
        commit(root, "c");
        const ci = (passedOnRerun: string[]): RunRecord =>
            run({
                at: "2026-12-01T11:00:00.000Z",
                ci: true,
                mode: "full",
                verdict: "red",
                branch: "feature/x",
                steps: [{ id: "unit-tests", verdict: "fail", seconds: 3, failed: ["a", "b"], passedOnRerun }],
            });

        expect(shipReason(root, [shipAt(shipped), ci(["a"])], [])).toBe("ci");
        expect(shipReason(root, [shipAt(shipped), ci(["a", "b"])], [])).toBe("flaky");
        expect(shipReason(root, [shipAt(shipped), ci(["a", "b"]), ci([])], [])).toBe("ci");
        expect(shipReason(root, [shipAt(shipped)], [])).toBe("change");
    });
});
