export const SMALLEST_SAMPLE = 5;
export const FIT_BEFORE = 10;
export const FIT_AFTER = 5;
const BAND_LOW = 0.1;
const BAND_HIGH = 0.9;
const DAY_MS = 24 * 60 * 60 * 1000;

export type Unit = "min" | "rounds" | "stops" | "%" | "files" | "pairs" | "findings" | "fixes" | "items";

export interface TrendPoint {
    at: string;
    value: number;
}

export interface Channel {
    from: string;
    slopePerDay: number;
    intercept: number;
    low: number;
    high: number;
}

export interface Trend {
    points: TrendPoint[];
    before: number;
    after: number;
    channel: Channel | null;
    flat: boolean;
    off: "worse" | "better" | null;
}

export interface Figure {
    unit: Unit;
    value: number | null;
    change: number | null;
    samples: number;
    trend: Trend;
}

export function middle(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const half = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? (sorted[half] ?? 0) : ((sorted[half - 1] ?? 0) + (sorted[half] ?? 0)) / 2;
}

function quantile(values: readonly number[], share: number): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.round(share * (sorted.length - 1))] ?? 0;
}

const daysFrom = (from: string, at: string): number => (Date.parse(at) - Date.parse(from)) / DAY_MS;

export function channelAt(channel: Channel, at: string): { trend: number; low: number; high: number } {
    const trend = channel.intercept + channel.slopePerDay * daysFrom(channel.from, at);
    return { trend, low: trend + channel.low, high: trend + channel.high };
}

export function fitChannel(points: readonly TrendPoint[]): Channel | null {
    const first = points[0];
    if (first === undefined || points.length < 2) return null;
    const xs = points.map((point) => daysFrom(first.at, point.at));
    const slopes: number[] = [];
    points.forEach((a, i) =>
        points.forEach((b, j) => {
            const run = (xs[j] ?? 0) - (xs[i] ?? 0);
            if (j > i && run > 0) slopes.push((b.value - a.value) / run);
        }),
    );
    const slopePerDay = slopes.length === 0 ? 0 : middle(slopes);
    const intercept = middle(points.map((point, index) => point.value - slopePerDay * (xs[index] ?? 0)));
    const residuals = points.map((point, index) => point.value - (intercept + slopePerDay * (xs[index] ?? 0)));
    return { from: first.at, slopePerDay, intercept, low: quantile(residuals, BAND_LOW), high: quantile(residuals, BAND_HIGH) };
}

export function trendOf(points: readonly TrendPoint[], garden: string | null, before: number, after: number): Trend {
    const fitted = garden === null ? [] : points.filter((point) => point.at < garden);
    const varies = new Set(fitted.map((point) => point.value)).size > 1;
    const enough = before >= FIT_BEFORE && after >= FIT_AFTER;
    const flat = enough && fitted.length > 0 && !varies;
    const channel = enough && varies ? fitChannel(fitted) : null;
    const last = points.at(-1);
    if (channel === null || last === undefined) return { points: [...points], before, after, channel: null, flat, off: null };
    const band = channelAt(channel, last.at);
    const off = last.value > band.high ? "worse" : last.value < band.low ? "better" : null;
    return { points: [...points], before, after, channel, flat: false, off };
}

export function figure(unit: Unit, value: number | null, reference: number | null, samples: number, trend: Trend): Figure {
    return { unit, value, change: value === null || reference === null ? null : value - reference, samples, trend };
}

function dayStart(at: number): number {
    return at - (at % DAY_MS);
}

export function days(from: number, to: number): number[] {
    const first = dayStart(from);
    return Array.from({ length: Math.floor((dayStart(to) - first) / DAY_MS) + 1 }, (_, index) => first + index * DAY_MS);
}

export function rolling<T extends { at: string }>(
    items: readonly T[],
    from: number,
    to: number,
    measure: (last: readonly T[]) => number | null,
    size = SMALLEST_SAMPLE,
): TrendPoint[] {
    const sorted = items.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return days(from, to).flatMap((day) => {
        const upTo = sorted.filter((item) => Date.parse(item.at) < day + DAY_MS);
        if (upTo.length < size) return [];
        const value = measure(upTo.slice(-size));
        return value === null ? [] : [{ at: new Date(day).toISOString(), value }];
    });
}
