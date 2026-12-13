import type { Point } from "./dashboard.ts";

const WIDTH = 820;
const HEIGHT = 200;
const LEFT = 56;
const RIGHT = 12;
const TOP = 12;
const BOTTOM = 28;
const LABELS = 6;
const MARKER_LABEL = 60;
const TICK_CHARACTER = 6.5;

export interface Series {
    label: string;
    points: readonly Point[];
}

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

function niceTop(value: number): number {
    if (value <= 0) return 1;
    const step = 10 ** Math.floor(Math.log10(value));
    return [1, 2, 5, 10].map((factor) => factor * step).find((top) => top >= value) ?? value;
}

function scaleOf(seconds: number): { unit: string; size: number } {
    if (seconds < 120) return { unit: "s", size: 1 };
    if (seconds < 7200) return { unit: "min", size: 60 };
    return { unit: "h", size: 3600 };
}

function anchorOf(index: number, count: number): string {
    if (count === 1) return "middle";
    if (index === 0) return "start";
    return index === count - 1 ? "end" : "middle";
}

function firstWithData(series: readonly Series[]): number {
    const lengths = series.map((one) => one.points.findIndex((point) => point.count > 0)).filter((index) => index >= 0);
    return lengths.length === 0 ? 0 : Math.min(...lengths);
}

function segments(points: readonly { x: number; y: number | null }[]): string[] {
    const runs: string[][] = [[]];
    for (const point of points) {
        if (point.y === null) runs.push([]);
        else runs.at(-1)?.push(`${point.x.toFixed(1)},${point.y.toFixed(1)}`);
    }
    return runs.filter((run) => run.length > 0).map((run) => run.join(" "));
}

export function lineChart(title: string, all: readonly Series[], labelOf: (at: string) => string, markers: readonly Marker[] = []): string {
    const from = firstWithData(all);
    const series = all.map((one) => ({ label: one.label, points: one.points.slice(from) }));
    const axis = series[0]?.points ?? [];
    const count = axis.length;
    const values = series.flatMap((one) => one.points.flatMap((point) => (point.medianSeconds === null ? [] : [point.medianSeconds])));
    if (count === 0 || values.length === 0) return `<p class="empty">${escapeHtml(title)}: no point with at least five samples yet.</p>`;
    const scale = scaleOf(Math.max(...values));
    const top = niceTop(Math.max(...values) / scale.size) * scale.size;
    const plotWidth = WIDTH - LEFT - RIGHT;
    const plotHeight = HEIGHT - TOP - BOTTOM;
    const x = (index: number): number => LEFT + (count === 1 ? plotWidth / 2 : (index / (count - 1)) * plotWidth);
    const y = (value: number): number => TOP + plotHeight - (value / top) * plotHeight;
    const start = Date.parse(axis[0]?.at ?? "");
    const step = count > 1 ? Date.parse(axis[1]?.at ?? "") - start : 1;
    const ticks = String(top / scale.size).startsWith("2") ? 4 : 5;
    const grid = Array.from({ length: ticks + 1 }, (_, index) => {
        const value = (top / ticks) * index;
        return `<line class="grid" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}"/><text class="tick" x="${LEFT - 6}" y="${(y(value) + 4).toFixed(1)}" text-anchor="end">${escapeHtml(`${Number((value / scale.size).toFixed(1))} ${scale.unit}`)}</text>`;
    }).join("");
    const every = Math.max(1, Math.ceil(count / LABELS));
    const labels = axis
        .map((point, index) =>
            index % every === 0
                ? `<text class="tick" x="${x(index).toFixed(1)}" y="${HEIGHT - 8}" text-anchor="${anchorOf(index, count)}">${escapeHtml(labelOf(point.at))}</text>`
                : "",
        )
        .join("");
    const placed = markers.flatMap((marker) => {
        const index = Math.min((Date.parse(marker.at) - start) / step, count - 1);
        if (index < 0 || Date.parse(marker.at) >= start + count * step) return [];
        return [{ at: LEFT + (count === 1 ? plotWidth / 2 : (index / (count - 1)) * plotWidth), label: marker.label }];
    });
    const named = placed.reduce<{ at: number; label: string }[]>((all, marker) => {
        const previous = all.at(-1);
        if (previous !== undefined && marker.at - previous.at < MARKER_LABEL) previous.label = `${previous.label}, ${marker.label}`;
        else all.push({ ...marker });
        return all;
    }, []);
    const marks = `${placed
        .map(
            (marker) =>
                `<line class="marker" x1="${marker.at.toFixed(1)}" x2="${marker.at.toFixed(1)}" y1="${TOP}" y2="${TOP + plotHeight}"/>`,
        )
        .join("")}${named
        .map((marker) => {
            const nearEnd = marker.at + 4 + marker.label.length * TICK_CHARACTER > WIDTH - RIGHT;
            return `<text class="tick" x="${(nearEnd ? marker.at - 4 : marker.at + 4).toFixed(1)}" y="${TOP + 10}" text-anchor="${nearEnd ? "end" : "start"}">${escapeHtml(marker.label)}</text>`;
        })
        .join("")}`;
    const lines = series
        .map((one, index) => {
            const placed = one.points.map((point, at) => ({ x: x(at), y: point.medianSeconds === null ? null : y(point.medianSeconds) }));
            const dots = one.points
                .map((point, at) =>
                    point.medianSeconds === null
                        ? ""
                        : `<circle class="s${index}" cx="${x(at).toFixed(1)}" cy="${y(point.medianSeconds).toFixed(1)}" r="3"><title>${escapeHtml(`${one.label}, ${labelOf(point.at)}: ${duration(point.medianSeconds)}, n=${point.count}`)}</title></circle>`,
                )
                .join("");
            return `${segments(placed)
                .map((points) => `<polyline class="s${index}" points="${points}"/>`)
                .join("")}${dots}`;
        })
        .join("");
    const legend =
        series.length < 2
            ? ""
            : `<p class="legend">${series.map((one, index) => `<span class="key s${index}">${escapeHtml(one.label)}</span>`).join("")}</p>`;
    const gap = series.some((one) => one.points.some((point) => point.medianSeconds === null))
        ? " · a gap has fewer than five samples"
        : "";
    return `<figure class="chart"><figcaption>${escapeHtml(title + gap)}</figcaption><svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeHtml(title)}">${grid}${marks}${lines}${labels}</svg>${legend}</figure>`;
}
