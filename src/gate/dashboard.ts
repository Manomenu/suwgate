import path from "node:path";

import {
    branches,
    runsInPeriod,
    runsPerDay,
    stoppers,
    trends,
    type BranchSummary,
    type DayCount,
    type Stopper,
    type Trends,
} from "./breakdown.ts";
import { takesGuard, type Catalog, type Config } from "./config.ts";
import type { CiView } from "./ciHistory.ts";
import type { RunRecord } from "./history.ts";
import { listSteps, type ListedStep } from "./plan.ts";
import { summarize, type Stats } from "./stats.ts";

const DEFAULT_SPECS_FOLDER = "docs/visual/spec";

export interface WallCheck {
    name: string;
    state: "holds" | "broken" | "unchecked";
    detail: string;
}

export interface PluginView {
    version: string;
    skills: { name: string; summary: string; onlyWhenAsked: boolean }[];
    hookDescription: string;
    hooks: { event: string; matcher: string; script: string }[];
    agents: { name: string; description: string; tools: string }[];
}

export interface GardenView {
    at: string;
    branch: string;
    found: Record<string, number>;
}

export interface TimingView {
    work: { path: string[]; times: number; totalMs: number; medianMs: number }[];
    workMs: number;
    waiting: { permission: { times: number; totalMs: number }; turn: { times: number; totalMs: number } };
    background: Record<string, number>;
}

export interface DashboardInput {
    name: string;
    days: number;
    now: Date;
    runs: readonly RunRecord[];
    ci: CiView;
    config: Config;
    catalog: Catalog;
    wall: readonly WallCheck[];
    wallCheckedAt: Date;
    live: boolean;
    files: readonly string[];
    read: (file: string) => string | null;
    hooksPath: string;
    criterionIds: (spec: string) => string[];
    plugin: PluginView | null;
    garden: GardenView | null;
    timing: TimingView;
}

interface AttentionItem {
    kind: "wall" | "broken" | "have";
    text: string;
    detail: string;
}

interface GuardRow {
    id: string;
    set: string;
    state: "active" | "set not taken" | "skipped";
    skipReason: string;
}

interface ExceptionRow {
    guard: string;
    target: string;
    reason: string;
    covered: number | null;
    sharedBy: number;
}

interface HookRow {
    id: string;
    where: string;
    wired: boolean;
}

interface CriterionRow {
    id: string;
    spec: string;
    tests: { file: string; kind: string }[];
}

export interface DashboardData {
    name: string;
    days: number;
    generated: Date;
    attention: AttentionItem[];
    wall: readonly WallCheck[];
    wallCheckedAt: Date;
    live: boolean;
    ci: CiView & { runs: number };
    stats: Stats;
    trends: Trends;
    perDay: DayCount[];
    stopped: Stopper[];
    branches: BranchSummary[];
    steps: ListedStep[];
    guards: GuardRow[];
    exceptions: ExceptionRow[];
    hooks: HookRow[];
    criteria: CriterionRow[] | null;
    plugin: PluginView | null;
    garden: GardenView | null;
    timing: TimingView;
}

const HOOKS = [
    { id: "guard-edit", where: ".claude/settings.json" },
    { id: "guard-pr", where: ".claude/settings.json" },
    { id: "stop", where: ".claude/settings.json" },
    { id: "pre-commit", where: "core.hooksPath" },
    { id: "pre-push", where: "core.hooksPath" },
];

const TEST_FILE = /\.(?:test|spec|e2e)\.[cm]?[jt]sx?$|Tests?\.cs$|(?:^|\/)test_[^/]*\.py$|_test\.py$/;

function testKind(file: string): string {
    if (file.includes(".e2e.")) return "e2e";
    if (/\.(?:test|spec)\.[cm]?tsx?$/.test(file)) return "unit";
    if (file.endsWith(".cs")) return ".NET";
    if (file.endsWith(".py")) return "Python";
    return "other";
}

function namesCriterion(text: string, id: string): boolean {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return (
        ['"', "'", "`"].some((quote) => text.includes(`${quote}${id}:`)) ||
        new RegExp(`Trait\\(\\s*"criterion"\\s*,\\s*"${escaped}"\\s*\\)`).test(text)
    );
}

interface OwnKind {
    kind: string;
    paths: string[];
}

function criteriaSettings(read: DashboardInput["read"]): { specs: string; kinds: OwnKind[] } {
    try {
        const parsed = JSON.parse(read("criteria.json") ?? "{}") as { specs?: unknown; kinds?: unknown };
        const kinds = Array.isArray(parsed.kinds) ? (parsed.kinds as { kind?: unknown; paths?: unknown }[]) : [];
        return {
            specs: typeof parsed.specs === "string" ? parsed.specs : DEFAULT_SPECS_FOLDER,
            kinds: kinds.flatMap((kind) =>
                typeof kind.kind === "string" && Array.isArray(kind.paths)
                    ? [{ kind: kind.kind, paths: kind.paths.filter((entry): entry is string => typeof entry === "string") }]
                    : [],
            ),
        };
    } catch {
        return { specs: DEFAULT_SPECS_FOLDER, kinds: [] };
    }
}

function namesAsWord(text: string, id: string): boolean {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![A-Za-z0-9-])${escaped}(?![A-Za-z0-9-])`).test(text);
}

function criteriaOf(input: DashboardInput): CriterionRow[] | null {
    const settings = criteriaSettings(input.read);
    const folder = settings.specs;
    const specs = input.files.filter(
        (file) => file.startsWith(`${folder}/`) && file.endsWith(".html") && !file.slice(folder.length + 1).includes("/"),
    );
    if (specs.length === 0) return null;
    const tests = input.files
        .filter((file) => TEST_FILE.test(file))
        .flatMap((file) => {
            const text = input.read(file);
            return text === null ? [] : [{ file, text }];
        });
    const own = settings.kinds.flatMap((kind) =>
        input.files
            .filter((file) => !TEST_FILE.test(file) && kind.paths.some((pattern) => path.matchesGlob(file, pattern)))
            .flatMap((file) => {
                const text = input.read(file);
                return text === null ? [] : [{ file, text, kind: kind.kind }];
            }),
    );
    return specs.flatMap((spec) =>
        input.criterionIds(input.read(spec) ?? "").map((id) => ({
            id,
            spec,
            tests: [
                ...tests.filter((test) => namesCriterion(test.text, id)).map((test) => ({ file: test.file, kind: testKind(test.file) })),
                ...own.filter((test) => namesAsWord(test.text, id)).map((test) => ({ file: test.file, kind: test.kind })),
            ],
        })),
    );
}

function guardRows(input: DashboardInput): GuardRow[] {
    return input.catalog.guards
        .filter((guard) => guard.profiles === "every" || guard.profiles.some((profile) => input.config.profiles.includes(profile)))
        .map((guard) => {
            const skipped = input.config.skippedGuards.find((entry) => entry.guard === guard.id);
            const state = skipped !== undefined ? "skipped" : takesGuard(input.config, guard) ? "active" : "set not taken";
            return { id: guard.id, set: guard.set ?? "core", state, skipReason: skipped?.reason ?? "" } satisfies GuardRow;
        });
}

function latestRunOf(guard: string, runs: readonly RunRecord[]): RunRecord | undefined {
    return runs.filter((run) => run.ran.includes(guard)).toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
}

function exceptionRows(input: DashboardInput): ExceptionRow[] {
    return input.config.exceptions.map((exception) => {
        const latest = latestRunOf(exception.guard, input.runs);
        return {
            guard: exception.guard,
            target: exception.target,
            reason: exception.reason,
            covered: latest === undefined ? null : (latest.excepted[exception.guard] ?? 0),
            sharedBy: input.config.exceptions.filter((other) => other.guard === exception.guard).length,
        };
    });
}

export function hookRows(read: (file: string) => string | null, hooksPath: string): HookRow[] {
    const settings = read(".claude/settings.json") ?? "";
    return HOOKS.map(({ id, where }) => {
        const file = hooksPath === "" ? null : read(`${hooksPath}/${id}`);
        const wired = where === "core.hooksPath" ? file?.includes(`hook ${id}`) === true : settings.includes(`hook ${id}`);
        return { id, where, wired };
    });
}

const TESTS_NAMED = 5;

function brokenItems(stopper: Stopper): AttentionItem[] {
    const where = `still red on ${stopper.open.join(", ")}`;
    if (stopper.tests.length === 0) {
        return [
            { kind: "broken", text: `${stopper.id} stopped the gate ${stopper.runs} time${stopper.runs === 1 ? "" : "s"}`, detail: where },
        ];
    }
    const named = stopper.tests
        .slice(0, TESTS_NAMED)
        .map((test): AttentionItem => ({ kind: "broken", text: test, detail: `${stopper.id} · ${where}` }));
    const rest = stopper.tests.length - named.length;
    return rest === 0
        ? named
        : [...named, { kind: "broken", text: `${rest} more failed test${rest === 1 ? "" : "s"} of ${stopper.id}`, detail: where }];
}

export function attentionOf(wall: readonly WallCheck[], stopped: readonly Stopper[], hooks: readonly HookRow[]): AttentionItem[] {
    return [
        ...wall
            .filter((check) => check.state === "broken")
            .map((check): AttentionItem => ({ kind: "wall", text: check.name, detail: "is not in place" })),
        ...stopped.filter((stopper) => stopper.open.length > 0).flatMap(brokenItems),
        ...hooks
            .filter((hook) => !hook.wired)
            .map((hook): AttentionItem => ({ kind: "have", text: `the ${hook.id} hook is not wired`, detail: `in ${hook.where}` })),
    ];
}

export function collectDashboard(input: DashboardInput): DashboardData {
    const stopped = stoppers(input.runs, input.days, input.now);
    return {
        name: input.name,
        days: input.days,
        generated: input.now,
        attention: attentionOf(input.wall, stopped, hookRows(input.read, input.hooksPath)),
        wall: input.wall,
        wallCheckedAt: input.wallCheckedAt,
        live: input.live,
        ci: { ...input.ci, runs: runsInPeriod(input.runs, input.days, input.now).filter((run) => run.ci).length },
        stats: summarize(input.runs, input.days, input.now),
        trends: trends(input.runs, input.days, input.now),
        perDay: runsPerDay(input.runs, input.days, input.now),
        stopped,
        branches: branches(input.runs, input.days, input.now),
        steps: listSteps({ root: "", quick: false, config: input.config, catalog: input.catalog, files: [], changed: () => [] }),
        guards: guardRows(input),
        exceptions: exceptionRows(input),
        hooks: hookRows(input.read, input.hooksPath),
        criteria: criteriaOf(input),
        plugin: input.plugin,
        garden: input.garden,
        timing: input.timing,
    };
}
