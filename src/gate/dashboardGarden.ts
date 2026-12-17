import type { MergedPull, Pull } from "./dashboardSpeed.ts";
import { SMALLEST_SAMPLE } from "./trend.ts";

const GARDEN_BRANCH = "chore/garden-";
const GARDEN_DAY = /^chore\/garden-(\d{4}-\d{2}-\d{2})/;
const NO_GARDEN_COST = 1;

export interface GardenView {
    from: string;
    at: string;
    pulls: number[];
}

interface CountedPull {
    number: number;
    kind: Pull["kind"];
    size: Pull["size"];
    environment?: "laptop" | "cloud" | "ci";
    workMs: number;
    usualMs: number;
    adds: number;
}

export interface GardenSum {
    excessPulls: number;
    costPulls: number;
    calledByPulls: number | null;
    countedPulls: CountedPull[];
    gardenPulls: number[];
}

export const isGardenBranch = (branch: string): boolean => branch.startsWith(GARDEN_BRANCH);
const isGarden = (pull: Pull): boolean => isGardenBranch(pull.branch);
const mean = (pulls: readonly Pull[]): number => pulls.reduce((sum, pull) => sum + (pull.workMs ?? 0), 0) / pulls.length;

export function gardensOf(merged: readonly MergedPull[]): GardenView[] {
    const runs = new Map<string, MergedPull[]>();
    for (const pull of merged.filter((one) => isGardenBranch(one.branch))) {
        const key = GARDEN_DAY.exec(pull.branch)?.[1] ?? pull.branch;
        runs.set(key, [...(runs.get(key) ?? []), pull]);
    }
    return [...runs.values()]
        .map((pulls) => ({
            from: pulls.map((pull) => pull.mergedAt).reduce((a, b) => (a < b ? a : b)),
            at: pulls.map((pull) => pull.mergedAt).reduce((a, b) => (a > b ? a : b)),
            pulls: pulls.map((pull) => pull.number).sort((a, b) => a - b),
        }))
        .sort((a, b) => a.at.localeCompare(b.at));
}

function usual(candidates: readonly (readonly Pull[])[]): number | null {
    const found = candidates.find((pulls) => pulls.length >= SMALLEST_SAMPLE) ?? candidates.findLast((pulls) => pulls.length > 0);
    return found === undefined ? null : mean(found);
}

function reference(pull: Pull, before: readonly Pull[], after: readonly Pull[], garden: string | null): number | null {
    const same = (one: Pull) => one.kind === pull.kind && one.size === pull.size;
    const kind = (one: Pull) => one.kind === pull.kind;
    const justAfter = after.filter(same).slice(0, SMALLEST_SAMPLE);
    if (justAfter.length === SMALLEST_SAMPLE) return mean(justAfter);
    if (garden === null) return usual([after.filter(kind).slice(0, SMALLEST_SAMPLE), after.slice(0, SMALLEST_SAMPLE)]);
    return usual([before.filter(same), before.filter(kind), before]);
}

function excessSince(work: readonly Pull[], garden: string | null): { excess: number; counted: CountedPull[] } {
    const before = garden === null ? [] : work.filter((pull) => pull.mergedAt < garden);
    const after = garden === null ? work : work.filter((pull) => pull.mergedAt >= garden);
    const counted = after.flatMap((pull) => {
        const usualWork = reference(pull, before, after, garden);
        if (usualWork === null || usualWork === 0) return [];
        const workMs = pull.workMs ?? 0;
        return [{ number: pull.number, kind: pull.kind, size: pull.size, workMs, usualMs: usualWork, adds: workMs / usualWork - 1 }];
    });
    return { excess: counted.reduce((sum, one) => sum + one.adds, 0), counted };
}

export function gardenSum(pulls: readonly Pull[], gardens: readonly GardenView[]): GardenSum {
    const measured = pulls.filter((pull) => pull.workMs !== null && pull.kind !== null);
    const work = measured.filter((pull) => !isGarden(pull));
    const last = gardens.at(-1) ?? null;
    const now = excessSince(work, last?.at ?? null);
    if (last === null) {
        return { excessPulls: now.excess, costPulls: NO_GARDEN_COST, calledByPulls: null, countedPulls: now.counted, gardenPulls: [] };
    }
    const own = measured.filter((pull) => isGarden(pull) && last.pulls.includes(pull.number));
    const before = work.filter((pull) => pull.mergedAt < last.at);
    const refactor = usual([
        before.filter((pull) => pull.kind === "refactor" && pull.size === "medium"),
        before.filter((pull) => pull.kind === "refactor"),
        before,
    ]);
    return {
        excessPulls: now.excess,
        costPulls:
            refactor === null || refactor === 0 || own.length === 0
                ? NO_GARDEN_COST
                : own.reduce((sum, pull) => sum + (pull.workMs ?? 0) / refactor, 0),
        calledByPulls: excessSince(
            work.filter((pull) => pull.mergedAt < last.from),
            gardens.at(-2)?.at ?? null,
        ).excess,
        countedPulls: now.counted,
        gardenPulls: own.map((pull) => pull.number),
    };
}
