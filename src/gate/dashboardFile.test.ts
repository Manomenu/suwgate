import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { MergedPull } from "./dashboard.ts";
import { dashboardAsJson, freshFix, type DashboardRequest } from "./dashboardFile.ts";
import type { Pull } from "./dashboardSpeed.ts";
import { fakeCatalog, run } from "./dashboardTesting.ts";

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

function request(root: string, now: number, merged: readonly MergedPull[]): DashboardRequest {
    return {
        cwd: root,
        days: 90,
        out: undefined,
        now: () => new Date(now),
        catalog: fakeCatalog,
        wall: () => Promise.resolve([]),
        ci: () => Promise.resolve({ state: "off", syncedTo: null, reason: "" }),
        merged: () =>
            Promise.resolve({
                state: "read",
                reason: "",
                pulls: merged.map((pull) => ({
                    ...pull,
                    reviewed: false,
                    saysNoReview: false,
                    findings: [],
                    files: [],
                    gateSection: false,
                    gateReason: null,
                })),
            }),
        exceptions: () => ({ workarounds: [], disabledGuards: [], unbackedNumbers: [], unguardedPromises: [] }),
        gateChanges: () => [],
        online: false,
        fetch: () => undefined,
        open: () => Promise.resolve([]),
    };
}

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
    it("AC-dashboard-1: writes one HTML file in the git common directory, prints its path and shows the panel and every question", () => {
        const root = repository("one");
        seedHistory(root);

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(result.out).toBe(path.join(root, ".git", "suwgate-dashboard.html"));
        const html = readFileSync(result.out, "utf8");
        for (const id of ["attention", "cost", "work", "rounds", "asked", "structure", "findings", "exceptions"])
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

        expect(html.match(/No data/g)?.length).toBeGreaterThanOrEqual(5);
    });

    it("AC-dashboard-25: makes the page when GitHub cannot be asked and says why, and asks GitHub nothing with --no-ci", () => {
        const root = repository("no-github");
        seedHistory(root);
        const origin = path.join(parent, "no-github-origin.git");
        execFileSync("git", ["clone", "-q", "--bare", root, origin]);
        execFileSync("git", ["branch", "suwgate-history", "master"], { cwd: origin });
        execFileSync("git", ["remote", "add", "origin", origin], { cwd: root });

        const notAsked = readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8");
        const fetchedOffline = execFileSync("git", ["for-each-ref", "refs/suwgate/"], { cwd: root, encoding: "utf8" });
        const asked = readFileSync(suwgate(root, "dashboard").out, "utf8");

        expect(asked).toContain("CI runs were not read: ");
        expect(asked).toContain("pull requests were not read: ");
        expect(notAsked).toContain("CI not asked (--no-ci)");
        expect(notAsked).toContain("pull requests not asked (--no-ci)");
        expect(notAsked).not.toContain("were not read");
        expect(existsSync(path.join(root, ".git", "suwgate-ci-runs.jsonl"))).toBe(false);
        expect(fetchedOffline).toBe("");
    });

    it("AC-dashboard-11: changes the period of every number with --days and writes where --out says", () => {
        const root = repository("eleven");
        const target = path.join(parent, "elsewhere.html");

        const result = suwgate(root, "dashboard", "--days", "7", "--out", target, "--no-ci");

        expect(result.out).toBe(target);
        expect(readFileSync(target, "utf8")).toContain("last 7 days");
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

    it("AC-garden-trigger-6: counts in --json from the newest pull request of a chore/garden-* branch merged on GitHub, not from a local trace", async () => {
        const root = repository("garden-from-master");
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
        const root = repository("timing");
        execFileSync("git", ["checkout", "-q", "-b", "feature/t"], { cwd: root });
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
        const root = repository("leftovers");
        const commit = (cwd: string, message: string) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", message], { cwd });
        execFileSync("git", ["branch", "feature/done"], { cwd: root });
        execFileSync("git", ["worktree", "add", "-q", path.join(parent, "leftovers-done"), "feature/done"], { cwd: root });
        execFileSync("git", ["checkout", "-q", "-b", "feature/idea"], { cwd: root });
        commit(root, "an idea");
        execFileSync("git", ["checkout", "-q", "master"], { cwd: root });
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
            ["branch feature/done · #3 merged 0 h ago", `worktree ${path.join(parent, "leftovers-done")} · #3 merged 0 h ago`],
            ["branch feature/idea · last commit 1 h ago"],
        ]);
    });

    it("AC-dashboard-37: starts a reused branch after its merge from before the period, so its old runs stay out", async () => {
        const root = repository("reused");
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
        const root = repository("pinned");
        const kindsWith = async (file: string, pin: string) => {
            mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
            writeFileSync(path.join(root, file), JSON.stringify({ devDependencies: { "@maniumek/suwgate": pin } }));
            execFileSync("git", ["add", "."], { cwd: root });
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", pin], { cwd: root });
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
        const root = repository("master-not-folder");
        const save = (files: Record<string, string>) => {
            for (const [file, content] of Object.entries(files)) {
                mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
                writeFileSync(path.join(root, file), content);
            }
        };
        const commit = (files: Record<string, string>) => {
            save(files);
            execFileSync("git", ["add", "."], { cwd: root });
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "change"], { cwd: root });
        };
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
        commit({
            "src/a.ts": 'import { b } from "./b.ts";\nexport const a = b;\n',
            "src/b.ts": "export const b = 1;\n",
            "suwgate-garden.yml": registry("on master"),
        });
        execFileSync("git", ["checkout", "-q", "-b", "feature/x"], { cwd: root });
        commit({ "src/b.ts": 'import { a } from "./a.ts";\nexport const b = a;\n', "suwgate-garden.yml": registry("on the branch") });
        save({
            "src/c.ts": 'import { a } from "./a.ts";\nexport const c = a;\n',
            "suwgate.yml": "profiles: [library]\nguards:\n  skip: []\n",
        });

        expect(counted()).toEqual({ parts: [[2, 75, ["src/b.ts"]]], exceptions: ["on master"] });
    });

    it("AC-dashboard-49: lists in --json the files of a part by commits on master since the last garden times reach, leaving out one changed once that reaches no other file, and AC-dashboard-58 the pairs changed together that do not depend on each other", () => {
        const root = repository("structure");
        const commit = (files: Record<string, string>) => {
            for (const [file, content] of Object.entries(files)) {
                mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
                writeFileSync(path.join(root, file), content);
            }
            execFileSync("git", ["add", "."], { cwd: root });
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "c"], { cwd: root });
        };
        commit({
            "src/core.ts": "export const a = 1;\n",
            "src/user.ts": 'import { a } from "./core.ts";\nexport const b = a;\n',
            "src/lone.ts": "export const c = 1;\n",
        });
        commit({ "src/core.ts": "export const a = 2;\n", "src/lone.ts": "export const c = 2;\n" });
        commit({ "src/core.ts": "export const a = 3;\n", "src/lone.ts": "export const c = 3;\n" });
        commit({ "src/core.ts": "export const a = 4;\n", "src/lone.ts": "export const c = 4;\n" });
        for (let count = 0; count < 10; count++) commit({ "src/busy.ts": `export const d = ${count};\n` });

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
        const root = repository("past");
        const now = Date.parse("2026-12-10T12:00:00.000Z");
        const commit = (files: Record<string, string>, date: string) => {
            for (const [file, content] of Object.entries(files)) {
                mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
                writeFileSync(path.join(root, file), content);
            }
            execFileSync("git", ["add", "."], { cwd: root });
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "c"], {
                cwd: root,
                env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
            });
        };
        commit({ "src/core.ts": "export const a = 1;\n", "src/user.ts": 'import { a } from "./core.ts";\n' }, "2026-12-06T10:00:00Z");
        commit({ "src/lone.ts": "export const c = 1;\n" }, "2026-12-08T10:00:00Z");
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
        const root = repository("fresh");
        const write = (content: string, message: string, date: string) => {
            writeFileSync(path.join(root, "src.ts"), content);
            execFileSync("git", ["add", "."], { cwd: root });
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message], {
                cwd: root,
                env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
            });
            return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
        };
        mkdirSync(path.join(root, "src"), { recursive: true });
        write("export const old = 1;\nexport const fresh = 1;\n", "old", "2026-11-01T10:00:00Z");
        write("export const old = 1;\nexport const fresh = 2;\n", "fresh", "2026-11-20T10:00:00Z");
        execFileSync("git", ["checkout", "-q", "-b", "fix/a"], { cwd: root });
        const fixFresh = write("export const old = 1;\nexport const fresh = 3;\n", "fix fresh", "2026-11-25T10:00:00Z");
        execFileSync("git", ["checkout", "-q", "master"], { cwd: root });
        execFileSync("git", ["checkout", "-q", "-b", "fix/b"], { cwd: root });
        const fixOld = write("export const old = 2;\nexport const fresh = 2;\n", "fix old", "2026-11-25T10:00:00Z");
        const layout = { profiles: ["library" as const], directories: {} };
        const pull = (commit: string) => ({ ...collectedPull, mergeCommit: commit });

        expect(freshFix(root, layout, pull(fixFresh), "2026-11-10T00:00:00.000Z")).toBe(true);
        expect(freshFix(root, layout, pull(fixOld), "2026-11-10T00:00:00.000Z")).toBe(false);
    });

    it("AC-dashboard-55: follows a line by its content, so a line moved since the garden keeps the day it was written", () => {
        const root = repository("moved");
        const write = (lines: string[], message: string, date: string) => {
            writeFileSync(path.join(root, "src.ts"), `${lines.join("\n")}\n`);
            execFileSync("git", ["add", "."], { cwd: root });
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message], {
                cwd: root,
                env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
            });
            return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
        };
        const moving = "export const theLineThatMovesDownBelow = 1;";
        const rest = ["export const firstOtherLine = 1;", "export const secondOtherLine = 2;", "export const thirdOtherLine = 3;"];
        write([moving, ...rest], "old", "2026-11-01T10:00:00Z");
        write([...rest, moving], "move", "2026-11-20T10:00:00Z");
        execFileSync("git", ["checkout", "-q", "-b", "fix/moved"], { cwd: root });
        const fix = write([...rest, moving.replace("= 1", "= 2")], "fix the moved line", "2026-11-25T10:00:00Z");
        const layout = { profiles: ["library" as const], directories: {} };

        expect(freshFix(root, layout, { ...collectedPull, mergeCommit: fix }, "2026-11-10T00:00:00.000Z")).toBe(false);
    });

    it("AC-dashboard-21: dashboard --json prints the data as one object, writes no file and keeps the history as it was", () => {
        const root = repository("json");
        const history = seedHistory(root);
        const before = readFileSync(history, "utf8");

        const result = suwgate(root, "dashboard", "--json", "--days", "7", "--no-ci");

        expect(result.exitCode).toBe(0);
        const json = JSON.parse(result.out) as { schemaVersion: number; days: number };
        expect([json.schemaVersion, json.days]).toEqual([9, 7]);
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
        expect(readFileSync(history, "utf8")).toBe(before);
        expect(suwgate(root, "dashboard", "--json", "--out", path.join(parent, "x.html")).exitCode).toBe(2);
    });
});
