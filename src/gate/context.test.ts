import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { renderContext, readContext, type ContextData } from "./context.ts";
import type { DashboardRequest } from "./dashboardFile.ts";
import { fakeCatalog, NOW, run } from "./dashboardTesting.ts";

const CLI = path.resolve(import.meta.dirname, "../cli.ts");
let parent = "";

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-context-"));
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

function data(overrides: Partial<ContextData> = {}): ContextData {
    return {
        version: "0.17.0",
        binary: "`node src/cli.ts`",
        profiles: ["library"],
        guardSets: ["stack"],
        unwiredHooks: [],
        branch: "feature/x",
        branchRuns: [],
        stoppedIds: [],
        attention: 0,
        ...overrides,
    };
}

function repository(name: string, config: string | null = "profiles: [library]\n"): string {
    const root = path.join(parent, name);
    execFileSync("git", ["init", "-q", "-b", "feature/here", root]);
    if (config !== null) writeFileSync(path.join(root, "suwgate.yml"), config);
    return root;
}

function requestFor(root: string, wall: DashboardRequest["wall"] = () => Promise.resolve([])): DashboardRequest {
    return {
        cwd: root,
        days: 30,
        out: undefined,
        now: () => new Date(),
        ci: () => Promise.resolve({ state: "off" as const, syncedTo: null, reason: "" }),
        catalog: fakeCatalog,
        extraFiles: [],
        wall,
        criterionIds: () => [],
        plugin: () => null,
        garden: () => null,
        timing: () => ({
            work: [],
            workMs: 0,
            waiting: { permission: { times: 0, totalMs: 0 }, turn: { times: 0, totalMs: 0 } },
            background: {},
        }),
    };
}

describe("suwgate context", () => {
    it("context: names the ship skill, the never-full-gate rule and the three sizes", () => {
        const text = renderContext(data());

        for (const phrase of [
            "/suwgate:ship",
            "Never run the full gate",
            "`suwgate check` without `--quick`",
            "--no-verify",
            "small change",
            "normal one",
            "careful one",
            "decides the merge",
            "/suwgate:doctor",
            "suwgate dashboard --json",
            "insights",
        ]) {
            expect(text, phrase).toContain(phrase);
        }
    });

    it("context: lists the hooks that are not wired, or says all five are wired", () => {
        expect(renderContext(data({ unwiredHooks: ["guard-pr", "pre-push"] }))).toContain("hooks not wired here: guard-pr, pre-push");
        expect(renderContext(data())).toContain("all five hooks wired");
    });

    it("context: reports the last red run of the current branch with its cause and the red runs among the last", () => {
        const runs = [
            run({ at: "2026-12-01T10:00:00.000Z", branch: "feature/x" }),
            run({ at: "2026-12-02T09:00:00.000Z", branch: "feature/x", verdict: "red", guards: { "repository-layout": 1 } }),
        ];

        const text = renderContext(data({ branchRuns: runs, stoppedIds: ["repository-layout"], attention: 1 }));

        expect(text).toContain(
            "Branch feature/x: last run 2 Dec 09:00 UTC, red, stopped by repository-layout; red runs among the last 2 here: 1.",
        );
        expect(text).toContain("1 thing from the runs and the hooks need the owner (stopped the gate: repository-layout)");
        expect(renderContext(data())).toContain("no run recorded here yet");
    });

    it("context: stays under 1,800 characters with a long history and long names", () => {
        const long = "x".repeat(400);
        const runs = Array.from({ length: 500 }, (_, index) =>
            run({ at: new Date(NOW.getTime() - index * 60_000).toISOString(), verdict: "red", guards: { [long]: 1 } }),
        );

        const text = renderContext(
            data({
                branchRuns: runs,
                branch: long,
                stoppedIds: [long, long, long, long],
                unwiredHooks: ["guard-edit", "guard-pr", "stop", "pre-commit", "pre-push"],
                attention: 9,
                profiles: ["web", "library", "dotnet", "database"],
            }),
        );

        expect(text.length).toBeLessThanOrEqual(1800);
        expect(text).toContain("/suwgate:ship");
    });

    it("context: reads local data only and never asks for the wall", () => {
        const root = repository("no-wall");
        const calls: string[] = [];
        const request = requestFor(root, () => {
            calls.push("wall");
            throw new Error("the wall must not be asked");
        });
        appendFileSync(
            path.join(root, ".git", "suwgate-runs.jsonl"),
            `${JSON.stringify(run({ at: new Date().toISOString(), branch: "feature/here", verdict: "red", guards: { hooks: 1 } }))}\n`,
        );

        const text = readContext(request, "0.17.0", path.join(root, "src", "cli.ts"));

        expect(calls).toEqual([]);
        expect(text).toContain("Branch feature/here: last run");
        expect(text).toContain("stopped by hooks");
        expect(text).toContain("`node src/cli.ts`");
        expect(text).toContain("hooks not wired here: guard-edit, guard-pr, stop, pre-commit, pre-push");
    });

    it("context: prints nothing without a suwgate.yml or with an invalid one, and exits 0", () => {
        const none = repository("none", null);
        const invalid = repository("invalid", "profiles: [nonsense]\n");
        mkdirSync(path.join(parent, "outside"), { recursive: true });

        for (const cwd of [none, invalid, path.join(parent, "outside")]) {
            const result = spawnSync(process.execPath, [CLI, "context"], { cwd, encoding: "utf8" });
            expect([result.status, result.stdout, result.stderr]).toEqual([0, "", ""]);
        }
        const filled = spawnSync(process.execPath, [CLI, "context"], { cwd: repository("filled"), encoding: "utf8" });
        expect(filled.status).toBe(0);
        expect(filled.stdout).toContain("/suwgate:ship");
    });
});
