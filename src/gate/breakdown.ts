import type { RunRecord } from "./history.ts";
import { GUARDS_STEP } from "./plan.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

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
