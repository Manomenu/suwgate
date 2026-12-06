import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { run } from "./dashboardTesting.ts";

const CLI = path.resolve(import.meta.dirname, "../cli.ts");
let parent = "";
let configDir = "";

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
        env: { ...process.env, CLAUDE_CONFIG_DIR: configDir, CI: "" },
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
    configDir = path.join(parent, "claude");
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

describe("suwgate dashboard", () => {
    it("AC-dashboard-1: writes one HTML file in the git common directory, prints its path and shows all nine parts", () => {
        const root = repository("one");
        seedHistory(root);

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(result.out).toBe(path.join(root, ".git", "suwgate-dashboard.html"));
        const html = readFileSync(result.out, "utf8");
        for (const slug of ["wall", "runs", "broken", "branches", "have", "criteria", "suwagent", "cleaning", "timing"]) {
            expect(html).toContain(`id="part-${slug}"`);
        }
        expect(html).toContain("hooks stopped the gate 1 time");
        expect(html).toContain("feature/seed");
    });

    it("AC-dashboard-2: changes nothing but its file: no run is appended and the working tree stays clean", () => {
        const root = repository("two");
        const history = seedHistory(root);
        const before = readFileSync(history, "utf8");

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(readFileSync(history, "utf8")).toBe(before);
        expect(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" })).toBe("");
        expect(readFileSync(result.out, "utf8")).not.toMatch(/<script|<form|<button|<input/);
    });

    it("AC-dashboard-7: succeeds and says not checked when GitHub does not answer", () => {
        const root = repository("seven");

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(readFileSync(result.out, "utf8")).toContain("not checked");
    });

    it("AC-dashboard-10: writes the page with no recorded runs and says so in parts 2 to 4", () => {
        const root = repository("ten");

        const html = readFileSync(suwgate(root, "dashboard").out, "utf8");

        expect(html.match(/No runs recorded in the last 30 days\. Commands that record a run: suwgate check/g)).toHaveLength(3);
    });

    it("AC-dashboard-25: makes the page of this machine's runs when GitHub cannot be asked, and asks nothing with --no-ci", () => {
        const root = repository("no-github");
        seedHistory(root);

        const asked = readFileSync(suwgate(root, "dashboard").out, "utf8");
        const notAsked = readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8");

        expect(asked).toContain("this machine · CI not read: ");
        expect(asked).toContain("feature/seed");
        expect(notAsked).not.toContain("CI not read");
        expect(existsSync(path.join(root, ".git", "suwgate-ci-runs.jsonl"))).toBe(false);

        const at = new Date(new Date().getTime() - 7_200_000).toISOString();
        writeFileSync(
            path.join(root, ".git", "suwgate-ci-runs.jsonl"),
            `${JSON.stringify(run({ at, mode: "full", ci: true, branch: "feature/from-ci" }))}\n`,
        );
        expect(readFileSync(suwgate(root, "dashboard").out, "utf8")).toContain("feature/from-ci");
        expect(readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8")).not.toContain("feature/from-ci");
    });

    it("AC-dashboard-11: changes the period of every number with --days and writes where --out says", () => {
        const root = repository("eleven");
        const target = path.join(parent, "elsewhere.html");

        const result = suwgate(root, "dashboard", "--days", "7", "--out", target);

        expect(result.out).toBe(target);
        expect(readFileSync(target, "utf8")).toContain("last 7 days · this machine");
        expect(suwgate(root, "dashboard", "--days", "0").exitCode).toBe(2);
        expect(suwgate(root, "dashboard", "--days", "91").err).toContain("from 1 to 90");
    });

    it("exits 2 with the configuration problems and writes no file when suwgate.yml is not valid", () => {
        const root = repository("broken", "profiles: [nonsense]\n");

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(2);
        expect(result.err).toContain("suwgate dashboard: suwgate.yml is not valid:");
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
    });

    it("AC-dashboard-9: shows the cleaning that suwgate garden-ran recorded and refuses a bad kind", () => {
        const root = repository("nine");

        expect(suwgate(root, "garden-ran", "docs=3", "guards=2").exitCode).toBe(0);
        const bad = suwgate(root, "garden-ran", "Docs=3");

        expect(bad.exitCode).toBe(2);
        expect(
            readFileSync(path.join(root, ".git", "suwgate-garden.jsonl"), "utf8")
                .trim()
                .split("\n"),
        ).toHaveLength(1);
        const html = readFileSync(suwgate(root, "dashboard").out, "utf8");
        expect(html).toContain("5 items found");
        expect(html).toContain("<span>3</span>");
    });

    it("AC-dashboard-27: shows in --json the shipping steps the timing hook recorded, nested under their agent, the waiting apart and a background one as not measured", () => {
        const root = repository("timing");
        const hook = (fields: Record<string, unknown>) =>
            spawnSync(process.execPath, [CLI, "hook", "timing"], {
                cwd: root,
                input: JSON.stringify({ session_id: "s", hook_event_name: "PostToolUse", tool_name: "Bash", ...fields }),
                env: { ...process.env, CLAUDE_PROJECT_DIR: root },
            }).status;

        expect(hook({ hook_event_name: "SubagentStart", agent_id: "a", agent_type: "suwgate:simplifier" })).toBe(0);
        expect(hook({ agent_id: "a", tool_input: { command: "git commit -m x" }, duration_ms: 1 })).toBe(0);
        expect(hook({ hook_event_name: "SubagentStop", agent_id: "a", agent_type: "suwgate:simplifier" })).toBe(0);
        expect(hook({ hook_event_name: "PermissionRequest" })).toBe(0);
        expect(hook({ tool_input: { command: "gh pr merge 1 --merge" }, duration_ms: 1 })).toBe(0);
        expect(hook({ tool_input: { command: "gh run watch 2", run_in_background: true }, duration_ms: 300 })).toBe(0);
        expect(hook({ tool_input: { command: "ls" }, duration_ms: 5 })).toBe(0);
        expect(hook({ hook_event_name: "Stop" })).toBe(0);
        expect(hook({ hook_event_name: "UserPromptSubmit" })).toBe(0);
        const json = JSON.parse(suwgate(root, "dashboard", "--json", "--no-ci").out) as {
            timing: {
                work: { path: string[]; totalMs: number }[];
                waiting: { permission: { times: number }; turn: { times: number } };
                background: Record<string, number>;
            };
        };

        expect(json.timing.work.map((row) => row.path.join(" > ")).sort()).toEqual([
            "merge",
            "suwgate:simplifier",
            "suwgate:simplifier > git: commit",
            "suwgate:simplifier > own work",
        ]);
        expect(json.timing.work.find((row) => row.path.join(" > ") === "merge")?.totalMs).toBe(1);
        expect([json.timing.waiting.permission.times, json.timing.waiting.turn.times]).toEqual([1, 1]);
        expect(json.timing.background).toEqual({ "ci: wait": 1 });
    });

    it("dashboard --json: prints the data as one JSON object, writes no file and keeps the history as it was", () => {
        const root = repository("json");
        const history = seedHistory(root);
        const before = readFileSync(history, "utf8");

        const result = suwgate(root, "dashboard", "--json", "--days", "7");

        expect(result.exitCode).toBe(0);
        const json = JSON.parse(result.out) as { schemaVersion: number; days: number; stopped: { id: string }[] };
        expect(json.schemaVersion).toBe(1);
        expect(json.days).toBe(7);
        expect(json.stopped.map((own) => own.id)).toEqual(["hooks"]);
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
        expect(readFileSync(history, "utf8")).toBe(before);
    });

    it("dashboard --json: exits 2 with --serve or --out", () => {
        const root = repository("json-usage");

        expect(suwgate(root, "dashboard", "--json", "--serve").exitCode).toBe(2);
        expect(suwgate(root, "dashboard", "--json", "--out", path.join(parent, "x.html")).exitCode).toBe(2);
    });
});
