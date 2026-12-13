import type { Catalog } from "./config.ts";
import { collectDashboard, hookRows, type DashboardInput, type MergedPull } from "./dashboard.ts";
import type { RunRecord, ShipReason } from "./history.ts";
import type { TimingSummary } from "./timing.ts";

export const NOW = new Date("2026-12-02T10:40:00.000Z");

export function run(overrides: Partial<RunRecord>): RunRecord {
    return {
        at: "2026-12-01T10:00:00.000Z",
        mode: "quick",
        source: "cli",
        branch: "feature/x",
        verdict: "green",
        seconds: 5,
        overBudget: false,
        steps: [],
        ran: ["core-guard", "quiet-guard"],
        guards: {},
        excepted: {},
        ci: false,
        ...overrides,
    };
}

export const history: RunRecord[] = [
    run({ at: "2026-10-20T10:00:00.000Z", seconds: 4, branch: "master" }),
    run({ at: "2026-11-30T10:00:00.000Z", seconds: 6, branch: "master" }),
    run({
        at: "2026-12-01T10:00:00.000Z",
        verdict: "red",
        seconds: 7,
        guards: { "repository-layout": 2 },
        excepted: { "core-guard": 3 },
        ran: ["core-guard", "repository-layout", "quiet-guard"],
    }),
    run({
        at: "2026-12-02T09:00:00.000Z",
        verdict: "red",
        seconds: 25,
        overBudget: true,
        branch: "feature/y",
        steps: [
            { id: "lint", verdict: "pass", seconds: 3 },
            { id: "unit-tests", verdict: "fail", seconds: 12 },
        ],
    }),
];

const check = () => [];

export const fakeCatalog: Catalog = {
    guards: [
        { id: "core-guard", description: "d", profiles: "every", check },
        { id: "quiet-guard", description: "d", profiles: "every", check },
        { id: "repository-layout", description: "d", profiles: "every", set: "stack", check },
    ],
    dotnetGuards: [],
    stepsFor: () => [{ id: "lint", title: "lint (eslint)", run: "true" }],
};

export const noTiming: TimingSummary = {
    workMs: 0,
    permission: { times: 0, totalMs: 0, withoutCommand: 0 },
    kinds: [],
    asked: [],
};

function dashboardInput(overrides: Partial<DashboardInput> = {}): DashboardInput {
    return {
        name: "owner/repo",
        days: 30,
        now: NOW,
        runs: history,
        ci: { state: "off", syncedTo: null, reason: "" },
        pulls: { state: "read", reason: "", pulls: [] },
        liveBranches: new Set(),
        wall: [],
        hooks: hookRows(wiredHooks.read, wiredHooks.hooksPath),
        garden: { at: "2026-11-30T10:00:00.000Z", branch: "master", found: { docs: 1 } },
        mainChanges: 3,
        timing: noTiming,
        ...overrides,
    };
}

export function collected(overrides: Partial<DashboardInput> = {}) {
    return collectDashboard(dashboardInput(overrides));
}

const WIRED: Record<string, string> = {
    ".claude/settings.json": "suwgate hook guard-edit, suwgate hook guard-pr, suwgate hook stop",
    ".githooks/pre-commit": "suwgate hook pre-commit",
    ".githooks/pre-push": "suwgate hook pre-push",
};

const wiredHooks: { read: (file: string) => string | null; hooksPath: string } = {
    read: (file: string) => WIRED[file] ?? null,
    hooksPath: ".githooks",
};

const HOUR = 3_600_000;

function iso(ms: number): string {
    return new Date(ms).toISOString();
}

export function shipped(
    day: number,
    branch: string,
    number: number,
    options: { version?: string; reasons?: (ShipReason | undefined)[]; openedHours?: number; mergedDays?: number } = {},
) {
    const start = Date.parse("2026-11-10T09:00:00.000Z") + day * 24 * HOUR;
    const version = options.version ?? "0.1.0";
    const reasons = options.reasons ?? ["first"];
    const runs: RunRecord[] = [
        run({ at: iso(start), seconds: 0, branch, version }),
        ...reasons.map((reason, index) =>
            run({
                at: iso(start + HOUR + index * 60_000),
                seconds: 0,
                mode: "ship",
                branch,
                version,
                steps: [{ id: "lint", verdict: "pass", seconds: 3 }],
                ...(reason === undefined ? {} : { reason }),
            }),
        ),
    ];
    const pull: MergedPull = {
        number,
        branch,
        createdAt: iso(start + (options.openedHours ?? 1.5) * HOUR),
        mergedAt: iso(start + 3 * HOUR + (options.mergedDays ?? 0) * 24 * HOUR),
    };
    return { runs, pull };
}

export function many(count: number, fromDay: number, version?: string) {
    return Array.from({ length: count }, (_, index) =>
        shipped(fromDay + index, `feature/p${fromDay + index}`, fromDay + index, version === undefined ? {} : { version }),
    );
}

export function withPulls(items: readonly ReturnType<typeof shipped>[]) {
    return {
        runs: items.flatMap((item) => item.runs),
        pulls: { state: "read" as const, reason: "", pulls: items.map((item) => item.pull) },
    };
}
