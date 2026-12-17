import { stoppersOf } from "./breakdown.ts";
import { environmentOf, type ChangeKind, type Environment, type RunRecord, type ShipReason } from "./history.ts";
import { GUARDS_STEP } from "./plan.ts";
import { workOf, type TimingEvent, type WorkKind } from "./timing.ts";
import { figure, middle, rolling, SMALLEST_SAMPLE, trendOf, type Figure, type Unit } from "./trend.ts";

const MINUTE_MS = 60_000;
const PARALLEL_LEVELS = [1, 2, 3, 4] as const;
const E2E_ONLY = new Set(["e2e", "pnpm-install", "dotnet-build", "database-up"]);
const SELF_FIXING = new Set(["format", "dotnet-format"]);
const NO_SIZE: ChangeKind = "no code";

const AGAIN: readonly ShipReason[] = ["main", "ship", "review", "proof", "ci", "flaky", "change"];
const WORK_KINDS: readonly WorkKind[] = ["gate", "ci", "review", "pull request and proof", "commit and push", "own work"];

type Size = "small" | "medium" | "large";

export interface MergedPull {
    number: number;
    branch: string;
    createdAt: string;
    mergedAt: string;
}

interface Stop {
    asked: string;
    ruleOffered: boolean;
}

export interface Pull {
    number: number;
    branch: string;
    mergedAt: string;
    at: string;
    kind: ChangeKind | null;
    lines: number | null;
    size: Size | null;
    commit: string | null;
    environment: Environment;
    workMs: number | null;
    kinds: Record<WorkKind, number> | null;
    rounds: Partial<Record<ShipReason, number>>;
    reasoned: boolean;
    redSteps: Record<string, number>;
    stops: Stop[];
}

export interface Frame {
    since: number;
    now: number;
    garden: string | null;
}

const time = (iso: string): number => Date.parse(iso);
const startOf = (run: RunRecord): number => time(run.at) - run.seconds * 1000;
const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

function isShipGate(run: RunRecord): boolean {
    return run.mode === "ship" && !run.ci && run.steps.some((step) => step.id === GUARDS_STEP || !E2E_ONLY.has(step.id));
}

function windowOf(pull: MergedPull, all: readonly MergedPull[]): { from: number; to: number } {
    const earlier = all
        .filter((other) => other.branch === pull.branch && time(other.mergedAt) < time(pull.mergedAt))
        .map((other) => time(other.mergedAt));
    return { from: Math.max(Number.NEGATIVE_INFINITY, ...earlier), to: time(pull.mergedAt) };
}

function stopsOf(events: readonly TimingEvent[]): Stop[] {
    return events.flatMap((event) => {
        if (event.event !== "PermissionRequest" || event.tool === undefined) return [];
        if (event.tool === "Bash" && event.command === undefined) return [];
        return [{ asked: event.tool === "Bash" ? (event.command ?? "") : event.tool, ruleOffered: event.ruleOffered === true }];
    });
}

export function pullOf(
    pull: MergedPull,
    all: readonly MergedPull[],
    local: readonly RunRecord[],
    events: readonly TimingEvent[],
): Pull | null {
    const { from, to } = windowOf(pull, all);
    const runs = local.filter((run) => run.branch === pull.branch && time(run.at) > from && time(run.at) <= to);
    const first = runs[0];
    if (first === undefined) return null;
    const ships = runs.filter(isShipGate);
    const facts = ships.findLast((run) => run.kind !== undefined);
    const own = events.filter((event) => event.branch === pull.branch && time(event.at) >= startOf(first) && time(event.at) <= to);
    const work = own.length === 0 ? null : workOf(own);
    const rounds: Partial<Record<ShipReason, number>> = {};
    for (const run of ships) if (run.reason !== undefined) rounds[run.reason] = (rounds[run.reason] ?? 0) + 1;
    const redSteps: Record<string, number> = {};
    for (const run of ships) for (const { id } of stoppersOf(run)) redSteps[id] = (redSteps[id] ?? 0) + 1;
    return {
        number: pull.number,
        branch: pull.branch,
        mergedAt: pull.mergedAt,
        at: pull.mergedAt,
        kind: facts?.kind ?? null,
        lines: facts?.productLines ?? null,
        size: null,
        commit: ships.at(-1)?.commit ?? runs.at(-1)?.commit ?? null,
        environment: environmentOf(ships.at(-1) ?? first),
        workMs: work?.activeMs ?? null,
        kinds: work?.kinds ?? null,
        rounds,
        reasoned: ships.length > 0 && ships.every((run) => run.reason !== undefined),
        redSteps,
        stops: stopsOf(own),
    };
}

export interface Sizes {
    small: number;
    medium: number;
    measured: number;
}

function quantileOf(sorted: readonly number[], share: number): number {
    return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
}

export function sizesOf(pulls: readonly Pull[], firstGarden: string | null): Sizes | null {
    const lines = pulls
        .filter(
            (pull) =>
                pull.kind !== null && pull.kind !== NO_SIZE && pull.lines !== null && (firstGarden === null || pull.mergedAt < firstGarden),
        )
        .map((pull) => pull.lines ?? 0)
        .sort((a, b) => a - b);
    if (lines.length < SMALLEST_SAMPLE) return null;
    return { small: quantileOf(lines, 1 / 3), medium: quantileOf(lines, 2 / 3), measured: lines.length };
}

export function sized(pull: Pull, sizes: Sizes | null): Pull {
    if (sizes === null || pull.lines === null || pull.kind === null || pull.kind === NO_SIZE) return pull;
    const size: Size = pull.lines <= sizes.small ? "small" : pull.lines <= sizes.medium ? "medium" : "large";
    return { ...pull, size };
}

type Aggregate = (values: readonly number[]) => number;

function pullFigure(
    pulls: readonly Pull[],
    valueOf: (pull: Pull) => number | null,
    aggregate: Aggregate,
    unit: Unit,
    frame: Frame,
): Figure {
    const measured = pulls.flatMap((pull) => {
        const value = valueOf(pull);
        return value === null ? [] : [{ at: pull.mergedAt, value }];
    });
    const inPeriod = measured.filter((item) => time(item.at) >= frame.since).map((item) => item.value);
    const { garden } = frame;
    const reference = garden === null ? measured.slice(0, SMALLEST_SAMPLE) : measured.filter((item) => item.at < garden);
    const points = rolling(measured, frame.since, frame.now, (last) => aggregate(last.map((item) => item.value)));
    const before = garden === null ? measured.length : reference.length;
    return figure(
        unit,
        inPeriod.length < SMALLEST_SAMPLE ? null : aggregate(inPeriod),
        reference.length < SMALLEST_SAMPLE ? null : aggregate(reference.map((item) => item.value)),
        inPeriod.length,
        trendOf(points, garden, before, measured.length - before),
    );
}

const minutes = (ms: number | null): number | null => (ms === null ? null : ms / MINUTE_MS);

interface CostRow {
    kind: ChangeKind;
    size: Size | null;
    pulls: number;
    work: Figure;
    rounds: Figure;
}

export interface Cost {
    sizes: Sizes | null;
    rows: CostRow[];
    fewer: { kind: ChangeKind; size: Size | null; pulls: number }[];
    withoutRuns: number;
    pulls: Pull[];
}

const SIZE_ORDER: Readonly<Record<Size, number>> = { small: 0, medium: 1, large: 2 };

function groupKey(pull: Pull): string {
    return `${pull.kind ?? ""}\n${pull.size ?? ""}`;
}

export function cost(pulls: readonly Pull[], sizes: Sizes | null, withoutRuns: number, frame: Frame): Cost {
    const inPeriod = pulls.filter((pull) => pull.kind !== null && time(pull.mergedAt) >= frame.since);
    const groups = new Map<string, Pull[]>();
    for (const pull of inPeriod) groups.set(groupKey(pull), [...(groups.get(groupKey(pull)) ?? []), pull]);
    const rows: CostRow[] = [];
    const fewer: Cost["fewer"] = [];
    for (const [key, members] of groups) {
        const [first] = members;
        if (first?.kind === null || first === undefined) continue;
        const all = pulls.filter((pull) => groupKey(pull) === key);
        if (members.length < SMALLEST_SAMPLE) {
            fewer.push({ kind: first.kind, size: first.size, pulls: members.length });
            continue;
        }
        rows.push({
            kind: first.kind,
            size: first.size,
            pulls: members.length,
            work: pullFigure(all, (pull) => minutes(pull.workMs), middle, "min", frame),
            rounds: pullFigure(
                all,
                (pull) => (pull.reasoned ? Object.values(pull.rounds).reduce((sum, count) => sum + count, 0) : null),
                middle,
                "rounds",
                frame,
            ),
        });
    }
    const order = (row: { kind: string; size: Size | null }) => `${row.kind}\n${row.size === null ? 9 : SIZE_ORDER[row.size]}`;
    return {
        sizes,
        rows: rows.sort((a, b) => order(a).localeCompare(order(b))),
        fewer: fewer.sort((a, b) => order(a).localeCompare(order(b))),
        withoutRuns,
        pulls: [...pulls],
    };
}

export interface WorkRow {
    kind: WorkKind;
    minutes: Figure;
}

export function work(pulls: readonly Pull[], frame: Frame): WorkRow[] {
    return WORK_KINDS.map((kind) => ({
        kind,
        minutes: pullFigure(pulls, (pull) => (pull.kinds === null ? null : pull.kinds[kind] / MINUTE_MS), middle, "min", frame),
    }))
        .filter((row) => row.minutes.samples > 0)
        .sort((a, b) => (b.minutes.value ?? -1) - (a.minutes.value ?? -1));
}

interface RedStep {
    step: string;
    rounds: Figure;
    fix: "hook fixes before commit" | "garden: impossible earlier";
}

export interface Rounds {
    since: string | null;
    leftOut: number;
    withoutReason: number;
    rows: { reason: ShipReason; rounds: Figure }[];
    redSteps: RedStep[];
}

export function rounds(pulls: readonly Pull[], local: readonly RunRecord[], frame: Frame): Rounds {
    const gates = local.filter(isShipGate).filter((run) => time(run.at) >= frame.since);
    const first = gates.find((run) => run.reason !== undefined);
    const counted = pulls.filter((pull) => pull.reasoned);
    const steps = [...new Set(counted.flatMap((pull) => Object.keys(pull.redSteps)))].sort();
    return {
        since: first?.at ?? null,
        leftOut: first === undefined ? gates.length : gates.filter((run) => run.at < first.at).length,
        withoutReason: first === undefined ? 0 : gates.filter((run) => run.at >= first.at && run.reason === undefined).length,
        rows: AGAIN.map((reason) => ({
            reason,
            rounds: pullFigure(counted, (pull) => pull.rounds[reason] ?? 0, mean, "rounds", frame),
        })),
        redSteps: steps
            .map((step): RedStep => ({
                step,
                rounds: pullFigure(counted, (pull) => pull.redSteps[step] ?? 0, mean, "rounds", frame),
                fix: SELF_FIXING.has(step) ? "hook fixes before commit" : "garden: impossible earlier",
            }))
            .sort((a, b) => (b.rounds.value ?? 0) - (a.rounds.value ?? 0)),
    };
}

type StopFix = "your yes" | "allow rule" | "split";

interface AskedRow {
    asked: string;
    stops: Figure;
    fix: StopFix;
}

export interface Asked {
    rows: AskedRow[];
    leftOut: number;
}

function ruleHead(rule: string): { tool: string; head: string | null } {
    const found = /^([^(]+)(?:\((.*)\))?$/.exec(rule.trim());
    const head = found?.[2]?.replace(/(?::\*|\s*\*)$/, "").trim();
    return { tool: found?.[1]?.trim() ?? rule, head: head === undefined || head === "" ? null : head };
}

function fixOf(asked: string, offered: boolean, askRules: readonly string[]): StopFix {
    const parts = asked.split(" + ");
    const rules = askRules.map(ruleHead);
    const covered = rules.some((rule) =>
        rule.tool === "Bash"
            ? parts.some(
                  (part) => rule.head === null || part === rule.head || part.startsWith(`${rule.head} `) || rule.head.startsWith(part),
              )
            : rule.tool === asked,
    );
    if (covered) return "your yes";
    if (offered) return "allow rule";
    return parts.length >= 2 ? "split" : "your yes";
}

export function asked(pulls: readonly Pull[], events: readonly TimingEvent[], askRules: readonly string[], frame: Frame): Asked {
    const timed = pulls.filter((pull) => pull.kinds !== null);
    const names = [...new Set(timed.flatMap((pull) => pull.stops.map((stop) => stop.asked)))].sort();
    const counted = timed.filter((pull) => time(pull.mergedAt) >= frame.since).reduce((sum, pull) => sum + pull.stops.length, 0);
    const recorded = events.filter((event) => event.event === "PermissionRequest" && time(event.at) >= frame.since).length;
    return {
        rows: names
            .map((name) => ({
                asked: name,
                stops: pullFigure(timed, (pull) => pull.stops.filter((stop) => stop.asked === name).length, mean, "stops", frame),
                fix: fixOf(
                    name,
                    timed.some((pull) => pull.stops.some((stop) => stop.asked === name && stop.ruleOffered)),
                    askRules,
                ),
            }))
            .sort((a, b) => (b.stops.value ?? -1) - (a.stops.value ?? -1) || a.asked.localeCompare(b.asked)),
        leftOut: Math.max(0, recorded - counted),
    };
}

interface ParallelRow {
    level: string;
    runs: number;
    medianSeconds: number | null;
    work: number | null;
}

export interface Parallel {
    step: string | null;
    rows: ParallelRow[];
}

function slowestStep(runs: readonly RunRecord[]): string | null {
    const durations = new Map<string, number[]>();
    for (const run of runs)
        for (const step of run.steps)
            if (step.verdict === "pass") durations.set(step.id, [...(durations.get(step.id) ?? []), step.seconds]);
    const ranked = [...durations.entries()]
        .filter(([, values]) => values.length >= SMALLEST_SAMPLE)
        .map(([id, values]) => ({ id, median: middle(values) }))
        .sort((a, b) => b.median - a.median || a.id.localeCompare(b.id));
    return ranked[0]?.id ?? null;
}

export function parallel(local: readonly RunRecord[], frame: Frame): Parallel {
    const inPeriod = local.filter((run) => time(run.at) >= frame.since);
    const step = slowestStep(inPeriod);
    if (step === null) return { step: null, rows: [] };
    const samples = inPeriod.flatMap((run) => {
        const own = run.steps.find((record) => record.id === step && record.verdict === "pass");
        if (own === undefined) return [];
        const others = local.filter((other) => other !== run && startOf(other) < time(run.at) && time(other.at) > startOf(run)).length;
        return [{ seconds: own.seconds, level: Math.min(1 + others, PARALLEL_LEVELS.length) }];
    });
    const medians = PARALLEL_LEVELS.map((level) => {
        const own = samples.filter((sample) => sample.level === level).map((sample) => sample.seconds);
        return { level, runs: own.length, medianSeconds: own.length < SMALLEST_SAMPLE ? null : middle(own) };
    });
    const alone = medians[0]?.medianSeconds ?? null;
    return {
        step,
        rows: medians.map(({ level, runs, medianSeconds }) => ({
            level: level === PARALLEL_LEVELS.length ? `${level} or more` : String(level),
            runs,
            medianSeconds,
            work: alone === null || medianSeconds === null || medianSeconds === 0 ? null : (level * alone) / medianSeconds,
        })),
    };
}
