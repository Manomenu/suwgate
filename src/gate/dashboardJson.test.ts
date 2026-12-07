import { describe, expect, it } from "vitest";

import { collected, many, withPulls } from "./dashboardTesting.ts";
import { dashboardJson } from "./dashboardJson.ts";
import { renderDashboard } from "./dashboardPage.ts";

describe("suwgate dashboard --json", () => {
    it("AC-dashboard-21: is one object with a schema version, the sources, the attention panel and every question", () => {
        const json = JSON.parse(JSON.stringify(dashboardJson(collected()))) as Record<string, unknown>;

        expect(Object.keys(json)).toEqual([
            "schemaVersion",
            "repository",
            "days",
            "generated",
            "sources",
            "attention",
            "pullTimes",
            "work",
            "rounds",
            "asked",
            "parallel",
            "flaky",
        ]);
        expect(json["schemaVersion"]).toBe(2);
        expect(json["generated"]).toBe("2026-12-02T10:40:00.000Z");
    });

    it("AC-dashboard-21: gives the same numbers as the page for the same input", () => {
        const data = collected({ ...withPulls(many(5, 0)), garden: null });
        const json = dashboardJson(data) as { pullTimes: { medianSeconds: number }; attention: { text: string }[] };
        const html = renderDashboard(data);

        expect(json.pullTimes.medianSeconds).toBe(3 * 3600);
        expect(html).toContain("A pull request takes 3 h");
        for (const item of json.attention) expect(html).toContain(item.text);
    });
});
