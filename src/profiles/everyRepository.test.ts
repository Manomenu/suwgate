import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { everyRepositorySteps } from "./everyRepository.ts";

const KEY = ["AKIA", "QYLPMN5HHHFPZAM2"].join("");
let root = "";

function gitleaksStep(): string {
    const run = everyRepositorySteps.find((step) => step.id === "gitleaks")?.run;
    if (typeof run !== "string") throw new Error("the gitleaks step has no command");
    return run;
}

function secretIn(file: string): void {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), `aws_access_key_id = ${KEY}\n`);
}

function scan(): number | null {
    return spawnSync("bash", ["-c", gitleaksStep()], { cwd: root, encoding: "utf8" }).status;
}

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "suwgate-gitleaks-"));
    execFileSync("git", ["init", "-q", "-b", "master"], { cwd: root });
    writeFileSync(path.join(root, ".gitignore"), ".claude/worktrees/\n");
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe("the gitleaks step", () => {
    it("leaves the linked worktrees of Claude Code to their own gate", () => {
        secretIn(".claude/worktrees/feature/notes.txt");

        expect(scan()).toBe(0);
    });

    it("leaves what git ignores alone, such as the traces of old browser tests", () => {
        writeFileSync(path.join(root, ".gitignore"), ".claude/worktrees/\n.artifacts/\n");
        secretIn(".artifacts/e2e/test-results/trace.txt");

        expect(scan()).toBe(0);
    });

    it("finds a secret in a file git could commit, new or changed", () => {
        secretIn("notes.txt");

        expect(scan()).toBe(1);
    });

    it("finds a secret in a committed file changed since, and one in the history", () => {
        writeFileSync(path.join(root, "notes.txt"), "nothing\n");
        execFileSync("git", ["add", "-A"], { cwd: root });
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "notes"], { cwd: root });
        expect(scan()).toBe(0);

        secretIn("notes.txt");
        expect(scan()).toBe(1);

        execFileSync("git", ["add", "-A"], { cwd: root });
        expect(scan()).toBe(1);
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "key"], { cwd: root });
        rmSync(path.join(root, "notes.txt"));
        expect(scan()).toBe(1);
    });
});
