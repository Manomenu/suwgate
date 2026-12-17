import { runsInPeriod, stoppers } from "./breakdown.ts";
import type { CiView } from "./ciHistory.ts";
import type { RunRecord, ShipReason } from "./history.ts";
import { GUARDS_STEP } from "./plan.ts";
import { median } from "./stats.ts";
import type { TimingSummary } from "./timing.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SMALLEST_SAMPLE = 5;
const RECENT_DAYS = 7;
const NOTORIOUS_BRANCHES = 3;
const OVER_BUDGET_TIMES = 3;
const CLEANING_DUE_CHANGES = 50;
const PARALLEL_LEVELS = [1, 2, 3, 4] as const;
const E2E_ONLY = new Set(["e2e", "pnpm-install", "dotnet-build", "database-up"]);

export interface WallCheck {
    name: string;
    state: "holds" | "broken" | "unchecked";
    detail: string;
}

export interface GardenView {
    at: string;
    branch: string;
    found: Record<string, number>;
}

export interface MergedPull {
    number: number;
    branch: string;
    createdAt: string;
    mergedAt: string;
}

export interface PullsView {
    state: "read" | "unavailable" | "off";
    reason: string;
    pulls: readonly MergedPull[];
}

export interface HookRow {
    id: string;
    where: string;
    wired: boolean;
}

export interface DashboardInput {
    name: string;
    days: number;
    now: Date;
    runs: readonly RunRecord[];
    ci: CiView;
    pulls: PullsView;
    liveBranches: ReadonlySet<string>;
    wall: readonly WallCheck[];
    hooks: readonly HookRow[];
    garden: GardenView | null;
    mainChanges: number;
    timing: TimingSummary;
}

export type AttentionKind = "wall" | "hook" | "stuck" | "notorious" | "slow" | "flaky" | "cleaning";

export interface AttentionItem {
    kind: AttentionKind;
    text: string;
    fix: string;
}

export interface Point {
    at: string;
    medianSeconds: number | null;
    count: number;
}

export interface Compared extends Point {
    lowSeconds: number | null;
    highSeconds: number | null;
}

interface PullTime {
    number: number;
    branch: string;
    createdAt: string;
    mergedAt: string;
    totalSeconds: number;
    buildSeconds: number | null;
    shipSeconds: number | null;
    reviewSeconds: number;
    toPullSeconds: number | null;
    rounds: number;
}

interface VersionChange {
    at: string;
    version: string;
}

interface PullTimes {
    pulls: PullTime[];
    withoutRuns: number;
    medianSeconds: number | null;
    stages: { build: number | null; ship: number | null; review: number | null };
    today: Point[];
    byDay: Point[];
    changes: VersionChange[];
    beforeAfter: { version: string; at: string; before: Compared; after: Compared } | null;
}

export interface Rounds {
    medianPerPull: number | null;
    pullsCounted: number;
    since: string | null;
    leftOut: number;
    reasons: { reason: ShipReason | "not recorded"; rounds: number }[];
}

interface Parallel {
    step: string | null;
    lines: { level: string; overall: Point; points: Point[] }[];
}

interface FlakyTest {
    test: string;
    step: string;
    commits: number;
}

export interface Flaky {
    tests: FlakyTest[];
    pairs: number;
}

export interface DashboardData {
    name: string;
    days: number;
    generated: Date;
    ci: CiView;
    pulls: Omit<PullsView, "pulls">;
    attention: AttentionItem[];
    pullTimes: PullTimes;
    work: Pick<TimingSummary, "kinds" | "workMs" | "permission">;
    rounds: Rounds;
    asked: TimingSummary["asked"];
    parallel: Parallel;
    flaky: Flaky;
}

const HOOKS = [
    { id: "guard-edit", where: ".claude/settings.json" },
    { id: "guard-pr", where: ".claude/settings.json" },
    { id: "stop", where: ".claude/settings.json" },
    { id: "pre-commit", where: "core.hooksPath" },
    { id: "pre-push", where: "core.hooksPath" },
];

export function hookRows(read: (file: string) => string | null, hooksPath: string): HookRow[] {
    const settings = read(".claude/settings.json") ?? "";
    return HOOKS.map(({ id, where }) => {
        const file = hooksPath === "" ? null : read(`${hooksPath}/${id}`);
        const wired = where === "core.hooksPath" ? file?.includes(`hook ${id}`) === true : settings.includes(`hook ${id}`);
        return { id, where, wired };
    });
}

const time = (iso: string): number => Date.parse(iso);
const startOf = (run: RunRecord): number => time(run.at) - run.seconds * 1000;
const oldestFirst = (a: RunRecord, b: RunRecord): number => time(a.at) - time(b.at);
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

interface Sample {
    at: number;
    value: number;
}

function point(at: number, values: readonly number[]): Point {
    return {
        at: new Date(at).toISOString(),
        medianSeconds: values.length < SMALLEST_SAMPLE ? null : median(values),
        count: values.length,
    };
}

function compared(at: number, values: readonly number[]): Compared {
    const own = point(at, values);
    return {
        ...own,
        lowSeconds: own.medianSeconds === null ? null : Math.min(...values),
        highSeconds: own.medianSeconds === null ? null : Math.max(...values),
    };
}

function buckets(from: number, size: number, count: number, samples: readonly Sample[]): Point[] {
    return Array.from({ length: count }, (_, index) => {
        const start = from + index * size;
        return point(
            start,
            samples.filter((sample) => sample.at >= start && sample.at < start + size).map((sample) => sample.value),
        );
    });
}

function dayStart(at: number): number {
    return at - (at % DAY_MS);
}

function byDay(days: number, now: Date, samples: readonly Sample[]): Point[] {
    const today = dayStart(now.getTime());
    return buckets(today - (days - 1) * DAY_MS, DAY_MS, days, samples);
}

function isShipGate(run: RunRecord): boolean {
    return run.mode === "ship" && !run.ci && run.steps.some((step) => step.id === GUARDS_STEP || !E2E_ONLY.has(step.id));
}

function versionChanges(local: readonly RunRecord[], since: number): VersionChange[] {
    const changes: VersionChange[] = [];
    const seen = new Set<string>();
    for (const run of local) {
        if (run.version === undefined || run.version === "" || seen.has(run.version)) continue;
        if (seen.size > 0 && time(run.at) >= since) changes.push({ at: run.at, version: run.version });
        seen.add(run.version);
    }
    return changes;
}

function stage(values: readonly (number | null)[]): number | null {
    const known = values.filter((value): value is number => value !== null);
    return known.length < SMALLEST_SAMPLE ? null : median(known);
}

function timeOf(pull: MergedPull, all: readonly MergedPull[], local: readonly RunRecord[]): PullTime | null {
    const earlier = all
        .filter((other) => other.branch === pull.branch && time(other.mergedAt) < time(pull.mergedAt))
        .map((other) => time(other.mergedAt));
    const from = Math.max(Number.NEGATIVE_INFINITY, ...earlier);
    const runs = local.filter((run) => run.branch === pull.branch && time(run.at) > from && time(run.at) <= time(pull.mergedAt));
    const first = runs[0];
    if (first === undefined) return null;
    const ships = runs.filter(isShipGate);
    const firstShip = ships[0];
    const opened = time(pull.createdAt);
    return {
        number: pull.number,
        branch: pull.branch,
        createdAt: pull.createdAt,
        mergedAt: pull.mergedAt,
        totalSeconds: (time(pull.mergedAt) - startOf(first)) / 1000,
        buildSeconds: firstShip === undefined ? null : (startOf(firstShip) - startOf(first)) / 1000,
        shipSeconds: firstShip === undefined || startOf(firstShip) > opened ? null : (opened - startOf(firstShip)) / 1000,
        reviewSeconds: (time(pull.mergedAt) - opened) / 1000,
        toPullSeconds: opened < startOf(first) ? null : (opened - startOf(first)) / 1000,
        rounds: ships.filter((run) => run.reason !== undefined).length,
    };
}

function pullTimes(input: DashboardInput, local: readonly RunRecord[]): PullTimes {
    const since = input.now.getTime() - input.days * DAY_MS;
    const all = input.pulls.pulls;
    const merged = all.filter((pull) => time(pull.mergedAt) >= since).toSorted((a, b) => time(a.mergedAt) - time(b.mergedAt));
    const timed = merged.flatMap((pull) => timeOf(pull, all, local) ?? []);
    const samples = timed.map((pull) => ({ at: time(pull.mergedAt), value: pull.totalSeconds }));
    const changes = versionChanges(local, since);
    const last = changes.at(-1);
    return {
        pulls: timed,
        withoutRuns: merged.length - timed.length,
        medianSeconds: point(
            since,
            samples.map((sample) => sample.value),
        ).medianSeconds,
        stages: {
            build: stage(timed.map((pull) => pull.buildSeconds)),
            ship: stage(timed.map((pull) => pull.shipSeconds)),
            review: stage(timed.map((pull) => pull.reviewSeconds)),
        },
        today: buckets(dayStart(input.now.getTime()), HOUR_MS, 24, samples),
        byDay: byDay(input.days, input.now, samples),
        changes,
        beforeAfter: last === undefined ? null : beforeAfter(last, since, timed),
    };
}

function beforeAfter(last: VersionChange, since: number, timed: readonly PullTime[]): PullTimes["beforeAfter"] {
    const toPull = timed.flatMap((pull) => (pull.toPullSeconds === null ? [] : [{ at: time(pull.createdAt), value: pull.toPullSeconds }]));
    const changed = time(last.at);
    return {
        version: last.version,
        at: last.at,
        before: compared(
            since,
            toPull.filter((sample) => sample.at < changed).map((sample) => sample.value),
        ),
        after: compared(
            changed,
            toPull.filter((sample) => sample.at >= changed).map((sample) => sample.value),
        ),
    };
}

function rounds(local: readonly RunRecord[], times: PullTimes, days: number, now: Date): Rounds {
    const gates = runsInPeriod(local, days, now).filter(isShipGate);
    const firstReason = gates.filter((run) => run.reason !== undefined).toSorted((a, b) => time(a.at) - time(b.at))[0];
    const recorded = firstReason === undefined ? [] : gates.filter((run) => time(run.at) >= time(firstReason.at));
    const counted = times.pulls.filter((pull) => pull.rounds > 0);
    const reasons = new Map<ShipReason | "not recorded", number>();
    for (const run of recorded) reasons.set(run.reason ?? "not recorded", (reasons.get(run.reason ?? "not recorded") ?? 0) + 1);
    return {
        medianPerPull: counted.length < SMALLEST_SAMPLE ? null : median(counted.map((pull) => pull.rounds)),
        pullsCounted: counted.length,
        since: firstReason?.at ?? null,
        leftOut: gates.length - recorded.length,
        reasons: [...reasons.entries()]
            .map(([reason, count]) => ({ reason, rounds: count }))
            .sort((a, b) => b.rounds - a.rounds || a.reason.localeCompare(b.reason)),
    };
}

function slowestStep(runs: readonly RunRecord[], smallest = SMALLEST_SAMPLE): string | null {
    const durations = new Map<string, number[]>();
    for (const run of runs)
        for (const step of run.steps)
            if (step.verdict === "pass") durations.set(step.id, [...(durations.get(step.id) ?? []), step.seconds]);
    const ranked = [...durations.entries()]
        .filter(([, values]) => values.length >= smallest)
        .map(([id, values]) => ({ id, median: median(values) }))
        .sort((a, b) => b.median - a.median || a.id.localeCompare(b.id));
    return ranked[0]?.id ?? null;
}

function parallel(local: readonly RunRecord[], days: number, now: Date): Parallel {
    const inPeriod = runsInPeriod(local, days, now);
    const step = slowestStep(inPeriod);
    if (step === null) return { step: null, lines: [] };
    const samples = inPeriod.flatMap((run) => {
        const own = run.steps.find((record) => record.id === step && record.verdict === "pass");
        if (own === undefined) return [];
        const others = local.filter((other) => other !== run && startOf(other) < time(run.at) && time(other.at) > startOf(run)).length;
        return [{ at: time(run.at), value: own.seconds, level: Math.min(1 + others, PARALLEL_LEVELS.length) }];
    });
    return {
        step,
        lines: PARALLEL_LEVELS.map((level) => {
            const own = samples.filter((sample) => sample.level === level);
            return {
                level: level === PARALLEL_LEVELS.length ? `${level} or more` : String(level),
                overall: point(
                    now.getTime() - days * DAY_MS,
                    own.map((sample) => sample.value),
                ),
                points: byDay(days, now, own),
            };
        }),
    };
}

export function flakyTests(runs: readonly RunRecord[], days: number, now: Date): Flaky {
    const full = runsInPeriod(runs, days, now).filter(
        (run) => run.mode === "full" && run.commit !== undefined && (run.ci || run.clean === true),
    );
    const byCommit = new Map<string, RunRecord[]>();
    for (const run of full) byCommit.set(run.commit ?? "", [...(byCommit.get(run.commit ?? "") ?? []), run]);
    const found = new Map<string, FlakyTest>();
    let pairs = 0;
    for (const same of byCommit.values()) {
        if (same.length < 2) continue;
        pairs += 1;
        const flakyHere = new Set<string>();
        for (const run of same) {
            for (const step of run.steps.filter((record) => record.verdict === "fail")) {
                const passedElsewhere = same.some((other) =>
                    other.steps.some((record) => record.id === step.id && record.verdict === "pass"),
                );
                if (!passedElsewhere) continue;
                for (const test of step.failed ?? []) flakyHere.add(`${step.id}\u0000${test}`);
            }
        }
        for (const key of flakyHere) {
            const [step = "", test = ""] = key.split("\u0000");
            const own = found.get(key) ?? { test, step, commits: 0 };
            own.commits += 1;
            found.set(key, own);
        }
    }
    return { tests: [...found.values()].sort((a, b) => b.commits - a.commits || a.test.localeCompare(b.test)), pairs };
}

function stuck(runs: readonly RunRecord[], live: ReadonlySet<string>, workedAt: Readonly<Record<string, number>>): AttentionItem[] {
    return [...live].sort().flatMap((branch) => {
        const newest = runs
            .filter((run) => run.branch === branch && run.mode !== "step")
            .toSorted(oldestFirst)
            .at(-1);
        if (newest?.verdict !== "red" || (workedAt[branch] ?? 0) > time(newest.at)) return [];
        const failed = newest.steps.filter((step) => step.verdict === "fail").map((step) => step.id);
        return [
            {
                kind: "stuck" as const,
                text: `${branch} is red and no agent has worked on it since`,
                fix: `its last run failed on ${failed.length === 0 ? "a guard" : failed.join(", ")}: fix it or delete the branch`,
            },
        ];
    });
}

function notorious(runs: readonly RunRecord[], now: Date): AttentionItem[] {
    const finished = runs.filter((run) => run.mode === "ship" || run.mode === "full");
    const breaking = stoppers(finished, RECENT_DAYS, now)
        .filter((stopper) => stopper.branches.length >= NOTORIOUS_BRANCHES)
        .sort((a, b) => b.branches.length - a.branches.length || a.id.localeCompare(b.id));
    if (breaking.length === 0) return [];
    const each = breaking.map((stopper) => `${stopper.id} on ${plural(stopper.branches.length, "branch", "branches")}`).join(", ");
    return [
        {
            kind: "notorious",
            text: `${plural(breaking.length, "guard or step", "guards or steps")} stopped ship or the full gate again and again in ${RECENT_DAYS} days: ${each}`,
            fix: "the same mistake keeps coming back: make it impossible earlier, with a hook, a template or a step that fixes it",
        },
    ];
}

function flakyItem(flaky: readonly FlakyTest[]): AttentionItem[] {
    if (flaky.length === 0) return [];
    const steps = [...new Set(flaky.map((test) => test.step))].join(", ");
    return [
        {
            kind: "flaky",
            text: `${plural(flaky.length, "test")} of ${steps} failed and passed on the same commit`,
            fix: "make them deterministic: each is named under Flaky tests",
        },
    ];
}

function slow(local: readonly RunRecord[], now: Date): AttentionItem[] {
    const recent = runsInPeriod(local, RECENT_DAYS, now).filter((run) => run.mode === "quick");
    const over = recent.filter((run) => run.overBudget).length;
    if (over < OVER_BUDGET_TIMES) return [];
    const step = slowestStep(recent, 1);
    return [
        {
            kind: "slow",
            text: `the quick gate went over its budget ${plural(over, "time")} in ${RECENT_DAYS} days`,
            fix: `its slowest step is ${step ?? "unknown"}: move it to the full gate or speed it up`,
        },
    ];
}

function cleaning(garden: GardenView | null, changes: number): AttentionItem[] {
    if (changes < CLEANING_DUE_CHANGES) return [];
    const since = garden === null ? "and the cleaning has never run here" : "since the last cleaning";
    return [{ kind: "cleaning", text: `${plural(changes, "pull request")} merged into master ${since}`, fix: "run /suwgate:garden" }];
}

export interface AttentionInput {
    runs: readonly RunRecord[];
    liveBranches: ReadonlySet<string>;
    wall: readonly WallCheck[];
    hooks: readonly HookRow[];
    garden: GardenView | null;
    mainChanges: number;
    flaky: readonly FlakyTest[];
    now: Date;
    workedAt: Readonly<Record<string, number>>;
}

export function attentionOf(input: AttentionInput): AttentionItem[] {
    const live = input.runs.filter((run) => input.liveBranches.has(run.branch));
    const unchecked = input.wall.find((check) => check.state === "unchecked");
    return [
        ...input.wall
            .filter((check) => check.state === "broken")
            .map((check): AttentionItem => ({ kind: "wall", text: `${check.name} is not in place`, fix: check.detail })),
        ...(unchecked === undefined ? [] : [{ kind: "wall" as const, text: "the wall was not checked", fix: unchecked.detail }]),
        ...input.hooks
            .filter((hook) => !hook.wired)
            .map((hook): AttentionItem => ({ kind: "hook", text: `the ${hook.id} hook is not wired`, fix: `wire it in ${hook.where}` })),
        ...stuck(live, input.liveBranches, input.workedAt),
        ...notorious(input.runs, input.now),
        ...slow(
            input.runs.filter((run) => !run.ci),
            input.now,
        ),
        ...flakyItem(input.flaky),
        ...cleaning(input.garden, input.mainChanges),
    ];
}

function stillLive(input: DashboardInput): Set<string> {
    return new Set(
        [...input.liveBranches].filter((branch) => {
            const merged = input.pulls.pulls.filter((pull) => pull.branch === branch).map((pull) => time(pull.mergedAt));
            if (merged.length === 0) return true;
            const lastMerge = Math.max(...merged);
            return input.runs.some((run) => run.branch === branch && time(run.at) > lastMerge);
        }),
    );
}

export function collectDashboard(input: DashboardInput): DashboardData {
    const local = input.runs.filter((run) => !run.ci).toSorted(oldestFirst);
    const times = pullTimes(input, local);
    const found = flakyTests(input.runs, input.days, input.now);
    return {
        name: input.name,
        days: input.days,
        generated: input.now,
        ci: input.ci,
        pulls: { state: input.pulls.state, reason: input.pulls.reason },
        attention: attentionOf({
            runs: input.runs,
            liveBranches: stillLive(input),
            wall: input.wall,
            hooks: input.hooks,
            garden: input.garden,
            mainChanges: input.mainChanges,
            flaky: found.tests,
            now: input.now,
            workedAt: input.timing.workedAt ?? {},
        }),
        pullTimes: times,
        work: { kinds: input.timing.kinds, workMs: input.timing.workMs, permission: input.timing.permission },
        rounds: rounds(local, times, input.days, input.now),
        asked: input.timing.asked,
        parallel: parallel(local, input.days, input.now),
        flaky: found,
    };
}
