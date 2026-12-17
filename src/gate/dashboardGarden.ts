import type { Pull } from "./dashboardSpeed.ts";
import { SMALLEST_SAMPLE } from "./trend.ts";

const GARDEN_BRANCH = "chore/garden-";
const NO_GARDEN_COST = 1;

export interface GardenSum {
    excessPulls: number;
    costPulls: number;
    countedPulls: number[];
    gardenPulls: number[];
}

const isGarden = (pull: Pull): boolean => pull.branch.startsWith(GARDEN_BRANCH);
const mean = (pulls: readonly Pull[]): number => pulls.reduce((sum, pull) => sum + (pull.workMs ?? 0), 0) / pulls.length;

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

export function gardenSum(pulls: readonly Pull[], garden: string | null, previous: string | null): GardenSum {
    const measured = pulls.filter((pull) => pull.workMs !== null && pull.kind !== null);
    const work = measured.filter((pull) => !isGarden(pull));
    const before = garden === null ? [] : work.filter((pull) => pull.mergedAt < garden);
    const after = garden === null ? work : work.filter((pull) => pull.mergedAt >= garden);
    const counted = after.flatMap((pull) => {
        const usualWork = reference(pull, before, after, garden);
        return usualWork === null || usualWork === 0 ? [] : [{ number: pull.number, ratio: (pull.workMs ?? 0) / usualWork - 1 }];
    });
    const gardenPulls = garden === null ? [] : measured.filter((pull) => isGarden(pull) && (previous === null || pull.mergedAt > previous));
    const refactor = usual([
        before.filter((pull) => pull.kind === "refactor" && pull.size === "medium"),
        before.filter((pull) => pull.kind === "refactor"),
        before,
    ]);
    return {
        excessPulls: counted.reduce((sum, one) => sum + one.ratio, 0),
        costPulls:
            garden === null || refactor === null || refactor === 0 || gardenPulls.length === 0
                ? NO_GARDEN_COST
                : gardenPulls.reduce((sum, pull) => sum + (pull.workMs ?? 0) / refactor, 0),
        countedPulls: counted.map((one) => one.number),
        gardenPulls: gardenPulls.map((pull) => pull.number),
    };
}
