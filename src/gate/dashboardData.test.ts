import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { commit, git, temporaryFolder, write } from "../testRepository.ts";
import type { MergedPull } from "./dashboard.ts";
import { dashboardAsJson, freshFix } from "./dashboardFile.ts";
import type { Pull } from "./dashboardSpeed.ts";
import { CLI, libraryOnMaster, request, run, suwgate } from "./dashboardTesting.ts";

const collectedPull: Pull = {
    number: 1,
    branch: "fix/a",
    mergedAt: "2026-11-26T10:00:00.000Z",
    at: "2026-11-26T10:00:00.000Z",
    kind: "bug fix",
    lines: 1,
    size: null,
    mergeCommit: null,
    environment: "laptop",
    workMs: null,
    minutes: {},
    timed: false,
    rounds: {},
    shipRounds: 0,
    redSteps: {},
    stops: [],
};

describe("what suwgate dashboard reads from git and GitHub", () => {
    it("AC-garden-trigger-6: counts in --json from the newest pull request of a chore/garden-* branch merged on GitHub, not from a local trace", async () => {
        const root = libraryOnMaster();
        const now = Date.now();
        const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
        const merged: MergedPull[] = [
            { number: 1, branch: "chore/garden-2026-12-01", createdAt: at(50), mergedAt: at(48), bugFix: false, garden: true },
            { number: 2, branch: "chore/garden-2026-12-01-2", createdAt: at(30), mergedAt: at(24), bugFix: false, garden: true },
            { number: 3, branch: "feature/x", createdAt: at(20), mergedAt: at(10), bugFix: false },
        ];

        const result = await dashboardAsJson(request(root, now, merged));

        const json = JSON.parse(result.text) as { garden: { since: string }; gardens: { at: string; pulls: number[] }[] };
        expect(json.garden.since).toBe(at(24));
        expect(json.gardens).toEqual([{ from: at(48), at: at(24), pulls: [1, 2] }]);
        expect(suwgate(root, "garden-ran", "docs=1").exitCode).toBe(2);
    });

    it("AC-dashboard-42: counts in --json the stop the timing hook recorded on the branch of a merged pull request, with its fix", async () => {
        const root = libraryOnMaster();
        git(root, "checkout", "-q", "-b", "feature/t");
        const hook = (fields: Record<string, unknown>) =>
            spawnSync(process.execPath, [CLI, "hook", "timing"], {
                cwd: root,
                input: JSON.stringify({ session_id: "s", hook_event_name: "PostToolUse", tool_name: "Bash", cwd: root, ...fields }),
                env: { ...process.env, CLAUDE_PROJECT_DIR: root },
            }).status;
        const now = Date.now();
        writeFileSync(
            path.join(root, ".git", "suwgate-runs.jsonl"),
            `${JSON.stringify(run({ at: new Date(now - 3_600_000).toISOString(), seconds: 0, branch: "feature/t" }))}\n`,
        );

        expect(hook({ hook_event_name: "PermissionRequest", tool_input: { command: "cd x && gh pr merge 1 --merge" } })).toBe(0);
        expect(hook({ tool_input: { command: "git commit -m x" }, duration_ms: 1 })).toBe(0);
        const merged: MergedPull = {
            number: 1,
            branch: "feature/t",
            createdAt: new Date(now).toISOString(),
            mergedAt: new Date(now + 60_000).toISOString(),
            bugFix: false,
        };
        const result = await dashboardAsJson(request(root, now, [merged]));

        const json = JSON.parse(result.text) as { asked: { rows: { asked: string; fix: string; stops: { samples: number } }[] } };
        expect(json.asked.rows.map((row) => [row.asked, row.fix, row.stops.samples])).toEqual([["cd x + gh pr merge", "split", 1]]);
    });

    it("AC-dashboard-75: reads the branches and worktrees from git: a merged pull request's branch and worktree, and a branch with commits and no pull request, never the main checkout", async () => {
        const root = libraryOnMaster();
        git(root, "branch", "feature/done");
        const worktree = path.join(temporaryFolder(), "leftovers-done");
        git(root, "worktree", "add", "-q", worktree, "feature/done");
        git(root, "checkout", "-q", "-b", "feature/idea");
        commit(root, {});
        git(root, "checkout", "-q", "master");
        const now = Date.now() + 3_600_000;
        const merged: MergedPull[] = [
            {
                number: 3,
                branch: "feature/done",
                createdAt: new Date(now - 7_200_000).toISOString(),
                mergedAt: new Date(now).toISOString(),
                bugFix: false,
            },
        ];

        const result = await dashboardAsJson(request(root, now, merged));

        const json = JSON.parse(result.text) as { later: { list: string[] }[] };
        expect(json.later.map((item) => item.list)).toEqual([
            ["branch feature/done · #3 merged 0 h ago", `worktree ${worktree} · #3 merged 0 h ago`],
            ["branch feature/idea · last commit 1 h ago"],
        ]);
    });

    it("AC-dashboard-37: starts a reused branch after its merge from before the period, so its old runs stay out", async () => {
        const root = libraryOnMaster();
        const day = 24 * 3_600_000;
        const now = Date.now();
        const at = (ms: number) => new Date(now - ms).toISOString();
        const runs = [
            run({
                at: at(101 * day),
                seconds: 0,
                mode: "ship",
                branch: "feature/r",
                kind: "feature",
                reason: "first",
                version: "0.41.0",
                steps: [{ id: "lint", verdict: "pass", seconds: 1 }],
            }),
            run({
                at: at(2 * day + 2 * 3_600_000),
                seconds: 0,
                mode: "ship",
                branch: "feature/r",
                kind: "bug fix",
                reason: "first",
                version: "0.41.0",
                steps: [{ id: "lint", verdict: "pass", seconds: 1 }],
            }),
        ];
        writeFileSync(path.join(root, ".git", "suwgate-runs.jsonl"), runs.map((record) => `${JSON.stringify(record)}\n`).join(""));
        const merged: MergedPull[] = [
            { number: 1, branch: "feature/r", createdAt: at(101 * day), mergedAt: at(100 * day), bugFix: false },
            { number: 2, branch: "feature/r", createdAt: at(2 * day + 3_600_000), mergedAt: at(2 * day), bugFix: false },
        ];

        const result = await dashboardAsJson({ ...request(root, now, merged), days: 7 });

        const json = JSON.parse(result.text) as { cost: { pulls: { number: number; kind: string }[] } };
        expect(json.cost.pulls.map((pull) => [pull.number, pull.kind])).toEqual([
            [1, "feature"],
            [2, "bug fix"],
        ]);
    });

    it("AC-dashboard-77: compares the suwgate that counts the page with the version master pins, in the root or one folder down, and says nothing when master names no version", async () => {
        const root = libraryOnMaster();
        const kindsWith = async (file: string, pin: string) => {
            mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
            writeFileSync(path.join(root, file), JSON.stringify({ devDependencies: { "@maniumek/suwgate": pin } }));
            git(root, "add", ".");
            git(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", pin);
            const json = JSON.parse((await dashboardAsJson(request(root, Date.now(), []))).text) as { now: { kind: string }[] };
            return json.now.map((item) => item.kind).filter((kind) => kind === "outdated");
        };

        expect(await kindsWith("Web/package.json", "^999.0.0")).toEqual(["outdated"]);
        expect(await kindsWith("Web/package.json", "0.0.1")).toEqual([]);
        expect(await kindsWith("Web/package.json", "catalog:")).toEqual([]);
        expect(await kindsWith("Web/package.json", "workspace:*")).toEqual([]);
        expect(await kindsWith("package.json", "999.0.0")).toEqual(["outdated"]);
    });

    it("AC-dashboard-78: takes the structure, the pairs and the exceptions from master whatever branch and files the folder has", () => {
        const root = libraryOnMaster();
        const registry = (number: string) =>
            JSON.stringify({ numbers: [{ number, file: "src/a.ts", context: "a limit", since: "2026-12-01", proposal: "remove" }] });
        const counted = () => {
            const json = JSON.parse(suwgate(root, "dashboard", "--json", "--no-ci").out) as {
                structure: { files: number; reach: { value: number }; worst: { file: string }[] }[];
                exceptions: { groups: { items: { what: string }[] }[] };
            };
            return {
                parts: json.structure.map((part) => [part.files, part.reach.value, part.worst.map((worst) => worst.file)]),
                exceptions: json.exceptions.groups.flatMap((group) => group.items.map((item) => item.what)),
            };
        };
        commit(root, {
            "src/a.ts": 'import { b } from "./b.ts";\nexport const a = b;\n',
            "src/b.ts": "export const b = 1;\n",
            "suwgate-garden.yml": registry("on master"),
        });
        git(root, "checkout", "-q", "-b", "feature/x");
        commit(root, { "src/b.ts": 'import { a } from "./a.ts";\nexport const b = a;\n', "suwgate-garden.yml": registry("on the branch") });
        write(root, {
            "src/c.ts": 'import { a } from "./a.ts";\nexport const c = a;\n',
            "suwgate.yml": "profiles: [library]\nguards:\n  skip: []\n",
        });

        expect(counted()).toEqual({ parts: [[2, 75, ["src/b.ts"]]], exceptions: ["on master"] });
    });

    it("AC-dashboard-49: lists in --json the files of a part by commits on master since the last garden times reach, leaving out one changed once that reaches no other file, and AC-dashboard-58 the pairs changed together that do not depend on each other", () => {
        const root = libraryOnMaster();
        commit(root, {
            "src/core.ts": "export const a = 1;\n",
            "src/user.ts": 'import { a } from "./core.ts";\nexport const b = a;\n',
            "src/lone.ts": "export const c = 1;\n",
        });
        commit(root, { "src/core.ts": "export const a = 2;\n", "src/lone.ts": "export const c = 2;\n" });
        commit(root, { "src/core.ts": "export const a = 3;\n", "src/lone.ts": "export const c = 3;\n" });
        commit(root, { "src/core.ts": "export const a = 4;\n", "src/lone.ts": "export const c = 4;\n" });
        for (let count = 0; count < 10; count++) commit(root, { "src/busy.ts": `export const d = ${count};\n` });

        const json = JSON.parse(suwgate(root, "dashboard", "--json", "--no-ci").out) as {
            structure: {
                profile: string;
                pairs: { files: string[]; commits: number }[];
                worst: { file: string; changes: number; reach: number; coupledWith: string[] }[];
            }[];
        };

        const [part] = json.structure;
        expect(part?.pairs).toEqual([{ files: ["src/core.ts", "src/lone.ts"], commits: 3 }]);
        expect(part?.worst.map((file) => [file.file, file.changes, file.reach, file.coupledWith])).toEqual([
            ["src/busy.ts", 10, 1, []],
            ["src/core.ts", 4, 2, ["src/lone.ts"]],
            ["src/lone.ts", 4, 1, ["src/core.ts"]],
        ]);
    });

    it("AC-dashboard-48: measures the days before the first full gate on master from master's history, once per commit", async () => {
        const root = libraryOnMaster();
        const now = Date.parse("2026-12-10T12:00:00.000Z");
        commit(
            root,
            { "src/core.ts": "export const a = 1;\n", "src/user.ts": 'import { a } from "./core.ts";\n' },
            { at: "2026-12-06T10:00:00Z" },
        );
        commit(root, { "src/lone.ts": "export const c = 1;\n" }, { at: "2026-12-08T10:00:00Z" });
        writeFileSync(
            path.join(root, ".git", "suwgate-runs.jsonl"),
            `${JSON.stringify(
                run({
                    at: "2026-12-09T10:00:00.000Z",
                    mode: "full",
                    branch: "master",
                    structure: [{ profile: "library", files: 3, reach: 0.3, tangle: [], worst: [] }],
                }),
            )}\n`,
        );
        const reachPoints = async () => {
            const json = JSON.parse((await dashboardAsJson({ ...request(root, now, []), days: 7 })).text) as {
                structure: { reach: { trend: { points: { at: string; value: number }[] } } }[];
            };
            return json.structure[0]?.reach.trend.points.map((point) => [point.at.slice(0, 10), Number(point.value.toFixed(2))]);
        };

        const first = await reachPoints();

        expect(first).toEqual([
            ["2026-12-06", 75],
            ["2026-12-07", 75],
            ["2026-12-08", 44.44],
            ["2026-12-09", 30],
        ]);
        expect(existsSync(path.join(root, ".git", "suwgate-structure-history.json"))).toBe(true);
        expect(await reachPoints()).toEqual(first);
    });

    it("AC-dashboard-55: counts a bug fix as fresh when it changes lines written since the garden before it", () => {
        const root = libraryOnMaster();
        const save = (content: string, at: string) => commit(root, { "src.ts": content }, { at });
        save("export const old = 1;\nexport const fresh = 1;\n", "2026-11-01T10:00:00Z");
        save("export const old = 1;\nexport const fresh = 2;\n", "2026-11-20T10:00:00Z");
        git(root, "checkout", "-q", "-b", "fix/a");
        const fixFresh = save("export const old = 1;\nexport const fresh = 3;\n", "2026-11-25T10:00:00Z");
        git(root, "checkout", "-q", "master");
        git(root, "checkout", "-q", "-b", "fix/b");
        const fixOld = save("export const old = 2;\nexport const fresh = 2;\n", "2026-11-25T10:00:00Z");
        const layout = { profiles: ["library" as const], directories: {} };
        const pull = (commit: string) => ({ ...collectedPull, mergeCommit: commit });

        expect(freshFix(root, layout, pull(fixFresh), "2026-11-10T00:00:00.000Z")).toBe(true);
        expect(freshFix(root, layout, pull(fixOld), "2026-11-10T00:00:00.000Z")).toBe(false);
    });

    it("AC-dashboard-55: follows a line by its content, so a line moved since the garden keeps the day it was written", () => {
        const root = libraryOnMaster();
        const save = (lines: string[], at: string) => commit(root, { "src.ts": `${lines.join("\n")}\n` }, { at });
        const moving = "export const theLineThatMovesDownBelow = 1;";
        const rest = ["export const firstOtherLine = 1;", "export const secondOtherLine = 2;", "export const thirdOtherLine = 3;"];
        save([moving, ...rest], "2026-11-01T10:00:00Z");
        save([...rest, moving], "2026-11-20T10:00:00Z");
        git(root, "checkout", "-q", "-b", "fix/moved");
        const fix = save([...rest, moving.replace("= 1", "= 2")], "2026-11-25T10:00:00Z");
        const layout = { profiles: ["library" as const], directories: {} };

        expect(freshFix(root, layout, { ...collectedPull, mergeCommit: fix }, "2026-11-10T00:00:00.000Z")).toBe(false);
    });
});
