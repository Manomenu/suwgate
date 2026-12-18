import { hiddenCoupling, worstFiles, type Commit, type CoupledPair, type WorstFile } from "./coupling.ts";
import type { Frame, MergedPull, Pull } from "./dashboardSpeed.ts";
import type { FindingsView, ReviewFinding } from "./findings.ts";
import type { RunRecord } from "./history.ts";
import { OTHER_KIND, REVIEW_KINDS } from "./reviewKinds.ts";
import type { RuleException, RuleExceptions } from "./ruleExceptions.ts";
import { tangledWith, type Graph, type MeasuredProfile } from "./structure.ts";
import type { PastDay } from "./structureHistory.ts";
import { days, figure, rolling, trendOf, type Figure, type TrendPoint, type Unit } from "./trend.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const PERCENT = 100;
const MAIN_BRANCH = "master";

export interface CodePart {
    profile: MeasuredProfile;
    graph: Graph;
}

const time = (iso: string): number => Date.parse(iso);
const dayIso = (day: number): string => new Date(day).toISOString();
const endOf = (day: number): string => new Date(day + DAY_MS - 1).toISOString();

function gardenBefore(gardens: readonly string[], at: string): string | null {
    return gardens.findLast((garden) => garden < at) ?? null;
}

function dailyFigure(unit: Unit, points: readonly TrendPoint[], value: number | null, frame: Frame, reference: number | null): Figure {
    const { garden } = frame;
    const before = garden === null ? points.length : points.filter((point) => point.at < garden).length;
    return figure(unit, value, reference, points.length, trendOf(points, garden, before, points.length - before));
}

function atGarden(points: readonly TrendPoint[], garden: string | null): number | null {
    if (garden === null) return points[0]?.value ?? null;
    return points.findLast((point) => point.at < garden)?.value ?? null;
}

export interface StructurePart {
    profile: MeasuredProfile;
    files: number | null;
    reach: Figure;
    tangle: Figure;
    coupling: Figure;
    tangleFiles: string[];
    pairs: CoupledPair[];
    worst: WorstFile[];
}

function measuredByDay(runs: readonly RunRecord[], past: readonly PastDay[], profile: MeasuredProfile, frame: Frame) {
    const onMain = runs
        .filter((run) => run.branch === MAIN_BRANCH && run.structure !== undefined && time(run.at) >= frame.since)
        .toSorted((a, b) => time(a.at) - time(b.at));
    const byDay = new Map<number, { reach: number; tangle: number; files: number; tangleFiles: string[] }>();
    for (const day of past) {
        const part = day.parts.find((one) => one.profile === profile);
        if (part === undefined) continue;
        byDay.set(time(day.at), { reach: part.reach * PERCENT, tangle: part.tangle.length, files: part.files, tangleFiles: part.tangle });
    }
    for (const run of onMain) {
        const part = run.structure?.find((one) => one.profile === profile);
        if (part === undefined) continue;
        const day = time(run.at) - (time(run.at) % DAY_MS);
        byDay.set(day, { reach: part.reach * PERCENT, tangle: part.tangle.length, files: part.files, tangleFiles: part.tangle });
    }
    return [...byDay].sort(([a], [b]) => a - b).map(([day, value]) => ({ at: dayIso(day), ...value }));
}

export function structure(
    runs: readonly RunRecord[],
    code: readonly CodePart[],
    past: readonly PastDay[],
    commits: readonly Commit[],
    gardens: readonly string[],
    frame: Frame,
): StructurePart[] {
    const now = new Date(frame.now).toISOString();
    const profiles = [
        ...new Set([
            ...code.filter((part) => part.graph.size > 0).map((part) => part.profile),
            ...runs.flatMap((run) => run.structure?.map((part) => part.profile) ?? []),
            ...past.flatMap((day) => day.parts.map((part) => part.profile)),
        ]),
    ];
    return profiles.map((profile) => {
        const graph = code.find((part) => part.profile === profile)?.graph ?? new Map<string, string[]>();
        const measured = measuredByDay(runs, past, profile, frame);
        const pastGraphs = new Map(past.map((day) => [time(day.at), day.parts.find((part) => part.profile === profile)?.graph ?? graph]));
        const reachPoints = measured.map((point) => ({ at: point.at, value: point.reach }));
        const tanglePoints = measured.map((point) => ({ at: point.at, value: point.tangle }));
        const couplingPoints = days(frame.since, frame.now).map((day) => ({
            at: dayIso(day),
            value: hiddenCoupling(
                commits,
                pastGraphs.get(day) ?? graph,
                gardenBefore(gardens, endOf(day)) ?? dayIso(frame.since),
                endOf(day),
            ).length,
        }));
        const from = frame.garden ?? dayIso(frame.since);
        const pairs = hiddenCoupling(commits, graph, from, now);
        const last = measured.at(-1);
        return {
            profile,
            files: last?.files ?? null,
            reach: dailyFigure("%", reachPoints, last?.reach ?? null, frame, atGarden(reachPoints, frame.garden)),
            tangle: dailyFigure("files", tanglePoints, last?.tangle ?? null, frame, atGarden(tanglePoints, frame.garden)),
            coupling: dailyFigure(
                "pairs",
                couplingPoints,
                pairs.length,
                frame,
                frame.garden === null ? null : atGarden(couplingPoints, frame.garden),
            ),
            tangleFiles: last?.tangleFiles ?? [],
            pairs,
            worst: worstFiles(commits, graph, from, now, tangledWith(graph), pairs),
        };
    });
}

interface Dated {
    at: string;
}

function countFigure(unit: Unit, items: readonly Dated[], pulls: readonly Dated[], gardens: readonly string[], frame: Frame): Figure {
    const { garden } = frame;
    const since = (from: string | null, to: string | null) =>
        items.filter((item) => (from === null || item.at >= from) && (to === null || item.at < to)).length;
    const previous = garden === null ? null : gardenBefore(gardens, garden);
    const value = since(garden, null);
    const reference = garden === null ? null : since(previous, garden);
    const pullTimes = pulls.map((pull) => time(pull.at));
    const points = rolling(pulls, frame.since, frame.now, (last) => {
        const from = last[0]?.at ?? "";
        const to = last.at(-1)?.at ?? "";
        return items.filter((item) => item.at >= from && item.at <= to).length;
    });
    const before = garden === null ? pullTimes.length : pullTimes.filter((at) => at < time(garden)).length;
    return figure(unit, value, reference, value, trendOf(points, garden, before, pullTimes.length - before));
}

interface FindingRow {
    kind: string;
    count: Figure;
    findings: ReviewFinding[];
}

export interface Findings {
    caught: FindingRow[];
    noise: Figure;
    noisy: ReviewFinding[];
    fresh: Figure;
    freshFixes: number[];
}

export function findings(
    view: FindingsView,
    merged: readonly MergedPull[],
    pulls: readonly Pull[],
    fresh: (pull: Pull, since: string) => boolean,
    gardens: readonly string[],
    firstMeasurement: string,
    frame: Frame,
): Findings {
    const recorded = view.since;
    const dated = view.findings.map((finding) => ({ ...finding, at: finding.mergedAt }));
    const kept = dated.filter((finding) => finding.fixed);
    const left = dated.filter((finding) => !finding.fixed);
    const allDates = merged.map((pull) => ({ at: pull.mergedAt })).sort((a, b) => a.at.localeCompare(b.at));
    const pullDates = allDates.filter((pull) => recorded !== null && pull.at >= recorded);
    const kinds = REVIEW_KINDS.map((kind) => kind.kind).filter((kind) => kept.some((finding) => finding.kind === kind));
    const fixes = pulls
        .filter((pull) => pull.kind === "bug fix" && fresh(pull, gardenBefore(gardens, pull.mergedAt) ?? firstMeasurement))
        .map((pull) => ({ at: pull.mergedAt, number: pull.number }));
    const noise = countFigure("findings", left, pullDates, gardens, frame);
    const undated = ({ at: _at, ...finding }: ReviewFinding & Dated): ReviewFinding => finding;
    return {
        caught: kinds.map((kind) => {
            const own = kept.filter((finding) => finding.kind === kind);
            return {
                kind,
                count: countFigure("findings", own, pullDates, gardens, frame),
                findings: kind === OTHER_KIND ? own.map(undated) : [],
            };
        }),
        noise,
        noisy:
            noise.trend.off === "worse" ? left.filter((finding) => frame.garden === null || finding.at >= frame.garden).map(undated) : [],
        fresh: countFigure("fixes", fixes, allDates, gardens, frame),
        freshFixes: fixes.map((fix) => fix.number),
    };
}

type ExceptionGroup = "workarounds" | "disabledGuards" | "unbackedNumbers" | "unguardedPromises";
const EXCEPTION_GROUPS: readonly ExceptionGroup[] = ["workarounds", "disabledGuards", "unbackedNumbers", "unguardedPromises"];

export interface Exceptions {
    groups: { group: ExceptionGroup; count: Figure | null; items: RuleException[] }[];
}

export function exceptions(found: RuleExceptions, frame: Frame): Exceptions {
    return {
        groups: EXCEPTION_GROUPS.map((group) => {
            const items = found[group];
            if (items === null) return { group, count: null, items: [] };
            const points = days(frame.since, frame.now).map((day) => ({
                at: dayIso(day),
                value: items.filter((item) => time(item.since) <= day + DAY_MS - 1).length,
            }));
            const reference = frame.garden === null ? null : items.filter((item) => time(item.since) <= time(frame.garden ?? "")).length;
            return { group, count: dailyFigure("items", points, items.length, frame, reference), items: [...items] };
        }),
    };
}
