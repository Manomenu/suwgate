import { describe, expect, it } from "vitest";

import { collected, gardenPull, many, run, withPulls } from "./dashboardTesting.ts";
import { dashboardJson } from "./dashboardJson.ts";
import { renderDashboard } from "./dashboardPage.ts";

describe("suwgate dashboard --json", () => {
    it("AC-dashboard-21: is one object with a schema version, the sources, the panel and every question", () => {
        const json = JSON.parse(JSON.stringify(dashboardJson(collected()))) as Record<string, unknown>;

        expect(json["schemaVersion"]).toBe(8);
        expect(json["generated"]).toBe("2026-12-02T10:40:00.000Z");
        for (const key of [
            "sources",
            "now",
            "later",
            "garden",
            "flaky",
            "machine",
            "broken",
            "cost",
            "work",
            "rounds",
            "asked",
            "parallel",
            "structure",
            "findings",
            "exceptions",
            "breakouts",
        ])
            expect(json).toHaveProperty(key);
    });

    it("AC-dashboard-44, AC-dashboard-67: has each flaky test with its latest error and each broken run", () => {
        const failing = (minute: number, failed: string[], errors: Record<string, string>) =>
            run({
                at: `2026-12-01T10:0${String(minute)}:00.000Z`,
                mode: "full",
                clean: true,
                commit: "c1",
                verdict: "red",
                steps: [{ id: "unit-tests", verdict: "fail", seconds: 9, failed, errors }],
            });
        const passing = run({
            at: "2026-12-01T10:09:00.000Z",
            mode: "full",
            clean: true,
            commit: "c1",
            steps: [
                { id: "guards", verdict: "pass", seconds: 1 },
                { id: "unit-tests", verdict: "pass", seconds: 9 },
            ],
        });
        const runs = [
            failing(1, ["reads"], { reads: "first" }),
            failing(2, ["reads"], { reads: "latest" }),
            failing(3, ["a", "b", "c", "d", "e"], {}),
            passing,
        ];

        const json = JSON.parse(JSON.stringify(dashboardJson(collected({ runs })))) as {
            flaky: { test: string; error: string | null }[];
            broken: { step: string; tests: number; error: string | null }[];
        };

        expect(json.flaky.map((test) => [test.test, test.error])).toEqual([["reads", "latest"]]);
        expect(json.broken.map((one) => [one.step, one.tests, one.error])).toEqual([["unit-tests", 5, null]]);
    });

    it("AC-dashboard-21: never has less than the page: every panel item, every number with its change and line, every break-out with its channel and points", () => {
        const data = collected({
            ...withPulls(
                [
                    ...many(12, 0, { kind: "feature", lines: 50, workMinutes: 20, wobble: 2 }),
                    ...many(5, 40, { kind: "feature", lines: 50, workMinutes: 60 }),
                ],
                [gardenPull(30)],
            ),
            wall: [{ name: "force pushes blocked", state: "broken", detail: "enable it" }],
        });
        const json = JSON.parse(JSON.stringify(dashboardJson(data))) as {
            now: { text: string; fix: string }[];
            cost: { rows: { pulls: number; work: { value: number; change: number; trend: { points: unknown[] } } }[] };
            breakouts: { question: number; row: string; column: string; figure: { trend: { channel: unknown; points: unknown[] } } }[];
        };
        const html = renderDashboard(data);

        for (const item of json.now) expect(html).toContain(item.fix);
        expect(json.cost.rows[0]?.pulls).toBe(17);
        expect(json.cost.rows[0]?.work.trend.points.length).toBeGreaterThan(0);
        expect(json.breakouts.map((one) => [one.question, one.row, one.column])).toContainEqual([1, "feature · small", "agent work"]);
        expect(json.breakouts[0]?.figure.trend.channel).not.toBeNull();
    });

    it("AC-dashboard-61: lists every item waiting for garden and every pull request of the sum with what it adds", () => {
        const data = collected({
            ...withPulls(many(6, 0, { kind: "feature", lines: 50, workMinutes: 20 })),
            gateChanges: [
                { pull: 139, mergedAt: "2026-11-20T00:00:00Z", files: ["suwgate.yml", "ci.yml"], reason: "the cloud has no browser" },
            ],
        });
        const json = JSON.parse(JSON.stringify(dashboardJson(data))) as {
            garden: { countedPulls: { number: number; adds: number }[]; queue: { gateChanges: { pull: number; files: string[] }[] } };
        };

        expect(json.garden.queue.gateChanges.map((one) => [one.pull, one.files])).toEqual([[139, ["suwgate.yml", "ci.yml"]]]);
        expect(json.garden.countedPulls.map((one) => [one.number, one.adds])).toEqual(
            data.garden.countedPulls.map((one) => [one.number, 0]),
        );
        expect(json.garden.countedPulls).toHaveLength(6);
    });
});
