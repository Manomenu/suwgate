import { spawnSync } from "node:child_process";
import path from "node:path";

import { commit, repository } from "../testRepository.ts";
import type { Catalog } from "./config.ts";
import { collectDashboard, hookRows, type DashboardInput, type MergedPull } from "./dashboard.ts";
import type { DashboardRequest } from "./dashboardFile.ts";
import { isGardenPull } from "./dashboardGarden.ts";
import type { ChangeKind, RunRecord, ShipReason } from "./history.ts";
import type { TimingEvent } from "./timing.ts";

export const NOW = new Date("2026-12-02T10:40:00.000Z");
const HOUR = 3_600_000;
const MINUTE = 60_000;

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

const WIRED: Record<string, string> = {
    ".claude/settings.json": "suwgate hook guard-edit, suwgate hook guard-pr, suwgate hook stop",
    ".githooks/pre-commit": "suwgate hook pre-commit",
    ".githooks/pre-push": "suwgate hook pre-push",
};

const wiredHooks = hookRows((file: string) => WIRED[file] ?? null, ".githooks");

function dashboardInput(overrides: Partial<DashboardInput> = {}): DashboardInput {
    return {
        name: "owner/repo",
        days: 90,
        now: NOW,
        runs: history,
        ci: { state: "off", syncedTo: null, reason: "" },
        ciWaits: [],
        pulls: { state: "read", reason: "", pulls: [] },
        liveBranches: new Set(),
        wall: [],
        hooks: wiredHooks,
        events: [],
        askRules: [],
        findings: { state: "read", reason: "", since: null, silent: [], findings: [] },
        fresh: () => false,
        code: [],
        past: [],
        commits: [],
        exceptions: { workarounds: [], disabledGuards: [], unbackedNumbers: [], unguardedPromises: [] },
        gateChanges: [],
        open: [],
        branches: [],
        worktrees: [],
        fixedBy: () => null,
        outdated: null,
        ...overrides,
    };
}

export function collected(overrides: Partial<DashboardInput> = {}) {
    return collectDashboard(dashboardInput(overrides));
}

function iso(ms: number): string {
    return new Date(ms).toISOString();
}

export interface Shipped {
    runs: RunRecord[];
    pull: MergedPull;
    events: TimingEvent[];
}

export interface ShipOptions {
    reasons?: (ShipReason | undefined)[];
    kind?: ChangeKind;
    lines?: number;
    workMinutes?: number;
    stops?: { command?: string; tool?: string; ruleOffered?: boolean }[];
    kinds?: { step: string; minutes: number }[];
    red?: string[];
    version?: string;
    cloud?: boolean;
}

export const START = Date.parse("2026-09-10T09:00:00.000Z");
const SHIPPED_VERSION = "0.41.0";

export function shipped(day: number, branch: string, number: number, options: ShipOptions = {}): Shipped {
    const start = START + day * 24 * HOUR;
    const reasons = options.reasons ?? ["first"];
    const cloud = options.cloud === true ? { cloud: true } : {};
    const runs: RunRecord[] = [
        run({ at: iso(start), seconds: 0, branch, version: options.version ?? SHIPPED_VERSION, ...cloud }),
        ...reasons.map((reason, index) =>
            run({
                at: iso(start + HOUR + index * MINUTE),
                seconds: 0,
                mode: "ship",
                branch,
                ...cloud,
                version: options.version ?? SHIPPED_VERSION,
                ...(options.red?.[index] === undefined
                    ? { steps: [{ id: "lint", verdict: "pass" as const, seconds: 3 }] }
                    : { verdict: "red" as const, steps: [{ id: options.red[index], verdict: "fail" as const, seconds: 3 }] }),
                ...(reason === undefined ? {} : { reason }),
                ...(options.kind === undefined ? {} : { kind: options.kind }),
                ...(options.lines === undefined ? {} : { productLines: options.lines }),
            }),
        ),
    ];
    const session = `s-${branch}-${number}`;
    const event = (at: number, name: string, extra: Partial<TimingEvent> = {}): TimingEvent => ({
        at: iso(at),
        event: name,
        session,
        branch,
        ...extra,
    });
    const work = options.workMinutes;
    const events: TimingEvent[] =
        work === undefined
            ? []
            : [
                  event(start + MINUTE, "UserPromptSubmit"),
                  ...(options.kinds ?? []).map((kind, index) =>
                      event(start + MINUTE + (index + 1) * 1000, "PostToolUse", { step: kind.step, durationMs: kind.minutes * MINUTE }),
                  ),
                  ...(options.stops ?? []).map((stop, index) =>
                      event(start + 2 * MINUTE + index * 1000, "PermissionRequest", {
                          tool: stop.tool ?? "Bash",
                          ...(stop.command === undefined ? {} : { command: stop.command }),
                          ruleOffered: stop.ruleOffered === true,
                      }),
                  ),
                  event(start + MINUTE + work * MINUTE, "Stop"),
              ];
    const pull: MergedPull = {
        number,
        branch,
        createdAt: iso(start + 1.5 * HOUR),
        mergedAt: iso(start + 3 * HOUR),
        bugFix: false,
        garden: isGardenPull(branch, ""),
    };
    return { runs, pull, events };
}

export function many(count: number, fromDay: number, options: ShipOptions & { wobble?: number } = {}): Shipped[] {
    const { wobble = 0, ...rest } = options;
    return Array.from({ length: count }, (_, index) =>
        shipped(fromDay + index, `feature/p${fromDay + index}`, fromDay + index, {
            ...rest,
            ...(rest.workMinutes === undefined ? {} : { workMinutes: rest.workMinutes + (index % 2) * wobble }),
        }),
    );
}

export function withPulls(items: readonly Shipped[], others: readonly MergedPull[] = []): Partial<DashboardInput> {
    return {
        runs: items.flatMap((item) => item.runs),
        events: items.flatMap((item) => item.events),
        pulls: { state: "read" as const, reason: "", pulls: [...items.map((item) => item.pull), ...others] },
    };
}

export function gardenPull(day: number, number = 900 + day): MergedPull {
    const at = iso(START + day * 24 * HOUR);
    return { number, branch: `chore/garden-${at.slice(0, 10)}`, createdAt: at, mergedAt: at, bugFix: false, garden: true };
}

export function gardened(input: Partial<DashboardInput>, ...days: number[]): Partial<DashboardInput> {
    const read = input.pulls ?? { state: "read" as const, reason: "", pulls: [] };
    return { ...input, pulls: { ...read, pulls: [...read.pulls, ...days.map((day) => gardenPull(day))] } };
}

export function request(root: string, now: number, merged: readonly MergedPull[]): DashboardRequest {
    return {
        cwd: root,
        days: 90,
        out: undefined,
        now: () => new Date(now),
        catalog: fakeCatalog,
        wall: () => Promise.resolve([]),
        ci: () => Promise.resolve({ state: "off", syncedTo: null, reason: "" }),
        merged: () =>
            Promise.resolve({
                state: "read",
                reason: "",
                pulls: merged.map((pull) => ({
                    ...pull,
                    reviewed: false,
                    saysNoReview: false,
                    findings: [],
                    files: [],
                    gateSection: false,
                    gateReason: null,
                })),
            }),
        exceptions: () => ({ workarounds: [], disabledGuards: [], unbackedNumbers: [], unguardedPromises: [] }),
        gateChanges: () => [],
        online: false,
        fetch: () => undefined,
        open: () => Promise.resolve([]),
    };
}

export const CLI = path.resolve(import.meta.dirname, "../cli.ts");

export function libraryOnMaster(config = "profiles: [library]\n"): string {
    const root = repository();
    commit(root, { "suwgate.yml": config });
    return root;
}

export function suwgate(root: string, ...args: string[]) {
    const result = spawnSync(process.execPath, [CLI, ...args], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, CI: "" },
    });
    return { exitCode: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
}
