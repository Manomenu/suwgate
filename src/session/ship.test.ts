import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { changedFiles } from "../gate/repository.ts";
import { commit, git, temporaryFolder } from "../testRepository.ts";
import { ship } from "./ship.ts";

let folder = "";
let root = "";

function record(): string {
    return readFileSync(path.resolve(root, git(root, "rev-parse", "--git-path", "suwgate-ship")), "utf8").trim();
}

const green = () => Promise.resolve({ exitCode: 0, text: "PASS", failed: [] });

beforeEach(() => {
    folder = temporaryFolder();
    root = path.join(folder, "work");
    git(folder, "init", "-q", "--bare", "-b", "master", "origin.git");
    git(folder, "init", "-q", "-b", "master", "work");
    git(root, "remote", "add", "origin", path.join(folder, "origin.git"));
    commit(root, { "a.txt": "a.txt" });
    git(root, "push", "-q", "origin", "master");
});

function moveMasterOnOrigin(): void {
    git(folder, "clone", "-q", "origin.git", "other");
    commit(path.join(folder, "other"), { "b.txt": "b.txt" });
    git(path.join(folder, "other"), "push", "-q", "origin", "master");
}

describe("ship", () => {
    it("refuses a working tree with uncommitted changes", async () => {
        writeFileSync(path.join(root, "b.txt"), "new");

        const verdict = await ship(root, { changedFiles: () => changedFiles(root), gate: green, e2e: green });

        expect(verdict.exitCode).toBe(1);
        expect(verdict.message).toContain("commit your work first");
    });

    it("records the tree of HEAD when the gate is green", async () => {
        const verdict = await ship(root, { changedFiles: () => changedFiles(root), gate: green, e2e: green });

        expect(verdict).toEqual({ exitCode: 0, message: `ship record written for tree ${git(root, "rev-parse", "HEAD^{tree}")}` });
        expect(record()).toBe(git(root, "rev-parse", "HEAD^{tree}"));
    });

    it("writes nothing and shows the output when the gate is red", async () => {
        const verdict = await ship(root, {
            changedFiles: () => changedFiles(root),
            gate: () => Promise.resolve({ exitCode: 1, text: "FAIL lint" }),
            e2e: green,
        });

        expect(verdict.exitCode).toBe(1);
        expect(verdict.message).toContain("FAIL lint");
        expect(() => record()).toThrow();
    });

    it("runs only the e2e tests that changed on the branch", async () => {
        git(root, "checkout", "-qb", "feature/x");
        commit(root, { "web/e2e/notes.e2e.ts": "web/e2e/notes.e2e.ts" });
        let received: readonly string[] = [];

        const verdict = await ship(root, {
            changedFiles: () => changedFiles(root),
            gate: green,
            e2e: (files) => {
                received = files;
                return green();
            },
        });

        expect(verdict.exitCode).toBe(0);
        expect(received.filter((arg) => !arg.startsWith("--"))).toEqual(["web/e2e/notes.e2e.ts"]);
    });

    it("AC-test-bindings-2: ship runs each new or changed e2e test 10 times in a row without retries, each run a fresh e2e step, and one failure stops it naming the test as flaky before merge", async () => {
        git(root, "checkout", "-qb", "feature/x");
        commit(root, { "web/e2e/notes.e2e.ts": "web/e2e/notes.e2e.ts" });
        const runs: (readonly string[])[] = [];

        const passed = await ship(root, {
            changedFiles: () => changedFiles(root),
            gate: green,
            e2e: (args) => (runs.push(args), green()),
        });

        expect(passed.exitCode).toBe(0);
        expect(runs).toEqual(Array.from({ length: 10 }, () => ["web/e2e/notes.e2e.ts", "--retries=0", "--max-failures=1"]));

        rmSync(path.resolve(root, git(root, "rev-parse", "--git-path", "suwgate-ship")));
        let calls = 0;
        const failed = await ship(root, {
            changedFiles: () => changedFiles(root),
            gate: green,
            e2e: () =>
                ++calls < 3
                    ? green()
                    : Promise.resolve({
                          exitCode: 1,
                          text: "1 failed",
                          failed: [`notes › ${["AC", "notes", "1"].join("-")}: saves a note`],
                      }),
        });

        expect(calls).toBe(3);
        expect(failed.exitCode).toBe(1);
        expect(failed.message).toContain("saves a note failed in run 3 of 10 in a row, each run against a fresh database");
        expect(failed.message).toContain("flaky before it is even merged");
        expect(() => record()).toThrow();
    });

    it("does not run e2e when no e2e test changed, and writes nothing when they fail", async () => {
        let runs = 0;
        await ship(root, { changedFiles: () => changedFiles(root), gate: green, e2e: () => (runs++, green()) });
        git(root, "checkout", "-qb", "feature/x");
        commit(root, { "a.e2e.ts": "a.e2e.ts" });
        rmSync(path.resolve(root, git(root, "rev-parse", "--git-path", "suwgate-ship")));

        const verdict = await ship(root, {
            changedFiles: () => changedFiles(root),
            gate: green,
            e2e: () => Promise.resolve({ exitCode: 1, text: "FAIL e2e", failed: [] }),
        });

        expect(runs).toBe(0);
        expect(verdict.exitCode).toBe(1);
        expect(() => record()).toThrow();
    });

    it("AC-test-bindings-4: ship refuses a branch behind master on origin before any step, writes no record and says to merge master, never rebase", async () => {
        git(root, "checkout", "-qb", "feature/x");
        commit(root, { "c.txt": "c.txt" });
        moveMasterOnOrigin();
        let gates = 0;

        const verdict = await ship(root, { changedFiles: () => changedFiles(root), gate: () => (gates++, green()), e2e: green });

        expect(gates).toBe(0);
        expect(verdict.exitCode).toBe(1);
        expect(verdict.message).toContain("the branch is behind master on origin");
        expect(verdict.message).toContain("git merge origin/master, a plain merge, never a rebase");
        expect(() => record()).toThrow();

        git(root, "merge", "-q", "--no-edit", "origin/master");
        const merged = await ship(root, { changedFiles: () => changedFiles(root), gate: green, e2e: green });

        expect(merged.exitCode).toBe(0);
        expect(record()).toBe(git(root, "rev-parse", "HEAD^{tree}"));
    });

    it("AC-test-bindings-4: ship goes on when it cannot fetch master and says in one line that it did not check", async () => {
        git(root, "checkout", "-qb", "feature/x");
        commit(root, { "c.txt": "c.txt" });
        git(root, "remote", "remove", "origin");

        const verdict = await ship(root, { changedFiles: () => changedFiles(root), gate: green, e2e: green });

        expect(verdict.exitCode).toBe(0);
        expect(verdict.message).toContain("so it did not check that the branch has the latest master");
        expect(record()).toBe(git(root, "rev-parse", "HEAD^{tree}"));
    });

    it("AC-test-bindings-4: ship in a shallow clone, as in the cloud, fetches the whole history and refuses a branch behind master", async () => {
        git(root, "checkout", "-qb", "feature/x");
        commit(root, { "c.txt": "c.txt" });
        git(root, "push", "-q", "origin", "feature/x");
        git(root, "checkout", "-q", "master");
        commit(root, { "d.txt": "d.txt" });
        git(root, "push", "-q", "origin", "master");
        git(folder, "clone", "-q", "--depth", "1", "--branch", "feature/x", `file://${path.join(folder, "origin.git")}`, "shallow");
        const shallow = path.join(folder, "shallow");

        const behind = await ship(shallow, { changedFiles: () => changedFiles(shallow), gate: green, e2e: green });
        git(shallow, "merge", "-q", "--no-edit", "origin/master");
        const merged = await ship(shallow, { changedFiles: () => changedFiles(shallow), gate: green, e2e: green });

        expect(behind.exitCode).toBe(1);
        expect(behind.message).toContain("the branch is behind master on origin");
        expect(merged.exitCode).toBe(0);
        expect(merged.message).not.toContain("did not check");
    });
});
