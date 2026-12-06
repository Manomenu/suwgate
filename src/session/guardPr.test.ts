import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { guardPr } from "./guardPr.ts";
import { treeOf, writeShipRecord } from "./shipRecord.ts";

let root = "";

function git(...args: string[]): void {
    execFileSync("git", args, { cwd: root });
}

function run(command: string, prCommands: string[] = []) {
    return guardPr(JSON.stringify({ tool_name: "Bash", tool_input: { command } }), root, prCommands);
}

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "suwgate-guardpr-"));
    git("init", "-q", "-b", "master");
    writeFileSync(path.join(root, "a.txt"), "a");
    writeFileSync(path.join(root, "suwgate.yml"), "profiles: [web]\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a");
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe("the guard-pr hook", () => {
    it("refuses gh pr create while HEAD has no ship record", () => {
        const expected = {
            exitCode: 2,
            message:
                "No ship record for this commit: run /suwgate:ship first; it simplifies, checks the changed tests, then pushes and opens the pull request.",
        };

        expect(run("gh pr create --fill")).toEqual(expected);
        expect(run("npm test && gh  pr create")).toEqual(expected);
    });

    it("refuses the configured commands as whole words", () => {
        expect(run("just pr", ["just pr"]).exitCode).toBe(2);
        expect(run("just print", ["just pr"]).exitCode).toBe(0);
    });

    it("lets other commands through silently", () => {
        expect(run("git status")).toEqual({ exitCode: 0, message: "" });
        expect(run("git push -u origin feature/x")).toEqual({ exitCode: 0, message: "" });
        expect(run("git push origin --delete feature/x")).toEqual({ exitCode: 0, message: "" });
        expect(guardPr("not json", root, [])).toEqual({ exitCode: 0, message: "" });
    });

    it("checks the ship record of the worktree the command changes into, not of the session's folder", () => {
        const worktree = path.join(root, "wt");
        git("worktree", "add", "-q", "-b", "feature/x", worktree);
        writeShipRecord(worktree, treeOf(worktree, "HEAD"));
        const outside = mkdtempSync(path.join(tmpdir(), "suwgate-guardpr-session-"));
        const call = (command: string, cwd: string) =>
            guardPr(JSON.stringify({ cwd, tool_name: "Bash", tool_input: { command } }), outside, []).exitCode;

        try {
            expect(call(`cd ${worktree} && gh pr create --fill`, root)).toBe(0);
            expect(call(`cd "wt" && gh pr create --fill`, root)).toBe(0);
            expect(call("gh pr create --fill", worktree)).toBe(0);
            expect(call("gh pr create --fill", root)).toBe(2);
            expect(call(`cd ${worktree} && cd ${root} && gh pr create`, root)).toBe(2);
        } finally {
            rmSync(outside, { recursive: true, force: true });
        }
    });

    it("leaves a repository without suwgate alone, even when the session's own repository uses it", () => {
        const plain = mkdtempSync(path.join(tmpdir(), "suwgate-guardpr-plain-"));
        execFileSync("git", ["init", "-q"], { cwd: plain });
        const call = (command: string) => guardPr(JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command } }), root, []);

        try {
            expect(call(`cd ${plain} && gh pr create --fill`)).toEqual({ exitCode: 0, message: "" });
            expect(call(`cd ${plain} && git push --no-verify`)).toEqual({ exitCode: 0, message: "" });
            expect(call("gh pr create --fill").exitCode).toBe(2);
            expect(call(`cd ${tmpdir()} && git -C ${root} push --no-verify`).exitCode).toBe(2);
            expect(call(`cd ${plain} && git -C ${root} push --no-verify`).exitCode).toBe(2);
            expect(call(`cd ${tmpdir()} && gh pr create --repo other/repo --fill`)).toEqual({ exitCode: 0, message: "" });
        } finally {
            rmSync(plain, { recursive: true, force: true });
        }
    });

    it("lets gh pr create through once the tree of HEAD has a ship record", () => {
        writeShipRecord(root, treeOf(root, "HEAD"));

        expect(run("gh pr create --fill")).toEqual({ exitCode: 0, message: "" });
    });

    it("refuses skipping git hooks, with or without a ship record", () => {
        writeShipRecord(root, treeOf(root, "HEAD"));

        expect(run("git push --no-verify").exitCode).toBe(2);
        expect(run('git -c user.name=t commit -m "x" --no-verify').exitCode).toBe(2);
        expect(run("git push --no-verify-x").exitCode).toBe(0);
    });
});
