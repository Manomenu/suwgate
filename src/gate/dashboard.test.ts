import { describe, expect, it } from "vitest";

import { hookRows, type MergedPull } from "./dashboard.ts";
import { collected, history, many, noTiming, run, shipped, withPulls } from "./dashboardTesting.ts";
import type { RunRecord } from "./history.ts";

describe("the attention panel", () => {
    it("AC-dashboard-12: lists nothing when nothing needs the owner", () => {
        expect(collected().attention).toEqual([]);
    });

    it("AC-dashboard-7: raises each wall check that does not hold with its fix, never one that holds, and says once that the wall was not checked", () => {
        const wall = collected({
            wall: [
                { name: "pull request required before merging", state: "holds", detail: "" },
                { name: "force pushes blocked", state: "broken", detail: 'enable "Block force pushes"' },
                { name: "status checks required", state: "unchecked", detail: "gh cannot answer: no network" },
                { name: "linear history", state: "unchecked", detail: "gh cannot answer: no network" },
            ],
        }).attention;

        expect(wall).toEqual([
            { kind: "wall", text: "force pushes blocked is not in place", fix: 'enable "Block force pushes"' },
            { kind: "wall", text: "the wall was not checked", fix: "gh cannot answer: no network" },
        ]);
    });

    it("AC-dashboard-32: raises every hook that is not wired, with the place it belongs in", () => {
        const items = collected({ hooks: hookRows(() => null, "") }).attention;

        expect(items.map((item) => [item.text, item.fix])).toEqual([
            ["the guard-edit hook is not wired", "wire it in .claude/settings.json"],
            ["the guard-pr hook is not wired", "wire it in .claude/settings.json"],
            ["the stop hook is not wired", "wire it in .claude/settings.json"],
            ["the pre-commit hook is not wired", "wire it in core.hooksPath"],
            ["the pre-push hook is not wired", "wire it in core.hooksPath"],
        ]);
    });

    it("AC-dashboard-33: raises a live branch whose newest run is red and no agent worked on since, with its cause", () => {
        const runs = [
            ...history,
            run({
                at: "2026-11-30T08:00:00.000Z",
                branch: "feature/stuck",
                verdict: "red",
                steps: [{ id: "unit-tests", verdict: "fail", seconds: 9 }],
            }),
            run({ at: "2026-12-02T09:00:00.000Z", branch: "feature/fresh", verdict: "red" }),
            run({ at: "2026-11-29T08:00:00.000Z", branch: "feature/fixed", verdict: "red" }),
            run({ at: "2026-11-30T08:00:00.000Z", branch: "feature/fixed" }),
        ];

        const workedAt = {
            "feature/fresh": Date.parse("2026-12-02T09:30:00.000Z"),
            "feature/stuck": Date.parse("2026-11-30T07:00:00.000Z"),
        };
        const items = collected({
            runs,
            liveBranches: new Set(["feature/stuck", "feature/fresh", "feature/fixed"]),
            timing: { ...noTiming, workedAt },
        }).attention;

        expect(items).toEqual([
            {
                kind: "stuck",
                text: "feature/stuck is red and no agent has worked on it since",
                fix: "its last run failed on unit-tests: fix it or delete the branch",
            },
        ]);
    });

    it("AC-dashboard-36: raises nothing for a red branch that was deleted or merged", () => {
        const red = run({ at: "2026-11-30T08:00:00.000Z", branch: "feature/gone", verdict: "red" });
        const merged = { number: 9, branch: "feature/gone", createdAt: "2026-11-30T09:00:00.000Z", mergedAt: "2026-11-30T10:00:00.000Z" };

        expect(collected({ runs: [red], liveBranches: new Set() }).attention).toEqual([]);
        expect(
            collected({ runs: [red], liveBranches: new Set(["feature/gone"]), pulls: { state: "read", reason: "", pulls: [merged] } })
                .attention,
        ).toEqual([]);
    });

    it("AC-dashboard-34: raises a stopper of ship or the full gate on 3 branches in 7 days, merged ones too, and not one on 2", () => {
        const red = (branch: string, mode: RunRecord["mode"], guard: string) =>
            run({ at: "2026-11-30T08:00:00.000Z", branch, mode, verdict: "red", guards: { [guard]: 1 } });
        const runs = [
            red("feature/a", "ship", "no-comments"),
            red("feature/b", "full", "no-comments"),
            red("feature/merged", "ship", "no-comments"),
            red("feature/a", "ship", "unit-tests"),
            red("feature/b", "ship", "unit-tests"),
            red("feature/c", "full", "unit-tests"),
            red("feature/a", "ship", "changeset"),
            red("feature/b", "ship", "changeset"),
            red("feature/c", "quick", "changeset"),
            run({ at: "2026-11-20T08:00:00.000Z", branch: "feature/old", mode: "ship", verdict: "red", guards: { changeset: 1 } }),
        ];

        expect(collected({ runs }).attention).toEqual([
            {
                kind: "notorious",
                text: "2 guards or steps stopped ship or the full gate again and again in 7 days: no-comments on 3 branches, unit-tests on 3 branches",
                fix: "the same mistake keeps coming back: make it impossible earlier, with a hook, a template or a step that fixes it",
            },
        ]);
    });

    it("AC-dashboard-35: says when the quick gate went over its budget 3 times in 7 days, with its slowest step", () => {
        const over = (at: string) =>
            run({
                at,
                overBudget: true,
                steps: [
                    { id: "lint", verdict: "pass", seconds: 30 },
                    { id: "typecheck", verdict: "pass", seconds: 10 },
                ],
            });
        const twice = [over("2026-12-01T08:00:00.000Z"), over("2026-12-01T09:00:00.000Z")];

        expect(collected({ runs: twice }).attention).toEqual([]);
        expect(collected({ runs: [...twice, over("2026-12-01T10:00:00.000Z")] }).attention).toEqual([
            {
                kind: "slow",
                text: "the quick gate went over its budget 3 times in 7 days",
                fix: "its slowest step is lint: move it to the full gate or speed it up",
            },
        ]);
    });

    it("AC-dashboard-9: says the cleaning is due once 50 pull requests merged into master since the last one, or since the start, and gives no date", () => {
        const lastCleaning = { at: "2026-10-01T10:00:00.000Z", branch: "master", found: {} };

        expect(collected({ garden: null, mainChanges: 50 }).attention).toEqual([
            {
                kind: "cleaning",
                text: "50 pull requests merged into master and the cleaning has never run here",
                fix: "run /suwgate:garden",
            },
        ]);
        expect(collected({ garden: lastCleaning, mainChanges: 72 }).attention).toEqual([
            { kind: "cleaning", text: "72 pull requests merged into master since the last cleaning", fix: "run /suwgate:garden" },
        ]);
        expect(collected({ garden: lastCleaning, mainChanges: 49 }).attention).toEqual([]);
        expect(collected({ garden: null, mainChanges: 3 }).attention).toEqual([]);
    });
});

describe("the time of a pull request", () => {
    it("AC-dashboard-37: counts from the first run on its branch to the merge, split into building, shipping and review, with the median", () => {
        const times = collected(withPulls(many(5, 0))).pullTimes;

        expect(times.pulls).toHaveLength(5);
        expect(times.medianSeconds).toBe(3 * 3600);
        expect(times.stages).toEqual({ build: 3600, ship: 1800, review: 5400 });
    });

    it("AC-dashboard-37: counts a branch merged twice from the run after its first merge, and leaves out a pull request with no run here", () => {
        const first = shipped(0, "feature/again", 1);
        const second = shipped(5, "feature/again", 2);
        const foreign: MergedPull = {
            number: 3,
            branch: "feature/elsewhere",
            createdAt: "2026-11-20T09:00:00.000Z",
            mergedAt: "2026-11-20T10:00:00.000Z",
        };
        const data = collected({
            runs: [...first.runs, ...second.runs],
            pulls: { state: "read", reason: "", pulls: [first.pull, second.pull, foreign] },
        });

        expect(data.pullTimes.pulls.map((pull) => [pull.number, pull.totalSeconds])).toEqual([
            [1, 3 * 3600],
            [2, 3 * 3600],
        ]);
        expect(data.pullTimes.withoutRuns).toBe(1);
    });

    it("AC-dashboard-37: gives no median below five pull requests", () => {
        expect(collected(withPulls(many(4, 0))).pullTimes.medianSeconds).toBeNull();
    });

    it("AC-dashboard-38: has a point per hour of today and per day of the period, each with its count, and none below five", () => {
        const sameDay = Array.from({ length: 5 }, (_, index) => shipped(10, `feature/d${index}`, index));
        const times = collected(withPulls([...sameDay, shipped(12, "feature/lone", 9)])).pullTimes;

        expect(times.today).toHaveLength(24);
        expect(times.byDay).toHaveLength(30);
        expect(
            times.byDay.filter((point) => point.count > 0).map((point) => [point.at.slice(0, 10), point.count, point.medianSeconds]),
        ).toEqual([
            ["2026-11-20", 5, 3 * 3600],
            ["2026-11-22", 1, null],
        ]);
    });

    it("AC-dashboard-39: marks every change of the suwgate version and gives the median before and after the last one, or none below five", () => {
        const before = many(5, 0, "0.1.0");
        const times = collected(withPulls([...before, ...many(5, 6, "0.2.0")])).pullTimes;

        expect(times.changes).toEqual([{ at: "2026-11-16T09:00:00.000Z", version: "0.2.0" }]);
        expect(times.beforeAfter).toMatchObject({
            version: "0.2.0",
            before: { count: 5, medianSeconds: 1.5 * 3600 },
            after: { count: 5, medianSeconds: 1.5 * 3600 },
        });
        expect(collected(withPulls([...before, ...many(2, 6, "0.2.0")])).pullTimes.beforeAfter?.after).toMatchObject({
            count: 2,
            medianSeconds: null,
        });
    });
    it("AC-dashboard-39: places a pull request before or after a version by when it was opened, not when it was merged", () => {
        const openedBefore = shipped(5, "feature/late", 50, { version: "0.1.0", mergedDays: 2 });
        const times = collected(withPulls([...many(5, 0, "0.1.0"), openedBefore, ...many(5, 6, "0.2.0")])).pullTimes;

        expect(times.beforeAfter).toMatchObject({ before: { count: 6 }, after: { count: 5 } });
    });

    it("AC-dashboard-39: marks a version once, when it first runs, while worktrees on two versions take turns", () => {
        const turns = [0, 1, 2, 3, 4].map((day) => shipped(day, `feature/t${day}`, day, { version: day % 2 === 0 ? "0.1.0" : "0.2.0" }));

        expect(collected(withPulls(turns)).pullTimes.changes).toEqual([{ at: "2026-11-11T09:00:00.000Z", version: "0.2.0" }]);
    });
});

describe("the rounds of ship", () => {
    it("AC-dashboard-41: gives the median of rounds per merged pull request and the rounds of each reason, an unrecorded one as not recorded", () => {
        const items = Array.from({ length: 5 }, (_, index) =>
            shipped(index, `feature/r${index}`, index, { reasons: index === 0 ? ["first", "review", undefined] : ["first", "ci"] }),
        );

        const rounds = collected(withPulls(items)).rounds;

        expect(rounds.medianPerPull).toBe(2);
        expect(rounds.reasons).toEqual([
            { reason: "first", rounds: 5 },
            { reason: "ci", rounds: 4 },
            { reason: "not recorded", rounds: 1 },
            { reason: "review", rounds: 1 },
        ]);
    });

    it("AC-dashboard-41: counts rounds from the first ship that recorded a reason and says how many earlier ones it left out", () => {
        const items = [
            shipped(0, "feature/old", 0, { reasons: [undefined, undefined] }),
            ...Array.from({ length: 2 }, (_, index) =>
                shipped(index + 1, `feature/r${index}`, index + 1, { reasons: ["first", undefined] }),
            ),
        ];

        const rounds = collected(withPulls(items)).rounds;

        expect(rounds).toMatchObject({ since: "2026-11-11T10:00:00.000Z", leftOut: 2 });
        expect(rounds.reasons).toEqual([
            { reason: "first", rounds: 2 },
            { reason: "not recorded", rounds: 2 },
        ]);
    });
});

describe("runs at once", () => {
    it("AC-dashboard-43: follows the slowest step by day with one line per number of runs at once, and no point below five runs", () => {
        const e2e = (at: string, seconds: number) =>
            run({
                at,
                seconds: 120,
                mode: "ship",
                steps: [
                    { id: "e2e", verdict: "pass", seconds },
                    { id: "lint", verdict: "pass", seconds: 3 },
                ],
            });
        const alone = Array.from({ length: 5 }, (_, index) => e2e(`2026-12-01T0${index}:00:00.000Z`, 40));
        const paired = Array.from({ length: 5 }, (_, index) => [
            e2e(`2026-12-01T1${index}:00:00.000Z`, 60),
            e2e(`2026-12-01T1${index}:00:30.000Z`, 70),
        ]).flat();

        const found = collected({ runs: [...alone, ...paired] }).parallel;

        expect(found.step).toBe("e2e");
        expect(found.lines.map((line) => [line.level, line.overall.count, line.overall.medianSeconds])).toEqual([
            ["1", 5, 40],
            ["2", 10, 65],
            ["3", 0, null],
            ["4 or more", 0, null],
        ]);
        expect(found.lines[0]?.points.find((point) => point.count > 0)).toMatchObject({
            at: "2026-12-01T00:00:00.000Z",
            count: 5,
            medianSeconds: 40,
        });
    });
});

describe("flaky tests", () => {
    const full = (verdict: "pass" | "fail", commit = "abc") =>
        run({
            mode: "full",
            ci: true,
            commit,
            verdict: verdict === "pass" ? "green" : "red",
            steps: [
                { id: "unit-tests", verdict, seconds: 9, ...(verdict === "fail" ? { failed: ["adds two numbers", "splits a line"] } : {}) },
            ],
        });

    it("AC-dashboard-44: lists each test that failed and passed in full runs of the same commit, and raises them as one item of the panel", () => {
        const data = collected({ runs: [full("fail"), full("pass")] });

        expect(data.flaky).toEqual({
            tests: [
                { test: "adds two numbers", step: "unit-tests", commits: 1 },
                { test: "splits a line", step: "unit-tests", commits: 1 },
            ],
            pairs: 1,
        });
        expect(data.attention).toEqual([
            {
                kind: "flaky",
                text: "2 tests of unit-tests failed and passed on the same commit",
                fix: "make them deterministic: each is named under Flaky tests",
            },
        ]);
    });

    it("AC-dashboard-44: counts the pairs it looked at when no test is flaky", () => {
        expect(collected({ runs: [full("fail"), full("fail"), full("pass", "def"), full("pass", "def")] }).flaky).toEqual({
            tests: [],
            pairs: 2,
        });
        expect(collected({ runs: [full("fail", "one"), full("pass", "two")] }).flaky).toEqual({ tests: [], pairs: 0 });
    });
});

describe("no data", () => {
    it("AC-dashboard-10: collects with no recorded runs and no pull requests", () => {
        const data = collected({ runs: [], pulls: { state: "read", reason: "", pulls: [] } });

        expect([data.pullTimes.pulls, data.rounds.reasons, data.parallel.step, data.flaky]).toEqual([
            [],
            [],
            null,
            { tests: [], pairs: 0 },
        ]);
    });
});
