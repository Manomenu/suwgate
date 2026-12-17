import { readFileSync } from "node:fs";

import { firstLine, gh, replace, type Gh } from "./ciHistory.ts";
import { inCommonDir } from "./history.ts";

const CACHE_FILE = "suwgate-gate-changes.json";
const DAY_MS = 24 * 60 * 60 * 1000;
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
    files: string[];
    reason: string | null;
}

interface Cache {
    from: string | null;
    syncedTo: string | null;
    pulls: Record<string, CachedPull>;
}

export function gateChangeReason(body: string): string | null {
    const lines = body.split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === GATE_CHANGES_HEADING);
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
    if (file === null) return { from: null, syncedTo: null, pulls: {} };
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as { from?: unknown; syncedTo?: unknown; pulls?: unknown };
        const pulls = typeof parsed.pulls === "object" && parsed.pulls !== null ? (parsed.pulls as Cache["pulls"]) : {};
        return { from: validDate(parsed.from), syncedTo: validDate(parsed.syncedTo), pulls };
    } catch {
        return { from: null, syncedTo: null, pulls: {} };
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
    return { number: item.number, mergedAt, files, reason: gateChangeReason(typeof item.body === "string" ? item.body : "") };
}

function day(at: number): string {
    return new Date(at).toISOString().slice(0, 10);
}

function changesOf(cache: Cache, since: Date, isGate: (file: string) => boolean): GateChange[] {
    return Object.entries(cache.pulls)
        .filter(([, pull]) => Date.parse(pull.mergedAt) >= since.getTime())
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
    const fresh = cache.from === null || cache.syncedTo === null || since.getTime() < Date.parse(cache.from);
    const searchFrom = fresh ? day(since.getTime()) : day(Date.parse(cache.syncedTo ?? "") - DAY_MS);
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
    if (fresh) cache.from = searchFrom;
    for (const pull of listed.flatMap((item) => pullOf(item) ?? [])) {
        cache.pulls[String(pull.number)] = { mergedAt: pull.mergedAt, files: pull.files, reason: pull.reason };
        if (cache.syncedTo === null || Date.parse(pull.mergedAt) > Date.parse(cache.syncedTo)) cache.syncedTo = pull.mergedAt;
    }
    writeCache(root, cache);
    return { state: "read", reason: "", changes: changesOf(cache, since, isGate) };
}
