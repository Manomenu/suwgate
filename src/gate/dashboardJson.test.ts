import { describe, expect, it } from "vitest";

import { summarize } from "./stats.ts";
import { collected, history, NOW } from "./dashboardTesting.ts";
import { dashboardJson } from "./dashboardJson.ts";
import { ABOUT, renderDashboard } from "./dashboardPage.ts";

interface Trend {
    now: number | null;
    before: number | null;
    buckets: number[];
}

interface Json {
    schemaVersion: number;
    repository: string;
    generated: string;
    attention: { kind: string; text: string; detail: string; part: string }[];
    wall: { checkedAt: string };
    runs: { runs: number; trends: { redShare: Trend }; quick: { slowestSeconds: number } };
    stopped: { id: string }[];
    branches: unknown[];
    guards: unknown;
    hooks: unknown;
    quietGuards: string[];
    criteria: unknown;
    plugin: unknown;
    garden: unknown;
    about: Record<string, string>;
}

function parsed(overrides = {}) {
    return JSON.parse(JSON.stringify(dashboardJson(collected(overrides)))) as Json;
}

describe("suwgate dashboard --json", () => {
    it("AC-dashboard-21: dashboard --json is one object with a schema version and every part of the page", () => {
        const json = parsed();

        expect(Object.keys(json)).toEqual([
            "schemaVersion",
            "repository",
            "days",
            "generated",
            "attention",
            "ci",
            "wall",
            "runs",
            "stopped",
            "branches",
            "steps",
            "guards",
            "exceptions",
            "hooks",
            "quietGuards",
            "criteria",
            "plugin",
            "garden",
            "timing",
            "about",
        ]);
        expect(json.schemaVersion).toBe(1);
        expect(json.repository).toBe("owner/repo");
        expect(json.generated).toBe(NOW.toISOString());
        expect(json.wall.checkedAt).toBe(NOW.toISOString());
        expect(json.attention[0]).toEqual({ kind: "wall", text: "force pushes blocked", detail: "is not in place", part: "wall" });
    });

    it("dashboard --json: carries the numbers of suwgate stats, the previous period and the trends", () => {
        const { quiet, ...stats } = summarize(history, 30, NOW);
        const json = parsed();

        expect(json.runs).toMatchObject(stats);
        expect(json.quietGuards).toEqual(quiet);
        expect(json.runs.trends.redShare).toMatchObject({ now: 67, before: 0 });
        expect(json.runs.trends.redShare.buckets).toHaveLength(6);
    });

    it("AC-dashboard-21: dashboard --json gives the same numbers as the page for the same input", () => {
        const data = collected();
        const json = JSON.parse(JSON.stringify(dashboardJson(data))) as Json;
        const page = renderDashboard(data).replace(/<[^>]+>/g, " ");

        expect(page).toContain(`${json.runs.runs} runs`);
        expect(page).toContain(`${json.runs.trends.redShare.now}%`);
        expect(page).toContain(`${json.runs.quick.slowestSeconds} s`);
        expect(json.stopped.map((own) => own.id)).toEqual(data.stopped.map((own) => own.id));
        expect(json.guards).toEqual(data.guards);
        expect(json.hooks).toEqual(data.hooks);
        expect(json.branches).toHaveLength(3);
    });

    it("dashboard --json: explains every part with the sentence the page shows", () => {
        const json = parsed();

        expect(json.about).toEqual(ABOUT);
        expect(Object.keys(json.about)).toEqual([
            "wall",
            "runs",
            "broken",
            "branches",
            "have",
            "criteria",
            "suwagent",
            "cleaning",
            "timing",
        ]);
    });

    it("dashboard --json: has no criteria, plugin and garden as null when there are none", () => {
        const json = parsed();

        expect([json.criteria, json.plugin, json.garden]).toEqual([null, null, null]);
    });
});
