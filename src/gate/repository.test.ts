import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { temporaryFolder as folder } from "../guards/repository/testRepository.ts";
import { changedFiles } from "./repository.ts";

function git(root: string, ...args: string[]): void {
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd: root, stdio: "ignore" });
}

function commit(root: string, file: string, message: string): void {
    writeFileSync(path.join(root, file), `${message}\n`);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", message);
}

function worktreeBehindOrigin(): string {
    const origin = folder();
    git(origin, "init", "-q", "-b", "master");
    commit(origin, "start.txt", "start");
    const clone = path.join(folder(), "clone");
    git(origin, "clone", "-q", origin, clone);
    commit(origin, "merged.spec.ts", "merged on origin");
    git(clone, "fetch", "-q", "origin");
    const worktree = path.join(folder(), "worktree");
    git(clone, "worktree", "add", "-q", "-b", "feature/change", worktree, "origin/master");
    commit(worktree, "branch.spec.ts", "the branch");
    return worktree;
}

describe("the files a branch changed", () => {
    it("are counted from origin/master when the local master is behind it, so work already merged is not the branch's", () => {
        expect(changedFiles(worktreeBehindOrigin())).toEqual(["branch.spec.ts"]);
    });

    it("are counted from the local master when there is no origin", () => {
        const root = folder();
        git(root, "init", "-q", "-b", "master");
        commit(root, "start.txt", "start");
        git(root, "switch", "-q", "-c", "feature/change");
        commit(root, "branch.spec.ts", "the branch");

        expect(changedFiles(root)).toEqual(["branch.spec.ts"]);
    });
});
