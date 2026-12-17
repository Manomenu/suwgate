import { readFileSync } from "node:fs";

import { firstLine, gh, replace, type Gh } from "./ciHistory.ts";
import { inCommonDir } from "./history.ts";

const CACHE_FILE = "suwgate-gate-changes.json";
const DAY_MS = 24 * 60 * 60 * 1000;
const ALL_PULLS_FROM = "2000-01-01";
const PULL_LIMIT = "100000";
const GATE_CHANGES_HEADING = "## Gate changes";

export interface GateChange {
    pull: number;
    mergedAt: string;
    files: string[];
    reason: string | null;
}

export interface GateChangesView {
    state: "read" | "unavailable";
    reason: string;
    changes: GateChange[];
}

interface CachedPull {
    mergedAt: string;
    section: boolean;
    files: string[];
    reason: string | null;
}

interface Cache {
    syncedTo: string | null;
    pulls: Record<string, CachedPull>;
}

function sectionStart(lines: string[]): number {
    return lines.findIndex((line) => line.trim() === GATE_CHANGES_HEADING);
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

function validDate(value: unknown): string | null {
    return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

function readCache(root: string): Cache {
    const file = inCommonDir(root, CACHE_FILE);
    if (file === null) return { syncedTo: null, pulls: {} };
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as { syncedTo?: unknown; pulls?: unknown };
        const pulls = typeof parsed.pulls === "object" && parsed.pulls !== null ? (parsed.pulls as Cache["pulls"]) : {};
        const current = Object.values(pulls).every((pull) => typeof pull.section === "boolean");
        return current ? { syncedTo: validDate(parsed.syncedTo), pulls } : { syncedTo: null, pulls: {} };
    } catch {
        return { syncedTo: null, pulls: {} };
    }
}

function writeCache(root: string, cache: Cache): void {
    const file = inCommonDir(root, CACHE_FILE);
    if (file === null) return;
    try {
        replace(file, `${JSON.stringify(cache)}\n`);
    } catch {
        return;
    }
}

function pullOf(value: unknown): ({ number: number } & CachedPull) | null {
    const item = value as { number?: unknown; mergedAt?: unknown; body?: unknown; files?: unknown };
    const mergedAt = validDate(item.mergedAt);
    if (typeof item.number !== "number" || mergedAt === null) return null;
    const files = (Array.isArray(item.files) ? (item.files as { path?: unknown }[]) : []).flatMap((file) =>
        typeof file.path === "string" ? [file.path] : [],
    );
    const body = typeof item.body === "string" ? item.body : "";
    return { number: item.number, mergedAt, files, section: sectionStart(body.split(/\r?\n/)) >= 0, reason: gateChangeReason(body) };
}

function day(at: number): string {
    return new Date(at).toISOString().slice(0, 10);
}

function changesOf(cache: Cache, since: Date, isGate: (file: string) => boolean): GateChange[] {
    const first = Math.min(...Object.values(cache.pulls).flatMap((pull) => (pull.section ? [Date.parse(pull.mergedAt)] : [])));
    return Object.entries(cache.pulls)
        .filter(([, pull]) => Date.parse(pull.mergedAt) >= Math.max(since.getTime(), first))
        .map(([pull, entry]) => ({ pull: Number(pull), mergedAt: entry.mergedAt, files: entry.files.filter(isGate), reason: entry.reason }))
        .filter((change) => change.files.length > 0)
        .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.pull - b.pull);
}

export async function readGateChanges(
    root: string,
    since: Date,
    isGate: (file: string) => boolean,
    run: Gh = gh,
): Promise<GateChangesView> {
    const cache = readCache(root);
    const searchFrom = cache.syncedTo === null ? ALL_PULLS_FROM : day(Date.parse(cache.syncedTo) - DAY_MS);
    const result = await run(root, [
        "pr",
        "list",
        "--state",
        "merged",
        "--search",
        `merged:>=${searchFrom}`,
        "--json",
        "number,mergedAt,body,files",
        "--limit",
        PULL_LIMIT,
    ]);
    if (!result.ok) return { state: "unavailable", reason: firstLine(result.stderr), changes: changesOf(cache, since, isGate) };
    let listed: unknown;
    try {
        listed = JSON.parse(result.stdout);
    } catch {
        listed = null;
    }
    if (!Array.isArray(listed)) {
        return {
            state: "unavailable",
            reason: "gh answered something that is not a list of pull requests",
            changes: changesOf(cache, since, isGate),
        };
    }
    for (const pull of listed.flatMap((item) => pullOf(item) ?? [])) {
        cache.pulls[String(pull.number)] = { mergedAt: pull.mergedAt, section: pull.section, files: pull.files, reason: pull.reason };
        if (cache.syncedTo === null || Date.parse(pull.mergedAt) > Date.parse(cache.syncedTo)) cache.syncedTo = pull.mergedAt;
    }
    writeCache(root, cache);
    return { state: "read", reason: "", changes: changesOf(cache, since, isGate) };
}
