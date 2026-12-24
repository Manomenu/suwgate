import { describe, expect, it } from "vitest";

import { commit, git, repository } from "../testRepository.ts";
import { run } from "./dashboardTesting.ts";
import type { RunRecord } from "./history.ts";
import { shipReason } from "./shipReason.ts";

function featureBranch(): string {
    const root = repository();
    commit(root, { a: "a" });
    git(root, "checkout", "-q", "-b", "feature/x");
    return root;
}

function shipAt(commitId: string, at = "2026-12-01T10:00:00.000Z"): RunRecord {
    return run({ at, mode: "ship", branch: "feature/x", commit: commitId });
}

describe("why a round of ship runs", () => {
    it("AC-dashboard-30: is the first round of a branch with no ship of its own yet", () => {
        const root = featureBranch();
        commit(root, { b: "b" });

        expect(shipReason(root, [run({ mode: "ship", branch: "feature/other", commit: "abc" })])).toBe("first");
    });

    it("AC-dashboard-30: is the first round again on a branch name reused after its pull request merged", () => {
        const root = featureBranch();
        const shipped = commit(root, { b: "b" });
        git(root, "checkout", "-q", "master");
        git(root, "merge", "-q", "--no-edit", "--no-ff", "feature/x");
        git(root, "checkout", "-q", "feature/x");
        git(root, "merge", "-q", "--ff-only", "master");
        commit(root, { c: "c" });

        expect(shipReason(root, [shipAt(shipped)])).toBe("first");
    });

    it("AC-dashboard-30: follows a merge of the main branch since the last ship", () => {
        const root = featureBranch();
        const shipped = commit(root, { b: "b" });
        git(root, "checkout", "-q", "master");
        commit(root, { c: "c" });
        git(root, "checkout", "-q", "feature/x");
        git(root, "merge", "-q", "--no-edit", "--no-ff", "master");

        expect(shipReason(root, [shipAt(shipped)])).toBe("main");
    });

    it("AC-dashboard-30: is a change when nothing was merged in since the last ship", () => {
        const root = featureBranch();
        const shipped = commit(root, { b: "b" });
        commit(root, { c: "c" });

        expect(shipReason(root, [shipAt(shipped)])).toBe("change");
    });
});
