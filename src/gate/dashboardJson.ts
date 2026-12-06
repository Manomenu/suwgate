import type { DashboardData } from "./dashboard.ts";
import { ABOUT } from "./dashboardPage.ts";

const SCHEMA_VERSION = 1;

export function dashboardJson(data: DashboardData): Record<string, unknown> {
    const { quiet, ...stats } = data.stats;
    return {
        schemaVersion: SCHEMA_VERSION,
        repository: data.name,
        days: data.days,
        generated: data.generated.toISOString(),
        attention: data.attention.map((item) => ({ kind: item.kind, text: item.text, detail: item.detail, part: item.kind })),
        ci: data.ci,
        wall: { checkedAt: data.wallCheckedAt.toISOString(), checks: data.wall },
        runs: { ...stats, trends: data.trends, perDay: data.perDay },
        stopped: data.stopped,
        branches: data.branches,
        steps: data.steps,
        guards: data.guards,
        exceptions: data.exceptions,
        hooks: data.hooks,
        quietGuards: quiet,
        criteria: data.criteria,
        plugin: data.plugin,
        garden: data.garden,
        timing: data.timing,
        about: ABOUT,
    };
}
