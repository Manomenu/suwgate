import type { Catalog, Config } from "./config.ts";
import type { DashboardInput } from "./dashboard.ts";
import { collectDashboard } from "./dashboard.ts";
import type { RunRecord } from "./history.ts";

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

const config: Config = {
    profiles: ["library"],
    directories: {},
    guardSets: [],
    add: [],
    skip: [],
    configure: {},
    environment: {},
    skippedGuards: [{ guard: "skipped-guard", reason: "not needed here" }],
    exceptions: [{ guard: "core-guard", target: "docs/a.md", reason: "the doc names files of another repository" }],
    settings: {},
};

const check = () => [];

export const fakeCatalog: Catalog = {
    guards: [
        { id: "core-guard", description: "d", profiles: "every", check },
        { id: "quiet-guard", description: "d", profiles: "every", check },
        { id: "repository-layout", description: "d", profiles: "every", set: "stack", check },
        { id: "skipped-guard", description: "d", profiles: "every", check },
        { id: "dotnet-only", description: "d", profiles: ["dotnet"], check },
    ],
    dotnetGuards: [],
    stepsFor: () => [{ id: "lint", title: "lint (eslint)", run: "true" }],
};

function dashboardInput(overrides: Partial<DashboardInput> = {}): DashboardInput {
    return {
        name: "owner/repo",
        days: 30,
        now: NOW,
        runs: history,
        ci: { state: "off", syncedTo: null, reason: "" },
        config,
        catalog: fakeCatalog,
        wall: [
            { name: "pull request required before merging", state: "holds", detail: "" },
            { name: "force pushes blocked", state: "broken", detail: 'force pushes are not blocked: enable "Block force pushes"' },
        ],
        wallCheckedAt: NOW,
        live: false,
        files: [],
        read: () => null,
        hooksPath: "",
        criterionIds: () => [],
        plugin: null,
        garden: null,
        timing: { work: [], workMs: 0, waiting: { permission: { times: 0, totalMs: 0 }, turn: { times: 0, totalMs: 0 } }, background: {} },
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

export const wiredHooks = { read: (file: string) => WIRED[file] ?? null, hooksPath: ".githooks" };
