import { channelAt, FIT_AFTER, FIT_BEFORE, type Figure, type Trend, type TrendPoint, type Unit } from "./trend.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SPARK_WIDTH = 120;
const SPARK_HEIGHT = 26;
const FEW_TEXT = 46;
const WIDTH = 820;
const HEIGHT = 220;
const LEFT = 56;
const RIGHT = 16;
const TOP = 16;
const BOTTOM = 28;
const LABELS = 6;
const MARKER_GAP = 8;
const TICK_CHARACTER = 6.5;

const DAILY: ReadonlySet<Unit> = new Set(["%", "files", "pairs", "items"]);

export interface Marker {
    at: string;
    label: string;
}

export function escapeHtml(value: string | number): string {
    return String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function duration(seconds: number): string {
    if (seconds < 90) return `${Math.round(seconds)} s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 90) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function day(iso: string): string {
    const date = new Date(iso);
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()] ?? ""}`;
}

const trim = (value: number, digits: number): string => String(Number(value.toFixed(digits)));

export function valueText(value: number, unit: Unit): string {
    switch (unit) {
        case "min":
            return duration(value * 60);
        case "%":
            return `${trim(value, value < 10 ? 1 : 0)}%`;
        case "files":
            return `${Math.round(value)} ${Math.round(value) === 1 ? "file" : "files"}`;
        case "rounds":
        case "stops":
            return trim(value, 2);
        default:
            return trim(value, 1);
    }
}

export function changeText(figure: Figure): string | null {
    const { change, value, unit } = figure;
    if (change === null || value === null) return null;
    if (unit === "min" || unit === "files") {
        const before = value - change;
        if (before <= 0) return null;
        const percent = Math.round((change / before) * 100);
        return percent === 0 ? null : `${percent > 0 ? "▲" : "▼"} ${Math.abs(percent)}%`;
    }
    if (unit === "%") {
        const points = Number(change.toFixed(1));
        return points === 0 ? null : `${points > 0 ? "▲" : "▼"} ${Math.abs(points)} pp`;
    }
    const counted = Number(change.toFixed(unit === "rounds" || unit === "stops" ? 2 : 0));
    return counted === 0 ? null : `${counted > 0 ? "+" : "−"}${Math.abs(counted)}`;
}

interface Scale {
    x: (at: string) => number;
    y: (value: number) => number;
}

function scaleOf(
    points: readonly TrendPoint[],
    trend: Trend,
    box: { left: number; right: number; top: number; bottom: number },
    floor: number | null,
) {
    const times = points.map((point) => Date.parse(point.at));
    const start = Math.min(...times);
    const end = Math.max(...times);
    const last = points.at(-1);
    const band =
        trend.channel === null || last === undefined
            ? []
            : [channelAt(trend.channel, last.at), channelAt(trend.channel, points[0]?.at ?? last.at)];
    const values = [...points.map((point) => point.value), ...band.flatMap((one) => [one.low, one.high])];
    const top = Math.max(...values);
    const bottom = floor ?? Math.min(...values);
    const span = top - bottom || Math.abs(top) || 1;
    const scale: Scale = {
        x: (at) =>
            box.left + (end === start ? (box.right - box.left) / 2 : ((Date.parse(at) - start) / (end - start)) * (box.right - box.left)),
        y: (value) => box.bottom - ((value - bottom) / span) * (box.bottom - box.top),
    };
    return { scale, start, end, top, bottom: bottom };
}

const pointsOf = (scale: Scale, points: readonly TrendPoint[]): string =>
    points.map((point) => `${scale.x(point.at).toFixed(1)},${scale.y(point.value).toFixed(1)}`).join(" ");

function bandOf(scale: Scale, trend: Trend, from: string, to: string): string {
    if (trend.channel === null) return "";
    const a = channelAt(trend.channel, from);
    const b = channelAt(trend.channel, to);
    const corners = [
        [from, a.high],
        [to, b.high],
        [to, b.low],
        [from, a.low],
    ] as const;
    return `<polygon class="band" points="${corners.map(([at, value]) => `${scale.x(at).toFixed(1)},${scale.y(value).toFixed(1)}`).join(" ")}"/>`;
}

function carriedOn(scale: Scale, trend: Trend, garden: string | null, to: string): string {
    if (trend.channel === null || garden === null) return "";
    const a = channelAt(trend.channel, garden).trend;
    const b = channelAt(trend.channel, to).trend;
    return `<line class="carried" x1="${scale.x(garden).toFixed(1)}" y1="${scale.y(a).toFixed(1)}" x2="${scale.x(to).toFixed(1)}" y2="${scale.y(b).toFixed(1)}"/>`;
}

export function spark(figure: Figure, garden: string | null, gardens: readonly string[]): string {
    const { points } = figure.trend;
    const last = points.at(-1);
    const first = points[0];
    const box = { left: 2, right: SPARK_WIDTH - 4, top: 3, bottom: SPARK_HEIGHT - 3 };
    if (last === undefined || first === undefined)
        return `<svg class="spark" width="${SPARK_WIDTH}" height="${SPARK_HEIGHT}" viewBox="0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}" role="img" aria-label="no points yet"></svg>`;
    const pulls = figure.trend.before + figure.trend.after;
    if (figure.trend.channel === null) {
        const flat = figure.trend.before >= FIT_BEFORE && figure.trend.after >= FIT_AFTER;
        const { scale } = scaleOf(points, figure.trend, flat ? box : { ...box, left: FEW_TEXT }, null);
        const label = flat
            ? `aria-label="no trend: every point before the garden is the same"><polyline class="few" points="${pointsOf(scale, points)}"/>`
            : `aria-label="too few for a trend"><polyline class="few" points="${pointsOf(scale, points)}"/><text class="few" x="2" y="${SPARK_HEIGHT / 2 + 3}">${pulls} ${DAILY.has(figure.unit) ? "days" : "PRs"}</text>`;
        return `<svg class="spark" width="${SPARK_WIDTH}" height="${SPARK_HEIGHT}" viewBox="0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}" role="img" ${label}</svg>`;
    }
    const { scale, start, end } = scaleOf(points, figure.trend, box, null);
    const ticks = gardens
        .filter((at) => Date.parse(at) >= start && Date.parse(at) <= end)
        .map((at) => `<line class="tick" x1="${scale.x(at).toFixed(1)}" x2="${scale.x(at).toFixed(1)}" y1="1" y2="${SPARK_HEIGHT - 1}"/>`)
        .join("");
    const tone = figure.trend.off ?? "flat";
    return `<svg class="spark" width="${SPARK_WIDTH}" height="${SPARK_HEIGHT}" viewBox="0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}" role="img" aria-label="trend"${figure.trend.off === null ? "" : ` data-off="${figure.trend.off}"`}>${bandOf(scale, figure.trend, first.at, last.at)}${ticks}${carriedOn(scale, figure.trend, garden, last.at)}<polyline class="line" points="${pointsOf(scale, points)}"/><circle class="dot ${tone}" cx="${scale.x(last.at).toFixed(1)}" cy="${scale.y(last.value).toFixed(1)}" r="2.8"/></svg>`;
}

function niceTop(value: number): number {
    if (value <= 0) return 1;
    const step = 10 ** Math.floor(Math.log10(value));
    return [1, 2, 5, 10].map((factor) => factor * step).find((top) => top >= value) ?? value;
}

export function bigChart(figure: Figure, title: string, garden: string | null, markers: readonly Marker[]): string {
    const { points } = figure.trend;
    const first = points[0];
    const last = points.at(-1);
    if (first === undefined || last === undefined) return "";
    const box = { left: LEFT, right: WIDTH - RIGHT, top: TOP, bottom: HEIGHT - BOTTOM };
    const found = scaleOf(points, figure.trend, box, 0);
    const top = niceTop(found.top);
    const span = top;
    const scale: Scale = { x: found.scale.x, y: (value) => box.bottom - (value / span) * (box.bottom - box.top) };
    const ticks = 4;
    const grid = Array.from({ length: ticks + 1 }, (_, index) => {
        const value = (top / ticks) * index;
        const y = scale.y(value).toFixed(1);
        return `<line class="grid" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y}" y2="${y}"/><text class="label" x="${LEFT - 6}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end">${escapeHtml(valueText(value, figure.unit))}</text>`;
    }).join("");
    const every = Math.max(1, Math.ceil(points.length / LABELS));
    const labels = points
        .map((point, index) =>
            index % every === 0
                ? `<text class="label" x="${scale.x(point.at).toFixed(1)}" y="${HEIGHT - 8}" text-anchor="middle">${escapeHtml(day(point.at))}</text>`
                : "",
        )
        .join("");
    const inside = markers.filter((marker) => marker.at >= first.at && marker.at <= last.at);
    let freeFrom = Number.NEGATIVE_INFINITY;
    const marks = inside
        .map((marker) => {
            const x = scale.x(marker.at);
            const width = 4 + marker.label.length * TICK_CHARACTER;
            const nearEnd = x + width > WIDTH - RIGHT;
            const named = (nearEnd ? x - width : x) >= freeFrom;
            if (named) freeFrom = Math.max(x, nearEnd ? x : x + width) + MARKER_GAP;
            const text = named
                ? `<text class="label" x="${(nearEnd ? x - 4 : x + 4).toFixed(1)}" y="${TOP - 4}" text-anchor="${nearEnd ? "end" : "start"}">${escapeHtml(marker.label)}</text>`
                : "";
            return `<line class="marker" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${TOP}" y2="${box.bottom}"/>${text}`;
        })
        .join("");
    const dots = points
        .map(
            (point) =>
                `<circle class="point" cx="${scale.x(point.at).toFixed(1)}" cy="${scale.y(point.value).toFixed(1)}" r="2.5"><title>${escapeHtml(`${day(point.at)}: ${valueText(point.value, figure.unit)}`)}</title></circle>`,
        )
        .join("");
    const broke =
        figure.trend.off === "worse"
            ? `<circle class="broke" cx="${scale.x(last.at).toFixed(1)}" cy="${scale.y(last.value).toFixed(1)}" r="7"/>`
            : "";
    const few = figure.trend.channel === null ? " few" : "";
    return `<svg class="chart" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeHtml(title)}">${bandOf(scale, figure.trend, first.at, last.at)}${grid}${marks}${carriedOn(scale, figure.trend, garden, last.at)}<polyline class="line${few}" points="${pointsOf(scale, points)}"/>${dots}${broke}${labels}</svg>`;
}

function sumScale(sums: readonly number[], low: number, high: number, box: { left: number; right: number; top: number; bottom: number }) {
    const span = high - low || 1;
    return {
        x: (index: number) =>
            sums.length === 1 ? (box.left + box.right) / 2 : box.left + (index / (sums.length - 1)) * (box.right - box.left),
        y: (value: number) => box.bottom - ((value - low) / span) * (box.bottom - box.top),
    };
}

const sumPoints = (sums: readonly number[], scale: { x: (index: number) => number; y: (value: number) => number }): string =>
    sums.map((value, index) => `${scale.x(index).toFixed(1)},${scale.y(value).toFixed(1)}`).join(" ");

export function sumSpark(sums: readonly number[], threshold: number): string {
    const last = sums.at(-1);
    const empty = `<svg class="spark" width="${SPARK_WIDTH}" height="${SPARK_HEIGHT}" viewBox="0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}" role="img" aria-label="no pull request counted yet"></svg>`;
    if (last === undefined) return empty;
    const box = { left: 2, right: SPARK_WIDTH - 4, top: 3, bottom: SPARK_HEIGHT - 3 };
    const scale = sumScale(sums, Math.min(0, ...sums), Math.max(threshold, ...sums), box);
    const y = scale.y(threshold).toFixed(1);
    return `<svg class="spark" width="${SPARK_WIDTH}" height="${SPARK_HEIGHT}" viewBox="0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}" role="img" aria-label="sum toward garden"><line class="threshold" x1="${box.left}" x2="${box.right}" y1="${y}" y2="${y}"/><polyline class="line" points="${sumPoints(sums, scale)}"/><circle class="dot flat" cx="${scale.x(sums.length - 1).toFixed(1)}" cy="${scale.y(last).toFixed(1)}" r="2.8"/></svg>`;
}

export function sumChart(sums: readonly number[], threshold: number, label: string, title: string): string {
    if (sums.length === 0) return "";
    const box = { left: LEFT, right: WIDTH - RIGHT, top: TOP, bottom: HEIGHT - BOTTOM };
    const highest = Math.max(threshold, ...sums);
    const lowest = Math.min(0, ...sums);
    const step = niceTop((highest - lowest) / LABELS);
    const low = Math.floor(lowest / step) * step;
    const ticks = Math.max(1, Math.ceil((highest - low) / step));
    const scale = sumScale(sums, low, low + ticks * step, box);
    const grid = Array.from({ length: ticks + 1 }, (_, index) => {
        const value = low + step * index;
        const y = scale.y(value).toFixed(1);
        return `<line class="grid" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y}" y2="${y}"/><text class="label" x="${LEFT - 6}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end">${escapeHtml(trim(value, 1))}</text>`;
    }).join("");
    const every = Math.max(1, Math.ceil(sums.length / LABELS));
    const lastIndex = sums.length - 1;
    const labels = sums
        .map((_, index) => index)
        .filter((index) => index === lastIndex || (index % every === 0 && lastIndex - index >= every / 2))
        .map((index) => {
            const anchor = lastIndex === 0 ? "middle" : index === lastIndex ? "end" : index === 0 ? "start" : "middle";
            return `<text class="label" x="${scale.x(index).toFixed(1)}" y="${HEIGHT - 8}" text-anchor="${anchor}">PR ${index + 1}</text>`;
        })
        .join("");
    const y = scale.y(threshold);
    const line = `<line class="threshold" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/><text class="label threshold" x="${WIDTH - RIGHT}" y="${(y - 5).toFixed(1)}" text-anchor="end">${escapeHtml(label)}</text>`;
    const dots = sums
        .map(
            (value, index) =>
                `<circle class="point" cx="${scale.x(index).toFixed(1)}" cy="${scale.y(value).toFixed(1)}" r="2.5"><title>${escapeHtml(`PR ${index + 1}: ${trim(value, 2)}`)}</title></circle>`,
        )
        .join("");
    return `<svg class="chart" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeHtml(title)}">${grid}${line}<polyline class="line" points="${sumPoints(sums, scale)}"/>${dots}${labels}</svg>`;
}
