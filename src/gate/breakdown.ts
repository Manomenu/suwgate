import type { RunRecord } from "./history.ts";
import { GUARDS_STEP } from "./plan.ts";
import { summarize } from "./stats.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const BUCKETS = 6;

export interface Stopper {
    kind: "guard" | "step";
    id: string;
    runs: number;
    ci: number;
    last: string;
    branches: string[];
    open: string[];
    tests: string[];
}

export interface BranchSummary {
    branch: string;
    runs: number;
    ci: number;
    red: number;
    lastRed: { at: string; cause: string } | null;
}

export interface TrendPoint {
    now: number | null;
    before: number | null;
    buckets: number[];
}

export interface Trends {
    redShare: TrendPoint;
    quickMedian: TrendPoint;
    overBudget: TrendPoint;
}

export interface DayCount {
    day: string;
    runs: number;
    red: number;
}

export function runsInPeriod(history: readonly RunRecord[], days: number, now: Date): RunRecord[] {
    const since = now.getTime() - days * DAY_MS;
    return history.filter((run) => Date.parse(run.at) >= since);
}

function stoppersOf(run: RunRecord): { kind: Stopper["kind"]; id: string }[] {
    if (run.verdict !== "red") return [];
    const guards = Object.entries(run.guards)
        .filter(([, findings]) => findings > 0)
        .map(([id]) => ({ kind: "guard" as const, id }));
    const steps = run.steps
        .filter((step) => step.verdict === "fail" && !(step.id === GUARDS_STEP && guards.length > 0))
        .map((step) => ({ kind: "step" as const, id: step.id }));
    return [...guards, ...steps];
}

function newestFirst(a: RunRecord, b: RunRecord): number {
    return Date.parse(b.at) - Date.parse(a.at);
}

function ran(run: RunRecord, stopper: { kind: Stopper["kind"]; id: string }): boolean {
    if (isRedIn(run, stopper)) return true;
    if (stopper.kind === "guard") return run.ran.includes(stopper.id);
    return run.steps.some((record) => record.id === stopper.id && record.verdict !== "skip");
}

function isRedIn(run: RunRecord, stopper: { kind: Stopper["kind"]; id: string }): boolean {
    return stoppersOf(run).some((other) => other.kind === stopper.kind && other.id === stopper.id);
}

function stillRedOn(runs: readonly RunRecord[], stopper: Stopper): string[] {
    return stopper.branches.filter((branch) => {
        const newest = runs.find((run) => run.branch === branch && ran(run, stopper));
        return newest !== undefined && isRedIn(newest, stopper);
    });
}

export function stoppers(history: readonly RunRecord[], days: number, now: Date): Stopper[] {
    const found = new Map<string, Stopper>();
    const runs = runsInPeriod(history, days, now).toSorted(newestFirst);
    for (const run of runs) {
        for (const { kind, id } of stoppersOf(run)) {
            const key = `${kind}:${id}`;
            const own = found.get(key);
            if (own === undefined) {
                const tests = kind === "step" ? (run.steps.find((step) => step.id === id)?.failed ?? []) : [];
                found.set(key, { kind, id, runs: 1, ci: run.ci ? 1 : 0, last: run.at, branches: [run.branch], open: [], tests });
            } else {
                own.runs += 1;
                if (run.ci) own.ci += 1;
                if (!own.branches.includes(run.branch)) own.branches.push(run.branch);
            }
        }
    }
    for (const stopper of found.values()) stopper.open = stillRedOn(runs, stopper);
    return [...found.values()].sort((a, b) => Date.parse(b.last) - Date.parse(a.last) || b.runs - a.runs || a.id.localeCompare(b.id));
}

export function causeOf(run: RunRecord): string {
    const ids = stoppersOf(run).map((stopper) => stopper.id);
    return ids.length === 0 ? "no cause recorded" : ids.join(", ");
}

export function branches(history: readonly RunRecord[], days: number, now: Date): BranchSummary[] {
    const found = new Map<string, BranchSummary & { lastRedRun: RunRecord | null }>();
    for (const run of runsInPeriod(history, days, now)) {
        const own = found.get(run.branch) ?? { branch: run.branch, runs: 0, ci: 0, red: 0, lastRed: null, lastRedRun: null };
        own.runs += 1;
        if (run.ci) own.ci += 1;
        if (run.verdict === "red") {
            own.red += 1;
            if (own.lastRedRun === null || newestFirst(own.lastRedRun, run) > 0) own.lastRedRun = run;
        }
        found.set(run.branch, own);
    }
    return [...found.values()]
        .map(({ lastRedRun, ...own }) => ({
            ...own,
            lastRed: lastRedRun === null ? null : { at: lastRedRun.at, cause: causeOf(lastRedRun) },
        }))
        .sort(
            (a, b) =>
                Date.parse(b.lastRed?.at ?? "1970-01-01") - Date.parse(a.lastRed?.at ?? "1970-01-01") ||
                b.runs - a.runs ||
                a.branch.localeCompare(b.branch),
        );
}

function between(history: readonly RunRecord[], from: number, to: number): RunRecord[] {
    return history.filter((run) => Date.parse(run.at) >= from && Date.parse(run.at) < to);
}

function measures(window: readonly RunRecord[], end: number) {
    const stats = summarize(
        window.filter((run) => run.mode !== "step"),
        Number.POSITIVE_INFINITY,
        new Date(end),
    );
    const red = Object.values(stats.modes).reduce((total, mode) => total + mode.red, 0);
    return {
        redShare: stats.runs === 0 ? null : Math.round((red / stats.runs) * 100),
        quickMedian: stats.quick?.medianSeconds ?? null,
        overBudget: stats.quick?.overBudget ?? 0,
    };
}

export function trends(history: readonly RunRecord[], days: number, now: Date): Trends {
    const length = days * DAY_MS;
    const end = now.getTime();
    const start = end - length;
    const current = measures(between(history, start, Number.POSITIVE_INFINITY), end);
    const before = measures(between(history, start - length, start), start);
    const slices = Array.from({ length: BUCKETS }, (_, index) => {
        const from = start + (length / BUCKETS) * index;
        const to = start + (length / BUCKETS) * (index + 1);
        return measures(between(history, from, index === BUCKETS - 1 ? Number.POSITIVE_INFINITY : to), to);
    });
    const point = (key: keyof typeof current): TrendPoint => ({
        now: current[key],
        before: before[key],
        buckets: slices.map((slice) => slice[key] ?? 0),
    });
    return { redShare: point("redShare"), quickMedian: point("quickMedian"), overBudget: point("overBudget") };
}

export function runsPerDay(history: readonly RunRecord[], days: number, now: Date): DayCount[] {
    const found = new Map<string, DayCount>();
    for (const run of runsInPeriod(history, days, now).toSorted(newestFirst)) {
        const day = new Date(run.at).toISOString().slice(0, 10);
        const own = found.get(day) ?? { day, runs: 0, red: 0 };
        own.runs += 1;
        if (run.verdict === "red") own.red += 1;
        found.set(day, own);
    }
    return [...found.values()];
}
