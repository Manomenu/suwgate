import type { DashboardData } from "./dashboard.ts";

const SCHEMA_VERSION = 8;

export function dashboardJson(data: DashboardData): Record<string, unknown> {
    const { name, generated, ci, pulls, findingsSource, ...rest } = data;
    return {
        schemaVersion: SCHEMA_VERSION,
        repository: name,
        generated: generated.toISOString(),
        sources: { ci, pulls, findings: findingsSource },
        ...rest,
    };
}
