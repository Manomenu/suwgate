import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { fixedBy } from "./fixedTests.ts";
import { fetchMain, filesAt, mainRef, textsAt } from "./mainCode.ts";

const folders: string[] = [];

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const git = (root: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
    }).trim();

function commit(root: string, file: string, text: string): string {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", file);
    return git(root, "rev-parse", "HEAD");
}

function repositories(): { origin: string; clone: string } {
    const parent = mkdtempSync(path.join(tmpdir(), "suwgate-main-code-"));
    folders.push(parent);
    const [origin, clone] = [path.join(parent, "origin"), path.join(parent, "clone")];
    git(parent, "init", "-q", "-b", "master", origin);
    commit(origin, "a.ts", "old");
    git(parent, "clone", "-q", origin, clone);
    return { origin, clone };
}

describe("the code of the main branch", () => {
    it("AC-dashboard-2, AC-dashboard-78: is the newest one fetched from origin, and leaves the checkout and its branches as they were", () => {
        const { origin, clone } = repositories();
        const before = git(clone, "for-each-ref", "refs/heads", "refs/remotes");
        commit(origin, "a.ts", "new");

        fetchMain(clone);
        const text = () => textsAt(clone, mainRef(clone), ["a.ts", "gone.ts"]);

        expect([...text()]).toEqual([["a.ts", "new"]]);
        expect(filesAt(clone, mainRef(clone))).toEqual(["a.ts"]);
        expect([git(clone, "for-each-ref", "refs/heads", "refs/remotes"), git(clone, "status", "--porcelain")]).toEqual([before, ""]);

        commit(origin, "a.ts", "newest");
        git(clone, "fetch", "-q", "origin");
        expect([...text()]).toEqual([["a.ts", "newest"]]);
    });

    it("AC-dashboard-78: without origin is the local master, and without one the commit checked out", () => {
        const { origin } = repositories();

        expect(mainRef(origin)).toBe("master");
        git(origin, "branch", "-m", "master", "trunk");
        expect(mainRef(origin)).toBe("HEAD");
    });
});

describe("a flaky test a merged bug fix repaired", () => {
    const NAME = "App.Tests.ClockTests.Reads_the_clock(zone: 1)";
    const merged = (mergeCommit: string, files: string[], bugFix = true) => ({
        number: 7,
        branch: "fix/clock",
        createdAt: "2026-12-10T09:00:00Z",
        mergedAt: "2026-12-10T10:00:00Z",
        mergeCommit,
        bugFix,
        files,
    });

    it("AC-dashboard-70: is fixed when every failure after the fix of its file ran code without the fix", () => {
        const { origin: root } = repositories();
        const file = "tests/ClockTests.cs";
        const old = commit(root, file, "void Reads_the_clock() {}");
        git(root, "branch", "feature/old");
        const fix = commit(root, file, "void Reads_the_clock() { }");
        const newer = commit(root, "b.ts", "b");
        const after = (commitId: string) => [{ at: "2026-12-10T12:00:00Z", commit: commitId }];
        const ask = (pull: ReturnType<typeof merged>, failures: { at: string; commit: string }[], test = NAME) =>
            fixedBy(root, "master", [pull], false)(test, failures);

        expect(ask(merged(fix, [file]), after(old))).toBe(7);
        expect(ask(merged(fix, [file]), [{ at: "2026-12-09T12:00:00Z", commit: "f".repeat(40) }])).toBe(7);
        expect(ask(merged(fix, [file]), after(newer))).toBeNull();
        expect(ask(merged(fix, [file]), after("f".repeat(40)))).toBeNull();
        expect(ask(merged(fix, [file], false), after(old))).toBeNull();
        expect(ask(merged(fix, ["b.ts"]), after(old))).toBeNull();
        expect(ask(merged(fix, [file]), after(old), "a test nobody finds")).toBeNull();
    });
});
