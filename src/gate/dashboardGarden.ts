import type { MergedPull, Pull } from "./dashboardSpeed.ts";
import type { Environment } from "./history.ts";
import { SMALLEST_SAMPLE } from "./trend.ts";

const GARDEN_BRANCH = "chore/garden-";
const GARDEN_DAY = /^chore\/garden-(\d{4}-\d{2}-\d{2})/;
const FIRST_GARDEN_COST = 1;

export interface GardenView {
    from: string;
    at: string;
    pulls: number[];
}

interface CountedPull {
    number: number;
    environment: Environment;
    kind: Pull["kind"];
    size: Pull["size"];
    workMs: number;
    usualMs: number | null;
    adds: number | null;
}

export interface GardenSum {
    excessPulls: number;
    costPulls: number;
    costMeasured: boolean;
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
    const found = candidates.find((pulls) => pulls.length >= SMALLEST_SAMPLE);
    const value = found === undefined ? 0 : mean(found);
    return value === 0 ? null : value;
}

function reference(pull: Pull, before: readonly Pull[], after: readonly Pull[]): number | null {
    const here = (one: Pull) => one.environment === pull.environment;
    const kind = (one: Pull) => here(one) && one.kind === pull.kind;
    const same = (one: Pull) => kind(one) && one.size === pull.size;
    const justAfter = after.filter(same).slice(0, SMALLEST_SAMPLE);
    if (justAfter.length === SMALLEST_SAMPLE) return usual([justAfter]);
    if (!before.some(here)) return usual([after.filter(kind).slice(0, SMALLEST_SAMPLE)]);
    return usual([before.filter(same), before.filter(kind)]);
}

function excessSince(work: readonly Pull[], garden: string | null): { excess: number; counted: CountedPull[] } {
    const before = garden === null ? [] : work.filter((pull) => pull.mergedAt < garden);
    const after = garden === null ? work : work.filter((pull) => pull.mergedAt >= garden);
    const counted = after.map((pull) => {
        const usualWork = reference(pull, before, after);
        const workMs = pull.workMs ?? 0;
        return {
            number: pull.number,
            environment: pull.environment,
            kind: pull.kind,
            size: pull.size,
            workMs,
            usualMs: usualWork,
            adds: usualWork === null ? null : workMs / usualWork - 1,
        };
    });
    return { excess: counted.reduce((sum, one) => sum + (one.adds ?? 0), 0), counted };
}

export function gardenSum(pulls: readonly Pull[], gardens: readonly GardenView[]): GardenSum {
    const measured = pulls.filter((pull) => pull.workMs !== null && pull.kind !== null);
    const work = measured.filter((pull) => !isGarden(pull));
    const last = gardens.at(-1) ?? null;
    const now = excessSince(work, last?.at ?? null);
    if (last === null) {
        return {
            excessPulls: now.excess,
            costPulls: FIRST_GARDEN_COST,
            costMeasured: false,
            calledByPulls: null,
            countedPulls: now.counted,
            gardenPulls: [],
        };
    }
    const own = pulls.filter((pull) => pull.workMs !== null && isGarden(pull) && last.pulls.includes(pull.number));
    const before = work.filter((pull) => pull.mergedAt < last.at);
    const inPulls = (pull: Pull): number | null => {
        const here = before.filter((one) => one.environment === pull.environment);
        const refactors = here.filter((one) => one.kind === "refactor");
        const refactor = usual([refactors.filter((one) => one.size === "medium"), refactors, here]);
        return refactor === null ? null : (pull.workMs ?? 0) / refactor;
    };
    const costs = own.map(inPulls);
    const unmeasured = own.length < last.pulls.length || costs.includes(null);
    return {
        excessPulls: now.excess,
        costPulls: unmeasured ? FIRST_GARDEN_COST : costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0),
        costMeasured: !unmeasured,
        calledByPulls: excessSince(
            work.filter((pull) => pull.mergedAt < last.from),
            gardens.at(-2)?.at ?? null,
        ).excess,
        countedPulls: now.counted,
        gardenPulls: own.map((pull) => pull.number),
    };
}
