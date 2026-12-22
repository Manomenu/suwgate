import { stoppersOf } from "./breakdown.ts";
import { isRedWait, workedMs, type CiWait } from "./ciWaits.ts";
import { environmentOf, type ChangeKind, type Environment, type RunRecord, type ShipReason } from "./history.ts";
import { GUARDS_STEP } from "./plan.ts";
import { PROOF_RECORD, PROOF_SKILL, PULL_OPEN, REVIEWER, workOf, type TimingEvent, type WorkKind } from "./timing.ts";
import { figure, middle, rolling, SMALLEST_SAMPLE, trendOf, type Figure, type Unit } from "./trend.ts";

const MINUTE_MS = 60_000;
const MINUTE_S = 60;
const PARALLEL_LEVELS = [1, 2, 3, 4] as const;
const E2E_ONLY = new Set(["e2e", "pnpm-install", "dotnet-build", "database-up"]);
const SELF_FIXING = new Set(["format", "dotnet-format"]);
const KIND_FROM = "0.40.4";
const FIX_BRANCH = "fix/";

const AGAIN: readonly ShipReason[] = ["ship", "flaky", "ci", "review", "proof", "main", "change"];
const WORK_KINDS: readonly WorkKind[] = ["gate", "ci", "review", "pull request and proof", "commit and push", "own work"];
const HOOK_KINDS = WORK_KINDS.filter((kind) => kind !== "gate" && kind !== "ci");

type Size = "small" | "medium" | "large";

export interface MergedPull {
    number: number;
    branch: string;
    createdAt: string;
    mergedAt: string;
    mergeCommit?: string;
    bugFix: boolean;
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
    mergeCommit: string | null;
    environment: Environment;
    workMs: number | null;
    minutes: Partial<Record<WorkKind, number>>;
    timed: boolean;
    rounds: Partial<Record<ShipReason, number>>;
    shipRounds: number | null;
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
const total = (runs: readonly RunRecord[]): number => runs.reduce((sum, run) => sum + run.seconds, 0);

const atLeast = (version: string | undefined, floor: string): boolean =>
    version !== undefined && version !== "" && version.localeCompare(floor, "en", { numeric: true }) >= 0;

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

function kindOf(pull: MergedPull, recorded: ChangeKind | null): ChangeKind | null {
    if (recorded === "feature" || recorded === "behaviour change") return recorded;
    return pull.bugFix || pull.branch.startsWith(FIX_BRANCH) ? "bug fix" : recorded;
}

interface Between {
    waits: readonly CiWait[];
    ci: readonly RunRecord[];
    events: readonly TimingEvent[];
}

function passedOnRerun(run: RunRecord): boolean {
    const failed = run.steps.filter((step) => step.verdict === "fail");
    return failed.length > 0 && failed.every((step) => step.failed?.every((test) => step.passedOnRerun?.includes(test) === true) === true);
}

function wentGreenUnchanged(red: CiWait, { waits, ci }: Between): boolean {
    const record = ci.find((run) => run.run?.endsWith(`/${red.run}`) === true && run.verdict === "red");
    return (
        (record !== undefined && passedOnRerun(record)) ||
        waits.some(
            (wait) =>
                wait.workflow === red.workflow &&
                wait.commit === red.commit &&
                wait.conclusion === "success" &&
                time(wait.to) > time(red.to),
        )
    );
}

function reasonOf(run: RunRecord, previous: RunRecord | undefined, between: Between): ShipReason {
    if (previous === undefined) return "first";
    if (previous.verdict === "red") return "ship";
    const since = (at: string): boolean => time(at) > time(previous.at) && time(at) <= startOf(run);
    const red = between.waits.filter((wait) => isRedWait(wait) && since(wait.to));
    if (red.length > 0) return red.every((wait) => wentGreenUnchanged(wait, between)) ? "flaky" : "ci";
    const worked = between.events.filter((event) => since(event.at));
    if (worked.some((event) => event.agentType === REVIEWER)) return "review";
    if (worked.some((event) => event.step === PROOF_RECORD || event.skill === PROOF_SKILL)) return "proof";
    return run.reason === "main" ? "main" : "change";
}

function measuredRounds(ships: readonly RunRecord[], between: Between): Partial<Record<ShipReason, number>> {
    const reasons = ships.map((run, index) => reasonOf(run, ships[index - 1], between));
    const unmeasured: readonly ShipReason[] = between.waits.length === 0 ? ["ci", "flaky"] : [];
    return Object.fromEntries(
        ["first" as const, ...AGAIN]
            .filter((reason) => !unmeasured.includes(reason))
            .map((reason) => [reason, reasons.filter((one) => one === reason).length]),
    );
}

export function pullOf(
    pull: MergedPull,
    all: readonly MergedPull[],
    local: readonly RunRecord[],
    ci: readonly RunRecord[],
    events: readonly TimingEvent[],
    waits: readonly CiWait[],
): Pull | null {
    const { from, to } = windowOf(pull, all);
    const inWindow = (run: RunRecord) => run.branch === pull.branch && time(run.at) > from && time(run.at) <= to;
    const runs = local.filter(inWindow);
    const first = runs[0];
    if (first === undefined) return null;
    const ships = runs.filter(isShipGate);
    const facts = ships.findLast((run) => run.kind !== undefined && atLeast(run.version, KIND_FROM));
    const during = events.filter((event) => time(event.at) >= startOf(first) && time(event.at) <= to);
    const own = during.filter((event) => event.branch === pull.branch);
    const work = own.length === 0 ? null : workOf(during, pull.branch);
    const reasoned = ships.length > 0 && ships.every((run) => run.reason !== undefined);
    const shipRuns = runs.filter((run) => run.mode === "ship");
    const branchWaits = waits.filter((wait) => wait.branch === pull.branch && time(wait.from) > from && time(wait.from) <= to);
    const ciMs = branchWaits.length === 0 ? null : workedMs(branchWaits, to);
    const hookKinds = HOOK_KINDS.filter((kind) => kind !== "pull request and proof" || own.some((event) => event.step === PULL_OPEN));
    const redSteps: Record<string, number> = {};
    for (const run of ships) for (const { id } of stoppersOf(run)) redSteps[id] = (redSteps[id] ?? 0) + 1;
    return {
        number: pull.number,
        branch: pull.branch,
        mergedAt: pull.mergedAt,
        at: pull.mergedAt,
        kind: kindOf(pull, facts?.kind ?? null),
        lines: facts?.productLines ?? null,
        size: null,
        mergeCommit: pull.mergeCommit ?? null,
        environment: environmentOf(ships.at(-1) ?? first),
        workMs: work?.activeMs ?? null,
        minutes: {
            ...(work === null ? {} : Object.fromEntries(hookKinds.map((kind) => [kind, work.kinds[kind] / MINUTE_MS]))),
            ...(shipRuns.length === 0 ? {} : { gate: total(shipRuns) / MINUTE_S }),
            ...(ciMs === null ? {} : { ci: ciMs / MINUTE_MS }),
        },
        timed: work !== null,
        rounds: reasoned ? measuredRounds(ships, { waits: branchWaits, ci: ci.filter(inWindow), events: own }) : {},
        shipRounds: reasoned ? ships.length : null,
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
    return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
}

export function sizesOf(pulls: readonly Pull[]): Sizes | null {
    const lines = pulls.flatMap((pull) => (pull.lines === null || pull.lines === 0 ? [] : [pull.lines])).sort((a, b) => a - b);
    if (lines.length < SMALLEST_SAMPLE) return null;
    return { small: quantileOf(lines, 1 / 3), medium: quantileOf(lines, 2 / 3), measured: lines.length };
}

export function sized(pull: Pull, sizes: Sizes | null): Pull {
    if (sizes === null || pull.lines === null || pull.lines === 0) return pull;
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
    const inPeriod = measured.filter((item) => time(item.at) >= frame.since);
    const { garden } = frame;
    const aggregated = (last: readonly { value: number }[]) => aggregate(last.map((item) => item.value));
    const points = rolling(measured, frame.since, frame.now, aggregated);
    const atGarden = garden === null ? points[0] : rolling(measured, time(garden), time(garden), aggregated)[0];
    const before = garden === null ? measured.length : measured.filter((item) => item.at < garden).length;
    return figure(
        unit,
        points.at(-1)?.value ?? null,
        atGarden?.value ?? null,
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
            rounds: pullFigure(all, (pull) => pull.shipRounds, middle, "rounds", frame),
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
        minutes: pullFigure(pulls, (pull) => pull.minutes[kind] ?? null, middle, "min", frame),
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
    const counted = pulls.filter((pull) => pull.shipRounds !== null);
    const steps = [...new Set(counted.flatMap((pull) => Object.keys(pull.redSteps)))].sort();
    return {
        since: first?.at ?? null,
        leftOut: first === undefined ? gates.length : gates.filter((run) => run.at < first.at).length,
        withoutReason: first === undefined ? 0 : gates.filter((run) => run.at >= first.at && run.reason === undefined).length,
        rows: AGAIN.map((reason) => ({
            reason,
            rounds: pullFigure(counted, (pull) => pull.rounds[reason] ?? null, mean, "rounds", frame),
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
    inPeriod: number;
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
    const timed = pulls.filter((pull) => pull.timed);
    const inPeriod = events.filter((event) => time(event.at) >= frame.since);
    const recorded = stopsOf(inPeriod);
    const names = [...new Set(recorded.map((stop) => stop.asked))].sort();
    return {
        rows: names
            .map((name) => {
                const own = recorded.filter((stop) => stop.asked === name);
                return {
                    asked: name,
                    stops: pullFigure(timed, (pull) => pull.stops.filter((stop) => stop.asked === name).length, mean, "stops", frame),
                    inPeriod: own.length,
                    fix: fixOf(
                        name,
                        own.some((stop) => stop.ruleOffered),
                        askRules,
                    ),
                };
            })
            .sort((a, b) => b.inPeriod - a.inPeriod || a.asked.localeCompare(b.asked)),
        leftOut: inPeriod.filter((event) => event.event === "PermissionRequest").length - recorded.length,
    };
}

interface ParallelRow {
    level: string;
    runs: number;
    slower: number | null;
    work: number | null;
}

export interface Parallel {
    step: string | null;
    rows: ParallelRow[];
}

interface Sample {
    step: string;
    workload: string;
    seconds: number;
    level: number;
}

const onKnownMachine = (run: RunRecord): boolean => run.cloud !== true || run.machine !== undefined;

const onOneMachine = (a: RunRecord, b: RunRecord): boolean => a.cloud === b.cloud && a.machine === b.machine;

function samplesOf(inPeriod: readonly RunRecord[], local: readonly RunRecord[]): Sample[] {
    return inPeriod.flatMap((run) => {
        const level = Math.min(
            1 +
                local.filter(
                    (other) => other !== run && onOneMachine(run, other) && startOf(other) < time(run.at) && time(other.at) > startOf(run),
                ).length,
            PARALLEL_LEVELS.length,
        );
        return run.steps.flatMap((step) =>
            step.verdict === "pass" && step.tests !== undefined && step.tests > 0
                ? [{ step: step.id, workload: `${run.mode}\n${String(step.tests)}`, seconds: step.seconds, level }]
                : [],
        );
    });
}

function slowestStep(samples: readonly Sample[]): string | null {
    const steps = [...new Set(samples.map((sample) => sample.step))];
    const ranked = steps
        .map((id) => ({ id, seconds: samples.filter((sample) => sample.step === id).map((sample) => sample.seconds) }))
        .filter((one) => one.seconds.length >= SMALLEST_SAMPLE)
        .map((one) => ({ id: one.id, median: middle(one.seconds) }))
        .sort((a, b) => b.median - a.median || a.id.localeCompare(b.id));
    return ranked[0]?.id ?? null;
}

export function parallel(runs: readonly RunRecord[], frame: Frame): Parallel {
    const local = runs.filter(onKnownMachine);
    const all = samplesOf(
        local.filter((run) => time(run.at) >= frame.since),
        local,
    );
    const step = slowestStep(all);
    const own = all.filter((sample) => sample.step === step);
    const alone = new Map<string, number>();
    for (const workload of new Set(own.map((sample) => sample.workload))) {
        const seconds = own.filter((sample) => sample.workload === workload && sample.level === 1).map((sample) => sample.seconds);
        if (seconds.length >= SMALLEST_SAMPLE) alone.set(workload, middle(seconds));
    }
    const rows = PARALLEL_LEVELS.map((level) => {
        const ratios = own.flatMap((sample) => {
            const base = alone.get(sample.workload);
            return sample.level !== level || base === undefined || base === 0 ? [] : [sample.seconds / base];
        });
        const slower = ratios.length < SMALLEST_SAMPLE ? null : middle(ratios);
        return {
            level: level === PARALLEL_LEVELS.length ? `${level} or more` : String(level),
            runs: ratios.length,
            slower,
            work: slower === null || slower === 0 ? null : level / slower,
        };
    });
    const compared = rows.some((row, index) => index > 0 && row.work !== null);
    return compared ? { step, rows } : { step: null, rows: [] };
}
