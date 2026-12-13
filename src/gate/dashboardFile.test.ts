import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { MergedPull } from "./dashboard.ts";
import { dashboardAsJson } from "./dashboardFile.ts";
import { fakeCatalog, run } from "./dashboardTesting.ts";

const CLI = path.resolve(import.meta.dirname, "../cli.ts");
let parent = "";

function repository(name: string, config = "profiles: [library]\n"): string {
    const root = path.join(parent, name);
    execFileSync("git", ["init", "-q", "-b", "master", root]);
    writeFileSync(path.join(root, "suwgate.yml"), config);
    execFileSync("git", ["add", "."], { cwd: root });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first"], { cwd: root });
    return root;
}

function suwgate(root: string, ...args: string[]) {
    const result = spawnSync(process.execPath, [CLI, ...args], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, CI: "" },
    });
    return { exitCode: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
}

function seedHistory(root: string): string {
    const file = path.join(root, ".git", "suwgate-runs.jsonl");
    const at = new Date(new Date().getTime() - 3_600_000).toISOString();
    writeFileSync(file, `${JSON.stringify(run({ at, verdict: "red", branch: "feature/seed", guards: { hooks: 1 } }))}\n`);
    return file;
}

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-dashboard-"));
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

describe("suwgate dashboard", () => {
    it("AC-dashboard-1: writes one HTML file in the git common directory, prints its path and shows the panel and six questions", () => {
        const root = repository("one");
        seedHistory(root);

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(result.out).toBe(path.join(root, ".git", "suwgate-dashboard.html"));
        const html = readFileSync(result.out, "utf8");
        for (const id of ["attention", "pull-time", "work", "rounds", "asked", "parallel", "flaky"])
            expect(html).toContain(`<section id="${id}"`);
        expect(html).toContain("last 90 days");
    });

    it("AC-dashboard-2: changes nothing but its file: no run is appended and the working tree stays clean", () => {
        const root = repository("two");
        const history = seedHistory(root);
        const before = readFileSync(history, "utf8");

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(readFileSync(history, "utf8")).toBe(before);
        expect(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" })).toBe("");
    });

    it("AC-dashboard-7: succeeds and says once that the wall was not checked when GitHub does not answer", () => {
        const root = repository("seven");

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(readFileSync(result.out, "utf8").match(/the wall was not checked/g)).toHaveLength(1);
    });

    it("AC-dashboard-10: writes the page with no recorded runs and says no data in every question", () => {
        const root = repository("ten");

        const html = readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8");

        expect(html.match(/No data/g)?.length).toBeGreaterThanOrEqual(6);
    });

    it("AC-dashboard-25: makes the page when GitHub cannot be asked and says why, and asks GitHub nothing with --no-ci", () => {
        const root = repository("no-github");
        seedHistory(root);

        const asked = readFileSync(suwgate(root, "dashboard").out, "utf8");
        const notAsked = readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8");

        expect(asked).toContain("this machine · CI not read: ");
        expect(asked).toContain("pull requests not read: ");
        expect(notAsked).toContain("CI not asked · pull requests not asked");
        expect(existsSync(path.join(root, ".git", "suwgate-ci-runs.jsonl"))).toBe(false);
    });

    it("AC-dashboard-11: changes the period of every number with --days and writes where --out says", () => {
        const root = repository("eleven");
        const target = path.join(parent, "elsewhere.html");

        const result = suwgate(root, "dashboard", "--days", "7", "--out", target, "--no-ci");

        expect(result.out).toBe(target);
        expect(readFileSync(target, "utf8")).toContain("last 7 days · this machine");
        expect(suwgate(root, "dashboard", "--days", "0").exitCode).toBe(2);
        expect(suwgate(root, "dashboard", "--days", "91").err).toContain("from 1 to 90");
    });

    it("AC-dashboard-28: refuses --serve and --port, says the page is a file and names the command that writes it", () => {
        const root = repository("serve");

        for (const args of [["--serve"], ["--port", "4780"], ["--serve", "--port", "4780"]]) {
            const result = suwgate(root, "dashboard", ...args);
            expect(result.exitCode).toBe(2);
            expect(result.err).toContain("the page is a file now, with no live mode: run suwgate dashboard --open");
        }
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
    });

    it("AC-dashboard-28: --open writes the page and opens it with the platform's opener", () => {
        const root = repository("open");
        const bin = path.join(parent, "open-bin");
        const opened = path.join(parent, "opened.txt");
        mkdirSync(bin, { recursive: true });
        for (const opener of ["xdg-open", "open"])
            writeFileSync(path.join(bin, opener), `#!/bin/sh\nprintf '%s' "$1" > '${opened}'\n`, { mode: 0o755 });
        const page = path.join(root, ".git", "suwgate-dashboard.html");

        const result = spawnSync(process.execPath, [CLI, "dashboard", "--no-ci", "--open"], {
            cwd: root,
            encoding: "utf8",
            env: { ...process.env, CI: "", PATH: `${bin}:${process.env["PATH"] ?? ""}` },
        });

        expect([result.status, result.stdout.trim()]).toEqual([0, page]);
        expect(readFileSync(opened, "utf8")).toBe(page);
    });

    it("exits 2 with the configuration problems and writes no file when suwgate.yml is not valid", () => {
        const root = repository("broken", "profiles: [nonsense]\n");

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(2);
        expect(result.err).toContain("suwgate dashboard: suwgate.yml is not valid:");
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
    });

    it("AC-dashboard-9: counts the pull requests merged into master since the cleaning that suwgate garden-ran recorded, and refuses a bad kind", () => {
        const root = repository("nine");
        const commit = (message: string) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", message], {
                cwd: root,
            });
        for (let index = 0; index < 49; index += 1) commit(`change ${index}`);
        const due = readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8");

        expect(suwgate(root, "garden-ran", "docs=3", "guards=2").exitCode).toBe(0);
        expect(suwgate(root, "garden-ran", "Docs=3").exitCode).toBe(2);

        expect(due).toContain("50 pull requests merged into master and the cleaning has never run here");
        expect(readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8")).not.toContain("merged into master");
    });

    it("AC-dashboard-42: shows in --json what the timing hook recorded a permission prompt asked for, and the kinds of work", () => {
        const root = repository("timing");
        const hook = (fields: Record<string, unknown>) =>
            spawnSync(process.execPath, [CLI, "hook", "timing"], {
                cwd: root,
                input: JSON.stringify({ session_id: "s", hook_event_name: "PostToolUse", tool_name: "Bash", ...fields }),
                env: { ...process.env, CLAUDE_PROJECT_DIR: root },
            }).status;

        expect(hook({ hook_event_name: "PermissionRequest", tool_input: { command: "gh pr merge 1 --merge" } })).toBe(0);
        expect(hook({ tool_input: { command: "gh pr merge 1 --merge" }, duration_ms: 1 })).toBe(0);
        expect(hook({ tool_input: { command: "git commit -m x" }, duration_ms: 1 })).toBe(0);
        const json = JSON.parse(suwgate(root, "dashboard", "--json", "--no-ci").out) as {
            asked: { asked: string; times: number }[];
            work: { kinds: { kind: string }[]; permission: { times: number } };
        };

        expect(json.asked.map((row) => [row.asked, row.times])).toEqual([["gh pr merge", 1]]);
        expect(json.work.kinds.map((row) => row.kind).sort()).toEqual(["commit and push", "own work", "pull request and proof"]);
        expect(json.work.permission.times).toBe(1);
    });

    it("AC-dashboard-37: starts a reused branch after its merge from before the period, so its old runs stay out", async () => {
        const root = repository("reused");
        const day = 24 * 3_600_000;
        const now = Date.now();
        const at = (ms: number) => new Date(now - ms).toISOString();
        const runs = [
            run({ at: at(101 * day), seconds: 0, branch: "feature/r" }),
            run({ at: at(2 * day + 2 * 3_600_000), seconds: 0, branch: "feature/r" }),
        ];
        writeFileSync(path.join(root, ".git", "suwgate-runs.jsonl"), runs.map((record) => `${JSON.stringify(record)}\n`).join(""));
        const merged: MergedPull[] = [
            { number: 1, branch: "feature/r", createdAt: at(101 * day), mergedAt: at(100 * day) },
            { number: 2, branch: "feature/r", createdAt: at(2 * day + 3_600_000), mergedAt: at(2 * day) },
        ];
        const result = await dashboardAsJson({
            cwd: root,
            days: 7,
            out: undefined,
            now: () => new Date(now),
            catalog: fakeCatalog,
            wall: () => Promise.resolve([]),
            ci: () => Promise.resolve({ state: "off", syncedTo: null, reason: "" }),
            pulls: (_root, since) =>
                Promise.resolve({
                    state: "read",
                    reason: "",
                    pulls: merged.filter((pull) => Date.parse(pull.mergedAt) >= since.getTime()),
                }),
            garden: () => null,
        });

        const json = JSON.parse(result.text) as { pullTimes: { pulls: { number: number; totalSeconds: number }[] } };
        expect(json.pullTimes.pulls.map((pull) => [pull.number, pull.totalSeconds])).toEqual([[2, 2 * 3600]]);
    });

    it("AC-dashboard-21: dashboard --json prints the data as one object, writes no file and keeps the history as it was", () => {
        const root = repository("json");
        const history = seedHistory(root);
        const before = readFileSync(history, "utf8");

        const result = suwgate(root, "dashboard", "--json", "--days", "7", "--no-ci");

        expect(result.exitCode).toBe(0);
        const json = JSON.parse(result.out) as { schemaVersion: number; days: number };
        expect([json.schemaVersion, json.days]).toEqual([2, 7]);
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
        expect(readFileSync(history, "utf8")).toBe(before);
        expect(suwgate(root, "dashboard", "--json", "--out", path.join(parent, "x.html")).exitCode).toBe(2);
    });
});
