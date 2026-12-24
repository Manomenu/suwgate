import path from "node:path";

import { describe, expect, it } from "vitest";

import { commit, git, repository, temporaryFolder } from "../testRepository.ts";
import { changedFiles } from "./repository.ts";

function worktreeBehindOrigin(): string {
    const origin = repository();
    commit(origin, { "start.txt": "start" });
    const clone = path.join(temporaryFolder(), "clone");
    git(origin, "clone", "-q", origin, clone);
    commit(origin, { "merged.spec.ts": "merged on origin" });
    git(clone, "fetch", "-q", "origin");
    const worktree = path.join(temporaryFolder(), "worktree");
    git(clone, "worktree", "add", "-q", "-b", "feature/change", worktree, "origin/master");
    commit(worktree, { "branch.spec.ts": "the branch" });
    return worktree;
}

describe("the files a branch changed", () => {
    it("are counted from origin/master when the local master is behind it, so work already merged is not the branch's", () => {
        expect(changedFiles(worktreeBehindOrigin())).toEqual(["branch.spec.ts"]);
    });

    it("are counted from the local master when there is no origin", () => {
        const root = repository();
        commit(root, { "start.txt": "start" });
        git(root, "switch", "-q", "-c", "feature/change");
        commit(root, { "branch.spec.ts": "the branch" });

        expect(changedFiles(root)).toEqual(["branch.spec.ts"]);
    });
});
