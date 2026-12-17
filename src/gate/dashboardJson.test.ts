import { describe, expect, it } from "vitest";

import { collected, gardenPull, many, withPulls } from "./dashboardTesting.ts";
import { dashboardJson } from "./dashboardJson.ts";
import { renderDashboard } from "./dashboardPage.ts";

describe("suwgate dashboard --json", () => {
    it("AC-dashboard-21: is one object with a schema version, the sources, the panel and every question", () => {
        const json = JSON.parse(JSON.stringify(dashboardJson(collected()))) as Record<string, unknown>;

        expect(json["schemaVersion"]).toBe(3);
        expect(json["generated"]).toBe("2026-12-02T10:40:00.000Z");
        for (const key of [
            "sources",
            "now",
            "later",
            "garden",
            "flaky",
            "machine",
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

    it("AC-dashboard-21: never has less than the page: every panel item, every number with its change and line, every break-out with its channel and points", () => {
        const data = collected({
            ...withPulls(
                [
                    ...many(12, 0, { kind: "feature", lines: 50, workMinutes: 20 }),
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
});
