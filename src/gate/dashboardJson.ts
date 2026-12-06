import type { DashboardData } from "./dashboard.ts";

const SCHEMA_VERSION = 2;

export function dashboardJson(data: DashboardData): Record<string, unknown> {
    return {
        schemaVersion: SCHEMA_VERSION,
        repository: data.name,
        days: data.days,
        generated: data.generated.toISOString(),
        sources: { ci: data.ci, pulls: data.pulls },
        attention: data.attention,
        pullTimes: data.pullTimes,
        work: data.work,
        rounds: data.rounds,
        asked: data.asked,
        parallel: data.parallel,
        flaky: data.flaky,
    };
}
