import { describe, expect, it } from "vitest";
import { lineChart } from "./dashboardChart.ts";

const day = (index: number, median: number | null) => ({
    at: new Date(Date.UTC(2026, 11, 10 + index)).toISOString(),
    medianSeconds: median,
    count: median === null ? 2 : 5,
});

describe("the line chart", () => {
    const points = [day(0, 600), day(1, null), day(2, 900), day(3, 700)];

    it("AC-dashboard-39: draws a version that came during the last day, with its label inside the chart and joined with a close one", () => {
        const svg = lineChart("days", [{ label: "pull request", points }], (at) => at.slice(5, 10), [
            { at: "2026-12-12T22:00:00.000Z", label: "0.32.0" },
            { at: "2026-12-13T00:55:00.000Z", label: "0.32.1" },
        ]);

        expect(svg.match(/class="marker"/g)).toHaveLength(2);
        expect(svg).toMatch(/text-anchor="end">0\.32\.0, 0\.32\.1</);
    });

    it("AC-dashboard-39: keeps a long joined label inside the chart when its first version is not at the edge", () => {
        const month = Array.from({ length: 30 }, (_, index) => ({
            at: new Date(Date.UTC(2026, 10, 14 + index)).toISOString(),
            medianSeconds: 600,
            count: 5,
        }));
        const svg = lineChart("days", [{ label: "pull request", points: month }], (at) => at, [
            { at: "2026-12-10T12:00:00.000Z", label: "0.31.0" },
            { at: "2026-12-11T12:00:00.000Z", label: "0.32.0" },
            { at: "2026-12-12T12:00:00.000Z", label: "0.32.1" },
        ]);

        expect(svg).toMatch(/text-anchor="end">0\.31\.0, 0\.32\.0, 0\.32\.1</);
    });

    it("AC-dashboard-39: says a gap has fewer than five samples", () => {
        expect(lineChart("days", [{ label: "pull request", points }], (at) => at)).toContain("days · a gap has fewer than five samples");
    });
});
