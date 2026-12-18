import { describe, expect, it } from "vitest";

import { bigChart, changeText, spark, valueText } from "./dashboardChart.ts";
import { figure, trendOf, type Unit } from "./trend.ts";

const DAY = 24 * 3_600_000;
const points = (values: readonly number[]) =>
    values.map((value, index) => ({ at: new Date(Date.UTC(2026, 10, 1) + index * DAY).toISOString(), value }));

describe("the numbers and lines of the dashboard", () => {
    it("shows times and sizes as a share, shares in points and counts as a difference", () => {
        const change = (unit: Unit, value: number, before: number) => changeText(figure(unit, value, before, 5, trendOf([], null, 0, 0)));

        expect([
            change("min", 52, 38),
            change("%", 25, 19),
            change("rounds", 1.5, 1.1),
            change("findings", 2, 3),
            change("min", 20, 20),
        ]).toEqual(["▲ 37%", "▲ 6 pp", "+0.4", "−1", null]);
        expect([valueText(52, "min"), valueText(3.94, "%"), valueText(46, "files"), valueText(0.286, "stops")]).toEqual([
            "52 min",
            "3.9%",
            "46 files",
            "0.29",
        ]);
    });

    it("draws a dashed line with the count when there is no channel, and the band, the carried trend and a coloured dot when there is", () => {
        const values = [...Array.from({ length: 12 }, (_, index) => 20 + (index % 2)), ...Array.from({ length: 5 }, () => 60)];
        const all = points(values);
        const gardenAt = all[12]?.at ?? "";
        const broke = figure("min", 60, 20, 17, trendOf(all, gardenAt, 12, 5));
        const few = figure("min", 20, null, 6, trendOf(points([20, 21, 22]), null, 6, 0));

        expect(spark(few, null, [])).toContain(">6 PRs</text>");
        expect(spark(broke, gardenAt, [gardenAt])).toMatch(
            /<polygon class="band"[\s\S]*<line class="tick"[\s\S]*<line class="carried"[\s\S]*<circle class="dot worse"/,
        );
        expect(bigChart(broke, "Agent work", gardenAt, [{ at: gardenAt, label: "garden" }])).toMatch(
            /<polygon class="band"[\s\S]*<line class="grid"[\s\S]*>garden<\/text>[\s\S]*<circle class="broke"/,
        );
    });
});
