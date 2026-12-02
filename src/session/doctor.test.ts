import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { doctor, gateCheck } from "./doctor.ts";
import type { RunTool, ToolResult } from "./preCommit.ts";

const folders: string[] = [];

function repository(workflows: Record<string, string>, hooksPath: string | null = ".githooks"): string {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-doctor-"));
    folders.push(root);
    execFileSync("git", ["init", "-q", "-b", "master"], { cwd: root });
    if (hooksPath !== null) execFileSync("git", ["config", "core.hooksPath", hooksPath], { cwd: root });
    mkdirSync(path.join(root, ".github", "workflows"), { recursive: true });
    for (const [file, text] of Object.entries(workflows)) writeFileSync(path.join(root, ".github", "workflows", file), text);
    return root;
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const caller = "jobs:\n  gate:\n    uses: ./.github/workflows/gate.yml\n";
const reusable = "on:\n  workflow_call:\njobs:\n  proof:\n    runs-on: x\n  gate:\n    runs-on: x\n";
const workflows = { "ci.yml": caller, "gate.yml": reusable };

const view = JSON.stringify({ nameWithOwner: "owner/repo", defaultBranchRef: { name: "master" } });
const wallRules = JSON.stringify([
    { type: "deletion" },
    { type: "non_fast_forward" },
    { type: "pull_request", parameters: { required_approving_review_count: 0 } },
    {
        type: "required_status_checks",
        parameters: { required_status_checks: [{ context: "gate / gate" }], strict_required_status_checks_policy: true },
    },
]);
const protectedBranch = JSON.stringify({
    required_status_checks: { strict: true, contexts: ["gate / gate"], checks: [{ context: "gate / gate", app_id: null }] },
    required_pull_request_reviews: { required_approving_review_count: 0 },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
});
const notProtected = "gh: Branch not protected (HTTP 404)";

function gh(answers: { view?: ToolResult; rules?: ToolResult; protection?: ToolResult }): RunTool {
    const ok = (text: string): ToolResult => ({ missing: false, exitCode: 0, text });
    const failed = (text: string): ToolResult => ({ missing: false, exitCode: 1, text });
    return (_command, args) => {
        const url = args.join(" ");
        if (url.startsWith("repo view")) return Promise.resolve(answers.view ?? ok(view));
        if (url.includes("/rules/branches/")) return Promise.resolve(answers.rules ?? ok("[]"));
        return Promise.resolve(answers.protection ?? failed(notProtected));
    };
}

const ok = (text: string): ToolResult => ({ missing: false, exitCode: 0, text });
const none = { hookFindings: () => Promise.resolve([]) };

describe("suwgate doctor", () => {
    it("is green on a branch with a pull request rule, the gate's check, no force pushes and no deletion", async () => {
        const verdict = await doctor(repository(workflows), gh({ rules: ok(wallRules) }), none);

        expect({ exitCode: verdict.exitCode, text: verdict.text }).toEqual({
            exitCode: 0,
            text: "suwgate doctor: the wall is up on master of owner/repo",
        });
    });

    it("is green on a classic branch protection too", async () => {
        const verdict = await doctor(repository(workflows), gh({ protection: ok(protectedBranch) }), none);

        expect(verdict.exitCode).toBe(0);
    });

    it("reports every missing part of an unprotected branch with its fix", async () => {
        const verdict = await doctor(repository(workflows), gh({}), none);

        expect(verdict.exitCode).toBe(1);
        const lines = verdict.text.split("\n");
        expect(lines).toHaveLength(5);
        expect(lines[0]).toMatch(/^master: nothing requires a pull request .*https:\/\/github\.com\/owner\/repo\/settings\/rules/);
        expect(lines[1]).toMatch(/^master: no status check is required/);
        expect(lines[2]).toMatch(/^master: force pushes are not blocked/);
        expect(lines[3]).toMatch(/^master: deleting the branch is not blocked/);
        expect(lines[4]).toBe("suwgate doctor: 4 findings on master of owner/repo: fix them above");
    });

    it("names the gate's check when the required checks lack it", async () => {
        const rules = JSON.stringify([
            { type: "pull_request" },
            { type: "non_fast_forward" },
            { type: "deletion" },
            { type: "required_status_checks", parameters: { required_status_checks: [{ context: "lint" }] } },
        ]);

        const verdict = await doctor(repository(workflows), gh({ rules: ok(rules) }), none);

        expect(verdict.exitCode).toBe(1);
        expect(verdict.text).toContain('the required checks (lint) lack the gate\'s check "gate / gate"');
    });

    it("accepts a rule that blocks pushes without a pull request, and a caller job that has a name", async () => {
        const named = { "ci.yml": "jobs:\n  check:\n    name: the gate\n    uses: owner/suwgate/.github/workflows/gate.yml@v1\n" };
        const rules = JSON.stringify([
            { type: "update" },
            { type: "non_fast_forward" },
            { type: "deletion" },
            { type: "required_status_checks", parameters: { required_status_checks: [{ context: "the gate / gate" }] } },
        ]);

        const verdict = await doctor(repository(named), gh({ rules: ok(rules) }), none);

        expect(verdict.exitCode).toBe(0);
    });

    it("lists the required checks and asks the owner to confirm when no workflow calls the gate", async () => {
        const verdict = await doctor(repository({ "ci.yml": "jobs:\n  build:\n    runs-on: x\n" }), gh({ rules: ok(wallRules) }), none);

        expect(verdict.exitCode).toBe(0);
        expect(verdict.text).toContain(
            "the required checks are gate / gate: confirm in https://github.com/owner/repo/settings/rules that the gate is among them",
        );
    });

    it("reports core.hooksPath and the findings of the hooks guard", async () => {
        const verdict = await doctor(repository(workflows, null), gh({ rules: ok(wallRules) }), {
            hookFindings: () => Promise.resolve([{ target: ".claude/settings.json", message: "no Stop hook: add it" }]),
        });

        expect(verdict.exitCode).toBe(1);
        expect(verdict.text.split("\n").slice(0, 2)).toEqual([
            "core.hooksPath: it does not point at .githooks, so the pre-commit and pre-push hooks do not run in this checkout: run git config core.hooksPath .githooks",
            ".claude/settings.json: no Stop hook: add it",
        ]);
    });

    it("exits 2 and says what to do without gh, without a login and without a GitHub remote", async () => {
        const root = repository(workflows);
        const missing = await doctor(root, () => Promise.resolve({ missing: true, exitCode: 1, text: "spawn gh ENOENT" }), none);
        const loggedOut = await doctor(
            root,
            gh({ view: { missing: false, exitCode: 4, text: "To get started with GitHub CLI, please run:  gh auth login" } }),
            none,
        );
        const noRemote = await doctor(
            root,
            gh({
                view: {
                    missing: false,
                    exitCode: 1,
                    text: "none of the git remotes configured for this repository point to a known GitHub host",
                },
            }),
            none,
        );

        expect(missing).toMatchObject({ exitCode: 2 });
        expect(missing.text).toContain("install the GitHub CLI");
        expect(loggedOut.text).toContain("run gh auth login");
        expect(noRemote.text).toContain("git remote add origin");
        expect([loggedOut.exitCode, noRemote.exitCode]).toEqual([2, 2]);
    });

    it("AC-dashboard-7: lists every check as holds or broken, with the same fix sentence the findings carry", async () => {
        const unprotected = await doctor(repository(workflows), gh({}), none);
        const protectedWall = await doctor(repository(workflows), gh({ rules: ok(wallRules) }), none);

        expect(unprotected.checks.map((check) => [check.name, check.state])).toEqual([
            ["pull request required before merging", "broken"],
            ["the gate's check required", "broken"],
            ["force pushes blocked", "broken"],
            ["deleting the branch blocked", "broken"],
            ["local hooks wired", "holds"],
        ]);
        for (const check of unprotected.checks.filter((own) => own.state === "broken")) {
            expect(unprotected.text).toContain(check.detail);
        }
        expect(protectedWall.checks.map((check) => check.state)).toEqual(["holds", "holds", "holds", "holds", "holds"]);
    });

    it("AC-dashboard-7: lists the remote checks as not checked with the reason when gh cannot answer, and still reads the local hooks", async () => {
        const verdict = await doctor(
            repository(workflows, null),
            () => Promise.resolve({ missing: true, exitCode: 1, text: "spawn gh ENOENT" }),
            none,
        );

        expect(verdict.exitCode).toBe(2);
        expect(verdict.checks.filter((check) => check.state === "unchecked")).toHaveLength(4);
        expect(verdict.checks[0]?.detail).toContain("gh is not installed");
        expect(verdict.checks.at(-1)).toMatchObject({ name: "local hooks wired", state: "broken" });
    });

    it("exits 2 when the login cannot read the branch protection", async () => {
        const verdict = await doctor(
            repository(workflows),
            gh({ protection: { missing: false, exitCode: 1, text: "gh: Resource not accessible (HTTP 403)" } }),
            none,
        );

        expect(verdict.exitCode).toBe(2);
        expect(verdict.text).toContain("Administration");
    });
});

describe("the gate's check name", () => {
    it("is the caller's job and the gate.yml job it runs", () => {
        expect(gateCheck(repository(workflows))).toEqual({ names: ["gate / gate"] });
    });

    it("cannot be read when no workflow calls gate.yml", () => {
        expect(gateCheck(repository({}))).toHaveProperty("unknown");
    });
});
