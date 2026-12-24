import type { MergedPull } from "./dashboardSpeed.ts";

const GARDEN_BRANCH = "chore/garden-";
const GARDEN_DAY = /^chore\/garden-(\d{4}-\d{2}-\d{2})/;
const GARDEN_TITLE = "Garden:";
const PULLS_BETWEEN_GARDENS = 50;

export interface GardenView {
    from: string;
    at: string;
    pulls: number[];
}

export interface GardenDue {
    due: boolean;
    since: string | null;
    mergedPulls: number[];
    every: number;
}

export const isGardenPull = (branch: string, title: string): boolean => branch.startsWith(GARDEN_BRANCH) || title.startsWith(GARDEN_TITLE);

export function gardensOf(merged: readonly MergedPull[]): GardenView[] {
    const runs = new Map<string, MergedPull[]>();
    for (const pull of merged.filter((one) => one.garden)) {
        const key = GARDEN_DAY.exec(pull.branch)?.[1] ?? pull.mergedAt.slice(0, 10);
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

export function gardenDue(merged: readonly MergedPull[], gardens: readonly GardenView[]): GardenDue {
    const since = gardens.at(-1)?.at ?? null;
    const mergedPulls = merged.filter((pull) => !pull.garden && (since === null || pull.mergedAt > since)).map((pull) => pull.number);
    return { due: mergedPulls.length >= PULLS_BETWEEN_GARDENS, since, mergedPulls, every: PULLS_BETWEEN_GARDENS };
}
