import { describe, expect, it } from "vitest";

import type { RunRecord } from "./history.ts";
import { formatStats, summarize } from "./stats.ts";

const NOW = new Date("2026-03-31T12:00:00.000Z");

function run(overrides: Partial<RunRecord>): RunRecord {
    return {
        at: "2026-03-30T10:00:00.000Z",
        mode: "quick",
        source: "cli",
        branch: "feature/x",
        verdict: "green",
        seconds: 4,
        overBudget: false,
        steps: [],
        ran: ["hooks", "docs-paths", "required-files"],
        guards: {},
        excepted: {},
        ci: false,
        ...overrides,
    };
}

const history: RunRecord[] = [
    run({
        seconds: 2,
        steps: [
            { id: "lint", verdict: "pass", seconds: 1 },
            { id: "unit-tests", verdict: "pass", seconds: 8 },
        ],
    }),
    run({ seconds: 6, verdict: "red", guards: { "docs-paths": 2 }, steps: [{ id: "unit-tests", verdict: "fail", seconds: 12 }] }),
    run({
        seconds: 25,
        verdict: "red",
        overBudget: true,
        steps: [
            { id: "lint", verdict: "pass", seconds: 3 },
            { id: "e2e", verdict: "skip", seconds: 0 },
        ],
    }),
    run({ mode: "full", seconds: 90, excepted: { "required-files": 1 }, steps: [{ id: "e2e", verdict: "pass", seconds: 60 }] }),
    run({ mode: "ship", seconds: 5 }),
    run({ at: "2025-01-01T00:00:00.000Z", seconds: 999, verdict: "red", guards: { hooks: 4 } }),
];

describe("suwgate stats", () => {
    it("counts runs and the red share per mode inside the period", () => {
        const stats = summarize(history, 30, NOW);

        expect(stats.runs).toBe(5);
        expect(stats.modes).toEqual({ quick: { runs: 3, red: 2 }, full: { runs: 1, red: 0 }, ship: { runs: 1, red: 0 } });
    });

    it("gives the median and slowest quick-gate seconds and the runs over budget", () => {
        expect(summarize(history, 30, NOW).quick).toEqual({ runs: 3, medianSeconds: 6, slowestSeconds: 25, overBudget: 1 });
    });

    it("lists the slowest steps by median seconds, without skipped ones", () => {
        expect(summarize(history, 30, NOW).slowestSteps).toEqual([
            { id: "e2e", medianSeconds: 60 },
            { id: "unit-tests", medianSeconds: 10 },
            { id: "lint", medianSeconds: 2 },
        ]);
    });

    it("lists the guards by findings and the quiet ones that ran without any", () => {
        const stats = summarize(history, 30, NOW);

        expect(stats.guards).toEqual([
            { id: "docs-paths", findings: 2, excepted: 0 },
            { id: "required-files", findings: 0, excepted: 1 },
        ]);
        expect(stats.quiet).toEqual(["hooks"]);
    });

    it("widens to the older run with --days", () => {
        const stats = summarize(history, 3650, NOW);

        expect(stats.runs).toBe(6);
        expect(stats.quiet).toEqual([]);
    });

    it("prints a short report ending with the sentence about quiet guards", () => {
        const text = formatStats(summarize(history, 30, NOW));

        expect(text).toContain("quick     3 runs, 2 red (67%)");
        expect(text).toContain("Quick gate: median 6s, slowest 25s, 1 over budget");
        expect(text).toContain("Guards with no finding in 30 days:\n  hooks");
        expect(text.split("\n").at(-1)).toBe(
            "Candidates for review: a quiet guard may still be worth keeping when it guards something rare.",
        );
    });

    it("says there is no history and what to do", () => {
        const text = formatStats(summarize([], 30, NOW));

        expect(text).toBe(
            "suwgate stats: no gate run recorded in the last 30 days: run suwgate check --quick, or widen the period with --days <n>",
        );
    });
});
