import { describe, expect, it } from "vitest";

import { branches, runsPerDay, stoppers, trends } from "./breakdown.ts";
import { history, NOW, run } from "./dashboardTesting.ts";

describe("the breakdown of the run history", () => {
    it("AC-dashboard-3: lists each guard and step that stopped the gate with its runs, last date and branches, newest first", () => {
        const found = stoppers(
            [
                ...history,
                run({ at: "2026-11-20T10:00:00.000Z", verdict: "red", branch: "feature/z", guards: { "repository-layout": 1 } }),
                run({ at: "2026-11-25T10:00:00.000Z", verdict: "red", branch: "feature/x", guards: { "repository-layout": 1 } }),
            ],
            30,
            NOW,
        );

        expect(found.map((stopper) => [stopper.kind, stopper.id])).toEqual([
            ["step", "unit-tests"],
            ["guard", "repository-layout"],
        ]);
        expect(found[1]).toEqual({
            kind: "guard",
            id: "repository-layout",
            runs: 3,
            ci: 0,
            last: "2026-12-01T10:00:00.000Z",
            branches: ["feature/x", "feature/z"],
            open: ["feature/x", "feature/z"],
            tests: [],
        });
    });

    it("AC-dashboard-12: keeps a stopper open only on the branches whose newest run of it is still red", () => {
        const found = stoppers(
            [
                run({
                    at: "2026-11-20T10:00:00.000Z",
                    verdict: "red",
                    branch: "feature/z",
                    steps: [{ id: "e2e", verdict: "fail", seconds: 9 }],
                }),
                run({
                    at: "2026-11-21T10:00:00.000Z",
                    verdict: "red",
                    branch: "feature/x",
                    steps: [{ id: "e2e", verdict: "fail", seconds: 9 }],
                }),
                run({ at: "2026-11-22T10:00:00.000Z", branch: "feature/x", steps: [{ id: "lint", verdict: "pass", seconds: 1 }] }),
                run({ at: "2026-11-23T10:00:00.000Z", branch: "feature/x", steps: [{ id: "e2e", verdict: "pass", seconds: 9 }] }),
                run({ at: "2026-11-24T10:00:00.000Z", verdict: "red", branch: "master", guards: { "repository-layout": 1 } }),
                run({ at: "2026-11-25T10:00:00.000Z", branch: "master", ran: ["repository-layout"] }),
            ],
            30,
            NOW,
        );

        expect(found.map((stopper) => [stopper.id, stopper.runs, stopper.branches, stopper.open])).toEqual([
            ["repository-layout", 1, ["master"], []],
            ["e2e", 2, ["feature/x", "feature/z"], ["feature/z"]],
        ]);
    });

    it("counts a red run once per stopper and leaves out green runs and runs before the period", () => {
        const found = stoppers(
            [run({ verdict: "green", guards: { late: 1 } }), run({ at: "2020-01-01T00:00:00.000Z", verdict: "red", guards: { old: 1 } })],
            30,
            NOW,
        );

        expect(found).toEqual([]);
    });

    it("AC-dashboard-4: gives each branch its runs, red runs and the date and cause of its last red run", () => {
        const found = branches(history, 30, NOW);

        expect(found.find((branch) => branch.branch === "feature/y")).toEqual({
            branch: "feature/y",
            runs: 1,
            ci: 0,
            red: 1,
            lastRed: { at: "2026-12-02T09:00:00.000Z", cause: "unit-tests" },
        });
        expect(found.find((branch) => branch.branch === "feature/x")?.lastRed).toEqual({
            at: "2026-12-01T10:00:00.000Z",
            cause: "repository-layout",
        });
        expect(found.find((branch) => branch.branch === "master")).toMatchObject({ runs: 1, red: 0, lastRed: null });
    });

    it("AC-dashboard-14: gives the red share, the quick median and the budget overruns with the previous period and six buckets", () => {
        const found = trends(history, 30, NOW);

        expect(found.redShare).toMatchObject({ now: 67, before: 0 });
        expect(found.quickMedian).toMatchObject({ now: 7, before: 4 });
        expect(found.overBudget).toMatchObject({ now: 1, before: 0 });
        expect(found.redShare.buckets).toHaveLength(6);
        expect(found.redShare.buckets.at(-1)).toBe(67);
    });

    it("AC-dashboard-26: leaves the runs of single steps out of the gate's red share", () => {
        const withSteps = [...history, run({ at: "2026-12-02T09:30:00.000Z", mode: "step", verdict: "red" })];

        expect(trends(withSteps, 30, NOW).redShare.now).toBe(trends(history, 30, NOW).redShare.now);
        expect(stoppers(withSteps, 30, NOW).length).toBe(stoppers(history, 30, NOW).length);
    });

    it("has no value for a period before the first run", () => {
        expect(trends([], 30, NOW).redShare).toEqual({ now: null, before: null, buckets: [0, 0, 0, 0, 0, 0] });
    });

    it("counts the runs of each day, newest first", () => {
        expect(runsPerDay(history, 30, NOW)).toEqual([
            { day: "2026-12-02", runs: 1, red: 1 },
            { day: "2026-12-01", runs: 1, red: 1 },
            { day: "2026-11-30", runs: 1, red: 0 },
        ]);
    });
});
