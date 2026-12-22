import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { check } from "./check.ts";
import type { Catalog } from "./config.ts";
import { dashboardAsJson } from "./dashboardFile.ts";
import { fakeCatalog } from "./dashboardTesting.ts";
import { fetchHistoryBranch, sendNow } from "./historyBranch.ts";

const CLI = path.resolve(import.meta.dirname, "../cli.ts");
const CLOUD = { CLAUDE_CODE_REMOTE: "true" };
const LAPTOP = { CLAUDE_CODE_REMOTE: "" };
const catalog: Catalog = { guards: [], dotnetGuards: [], stepsFor: () => [{ id: "lint", title: "lint", run: "true", quick: true }] };
const folders: string[] = [];

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function origin(): { parent: string; bare: string } {
    const parent = mkdtempSync(path.join(tmpdir(), "suwgate-history-branch-"));
    folders.push(parent);
    const bare = path.join(parent, "origin.git");
    git(parent, "init", "-q", "--bare", "-b", "master", bare);
    const seed = path.join(parent, "seed");
    git(parent, "clone", "-q", bare, seed);
    writeFileSync(path.join(seed, "suwgate.yml"), "profiles: [library]\n");
    git(seed, "add", ".");
    git(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first");
    git(seed, "push", "-q", "origin", "master");
    return { parent, bare };
}

function clone(parent: string, bare: string, name: string, branch = "feature/t"): string {
    const root = path.join(parent, name);
    git(parent, "clone", "-q", bare, root);
    git(root, "config", "user.name", "t");
    git(root, "config", "user.email", "t@t");
    if (branch !== "master") git(root, "checkout", "-q", "-b", branch);
    return root;
}

function timing(root: string, env: Record<string, string>, fields: Record<string, unknown> = {}): number | null {
    return spawnSync(process.execPath, [CLI, "hook", "timing"], {
        cwd: root,
        input: JSON.stringify({ session_id: "s", hook_event_name: "Stop", cwd: root, ...fields }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env },
    }).status;
}

const gate = (root: string, env: Record<string, string>, ship = false) =>
    check({
        cwd: root,
        quick: !ship,
        verbose: false,
        env: { PATH: process.env["PATH"], ...env },
        catalog,
        ...(ship ? { mode: "ship" as const, ship: { reason: "first" as const, kind: "feature" as const } } : {}),
    });

function local(root: string, file: string): string[] {
    return readFileSync(path.join(root, ".git", file), "utf8")
        .split("\n")
        .filter(Boolean);
}

const idOf = (line: string): string => (JSON.parse(line) as { id: string }).id;

function onBranch(bare: string): Map<string, string> {
    const names = git(bare, "ls-tree", "-r", "--name-only", "suwgate-history").split("\n");
    return new Map(names.map((name) => [name, git(bare, "show", `suwgate-history:${name}`)]));
}

function branchExists(bare: string): boolean {
    return spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/heads/suwgate-history"], { cwd: bare }).status === 0;
}

function sent(root: string, bare: string): Map<string, string> {
    expect(sendNow(root, CLOUD)).toBe("sent");
    return onBranch(bare);
}

describe("the suwgate-history branch", () => {
    it("AC-history-branch-1: in the cloud puts every gate run and timing event on suwgate-history as its own file in its own commit, touching nothing else", async () => {
        const { parent, bare } = origin();
        const root = clone(parent, bare, "cloud");
        const head = git(root, "rev-parse", "HEAD");
        const masterBefore = git(bare, "rev-parse", "master");

        expect((await gate(root, CLOUD)).exitCode).toBe(0);
        expect(timing(root, CLOUD)).toBe(0);

        const branch = sent(root, bare);
        const run = local(root, "suwgate-runs.jsonl")[0] ?? "";
        const event = local(root, "suwgate-timing.jsonl")[0] ?? "";
        expect(branch).toEqual(
            new Map([
                [`runs/${idOf(run)}.json`, run],
                [`timing/${idOf(event)}.json`, event],
            ]),
        );
        expect(git(bare, "log", "--format=%s", "--name-only", "suwgate-history").split("\n").filter(Boolean)).toEqual([
            `suwgate history: timing/${idOf(event)}.json`,
            `timing/${idOf(event)}.json`,
            `suwgate history: runs/${idOf(run)}.json`,
            `runs/${idOf(run)}.json`,
        ]);
        expect(git(bare, "rev-parse", "master")).toBe(masterBefore);
        expect([git(root, "rev-parse", "HEAD"), git(root, "symbolic-ref", "--short", "HEAD"), git(root, "status", "--porcelain")]).toEqual([
            head,
            "feature/t",
            "",
        ]);
        expect(git(root, "branch", "--list", "--format=%(refname:short)")).toBe("feature/t\nmaster");
    });

    it("AC-history-branch-2: goes on without an error when origin cannot be reached and sends what waited with the next record", async () => {
        const { parent, bare } = origin();
        const root = clone(parent, bare, "offline");
        git(root, "remote", "set-url", "origin", path.join(parent, "nowhere.git"));

        expect((await gate(root, CLOUD)).exitCode).toBe(0);
        expect(timing(root, CLOUD)).toBe(0);
        git(root, "remote", "set-url", "origin", bare);
        expect(timing(root, CLOUD)).toBe(0);

        const lines = [...sent(root, bare).values()].sort();
        expect(lines).toEqual([...local(root, "suwgate-runs.jsonl"), ...local(root, "suwgate-timing.jsonl")].sort());
        expect(lines).toHaveLength(3);
    });

    it("AC-history-branch-2: two sessions sending at once both keep their records: the one pushed second fetches the first and sends again", () => {
        const { parent, bare } = origin();
        const first = clone(parent, bare, "first");
        const second = clone(parent, bare, "second");
        const hooks = path.join(parent, "hooks");
        mkdirSync(hooks);
        const prePush = path.join(hooks, "pre-push");
        writeFileSync(
            prePush,
            [
                "#!/bin/sh",
                "unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE",
                `[ -f "${hooks}/raced" ] && exit 0`,
                `touch "${hooks}/raced"`,
                `cd "${second}" && echo '{"session_id":"b","hook_event_name":"Stop","cwd":"${second}"}' | CLAUDE_CODE_REMOTE= CLAUDE_PROJECT_DIR="${second}" "${process.execPath}" "${CLI}" hook timing`,
                `CLAUDE_CODE_REMOTE=true "${process.execPath}" "${CLI}" history send`,
                "exit 0",
                "",
            ].join("\n"),
        );
        chmodSync(prePush, 0o755);
        git(first, "config", "core.hooksPath", hooks);

        expect(timing(first, LAPTOP)).toBe(0);
        expect(sendNow(first, CLOUD)).toBe("sent");

        expect([...onBranch(bare).values()].sort()).toEqual(
            [...local(first, "suwgate-timing.jsonl"), ...local(second, "suwgate-timing.jsonl")].sort(),
        );
        expect(onBranch(bare).size).toBe(2);
    });

    it("AC-history-branch-3: the dashboard counts the cloud's records with its own, each once, and with no network what it fetched last", async () => {
        const { parent, bare } = origin();
        const cloud = clone(parent, bare, "cloud");
        expect((await gate(cloud, CLOUD, true)).exitCode).toBe(0);
        expect(
            timing(cloud, CLOUD, {
                hook_event_name: "PermissionRequest",
                tool_name: "Bash",
                tool_input: { command: "git push" },
                permission_suggestions: [],
            }),
        ).toBe(0);
        expect(timing(cloud, CLOUD)).toBe(0);
        expect(sent(cloud, bare).size).toBe(3);
        const laptop = clone(parent, bare, "laptop", "master");
        const now = Date.now() + 60_000;
        const merged = {
            number: 7,
            branch: "feature/t",
            createdAt: new Date(now - 30_000).toISOString(),
            mergedAt: new Date(now).toISOString(),
        };
        const pullIn = async (root: string) => {
            const result = await dashboardAsJson({
                cwd: root,
                days: 30,
                out: undefined,
                now: () => new Date(now + 60_000),
                catalog: fakeCatalog,
                wall: () => Promise.resolve([]),
                ci: () => Promise.resolve({ state: "off", syncedTo: null, reason: "" }),
                merged: () =>
                    Promise.resolve({
                        state: "read",
                        reason: "",
                        pulls: [
                            {
                                ...merged,
                                reviewed: false,
                                saysNoReview: false,
                                findings: [],
                                files: [],
                                gateSection: false,
                                gateReason: null,
                                bugFix: false,
                            },
                        ],
                    }),
                exceptions: () => ({ workarounds: [], disabledGuards: [], unbackedNumbers: [], unguardedPromises: [] }),
                gateChanges: () => [],
                online: false,
                fetch: fetchHistoryBranch,
                open: () => Promise.resolve([]),
            });
            const pull = (JSON.parse(result.text) as { cost: { pulls: Record<string, unknown>[] } }).cost.pulls[0] ?? {};
            return [pull["number"], pull["environment"], pull["kind"], pull["rounds"], (pull["stops"] as unknown[] | undefined)?.length];
        };
        const expected = [7, "cloud", "feature", { first: 1, main: 0, ship: 0, review: 0, proof: 0, change: 0 }, 1];

        expect(await pullIn(laptop)).toEqual(expected);
        expect(await pullIn(cloud)).toEqual(expected);
        git(laptop, "remote", "set-url", "origin", path.join(parent, "nowhere.git"));
        expect(await pullIn(laptop)).toEqual(expected);
    });

    it("AC-history-branch-4: outside the cloud writes nothing to suwgate-history and keeps its records in its own clone", async () => {
        const { parent, bare } = origin();
        const root = clone(parent, bare, "laptop");

        expect((await gate(root, LAPTOP)).exitCode).toBe(0);
        expect(timing(root, LAPTOP)).toBe(0);
        expect(sendNow(root, LAPTOP)).toBe("off");

        expect(branchExists(bare)).toBe(false);
        expect([local(root, "suwgate-runs.jsonl").length, local(root, "suwgate-timing.jsonl").length]).toEqual([1, 1]);
    });
});
