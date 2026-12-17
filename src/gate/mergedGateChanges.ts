import type { MergedView } from "./findings.ts";

const GATE_CHANGES_HEADING = "## Gate changes";

export interface GateChange {
    pull: number;
    mergedAt: string;
    files: string[];
    reason: string | null;
}

function sectionStart(lines: string[]): number {
    return lines.findIndex((line) => line.trim() === GATE_CHANGES_HEADING);
}

export function hasGateChanges(body: string): boolean {
    return sectionStart(body.split(/\r?\n/)) >= 0;
}

export function gateChangeReason(body: string): string | null {
    const lines = body.split(/\r?\n/);
    const start = sectionStart(lines);
    if (start < 0) return null;
    const end = lines.findIndex((line, index) => index > start && line.startsWith("#"));
    const text = lines
        .slice(start + 1, end < 0 ? undefined : end)
        .join("\n")
        .trim();
    return text === "" ? null : text;
}

export function gateChangesOf(view: MergedView, since: Date, isGate: (file: string) => boolean): GateChange[] {
    const first = Math.min(...view.pulls.flatMap((pull) => (pull.gateSection ? [Date.parse(pull.mergedAt)] : [])));
    return view.pulls
        .filter((pull) => Date.parse(pull.mergedAt) >= Math.max(since.getTime(), first))
        .map((pull) => ({ pull: pull.number, mergedAt: pull.mergedAt, files: pull.files.filter(isGate), reason: pull.gateReason }))
        .filter((change) => change.files.length > 0)
        .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.pull - b.pull);
}
