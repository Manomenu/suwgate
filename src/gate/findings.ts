import { readFileSync } from "node:fs";

import { firstLine, gh, replace, type Gh } from "./ciHistory.ts";
import { inCommonDir } from "./history.ts";
import { kindOf, OTHER_KIND } from "./reviewKinds.ts";

export const FINDINGS_FILE = "suwgate-review-findings.json";
export const FINDINGS_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;
const PULL_LIMIT = "200";
const SECTIONS = ["## Review findings", "## Guard candidates"];
const SEPARATOR = " · ";
const OLD_SEVERITY = "unknown";

export interface ReviewFinding {
    kind: string;
    severity: string;
    guard: string;
    text: string;
    location: string | null;
    pull: number;
    mergedAt: string;
}

export interface FindingsView {
    state: "read" | "unavailable";
    reason: string;
    findings: ReviewFinding[];
}

interface Cache {
    syncedTo: string | null;
    pulls: Record<string, { mergedAt: string; findings: ReviewFinding[] }>;
}

function sectionLines(body: string, heading: string): string[] | null {
    const lines = body.split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === heading);
    if (start < 0) return null;
    const end = lines.findIndex((line, index) => index > start && line.startsWith("#"));
    return lines.slice(start + 1, end < 0 ? undefined : end).flatMap((line) => (line.startsWith("- ") ? [line.slice(2).trim()] : []));
}

function splitLocation(rest: string): { text: string; location: string | null } {
    const found = /^(.*?)\s*\(([^()]+)\)$/.exec(rest);
    return found === null ? { text: rest, location: null } : { text: found[1] ?? rest, location: found[2] ?? null };
}

export function parseFindings(body: string, pull: number, mergedAt: string): ReviewFinding[] {
    const [current, old] = SECTIONS.map((heading) => sectionLines(body, heading));
    if (current !== null && current !== undefined) {
        return current.flatMap((line) => {
            const [kind, severity, guard, ...text] = line.split(SEPARATOR);
            if (kind === undefined || severity === undefined || guard === undefined || text.length === 0) return [];
            return [
                {
                    kind: kindOf(kind),
                    severity: severity.trim(),
                    guard: guard.trim(),
                    ...splitLocation(text.join(SEPARATOR).trim()),
                    pull,
                    mergedAt,
                },
            ];
        });
    }
    return (old ?? []).flatMap((line) => {
        const [guard, ...text] = line.split(SEPARATOR);
        if (guard === undefined || text.length === 0) return [];
        return [
            {
                kind: OTHER_KIND,
                severity: OLD_SEVERITY,
                guard: guard.trim(),
                ...splitLocation(text.join(SEPARATOR).trim()),
                pull,
                mergedAt,
            },
        ];
    });
}

function readCache(root: string): Cache {
    const file = inCommonDir(root, FINDINGS_FILE);
    if (file === null) return { syncedTo: null, pulls: {} };
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as { syncedTo?: unknown; pulls?: unknown };
        const pulls = typeof parsed.pulls === "object" && parsed.pulls !== null ? (parsed.pulls as Cache["pulls"]) : {};
        const to = typeof parsed.syncedTo === "string" && !Number.isNaN(Date.parse(parsed.syncedTo)) ? parsed.syncedTo : null;
        return { syncedTo: to, pulls };
    } catch {
        return { syncedTo: null, pulls: {} };
    }
}

function writeCache(root: string, cache: Cache): void {
    const file = inCommonDir(root, FINDINGS_FILE);
    if (file === null) return;
    try {
        replace(file, `${JSON.stringify(cache)}\n`);
    } catch {
        return;
    }
}

function within(cache: Cache, floor: number): ReviewFinding[] {
    return Object.values(cache.pulls)
        .flatMap((entry) => entry.findings)
        .filter((finding) => Date.parse(finding.mergedAt) >= floor)
        .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.pull - b.pull);
}

interface MergedPull {
    number: number;
    mergedAt: string;
    body: string;
}

function pullOf(value: unknown): MergedPull | null {
    const item = value as { number?: unknown; mergedAt?: unknown; body?: unknown };
    if (typeof item.number !== "number" || typeof item.mergedAt !== "string" || Number.isNaN(Date.parse(item.mergedAt))) return null;
    return { number: item.number, mergedAt: item.mergedAt, body: typeof item.body === "string" ? item.body : "" };
}

export async function readReviewFindings(root: string, now: Date, run: Gh = gh): Promise<FindingsView> {
    const floor = now.getTime() - FINDINGS_RETENTION_DAYS * DAY_MS;
    const cache = readCache(root);
    const since = cache.syncedTo === null ? floor : Math.max(floor, Date.parse(cache.syncedTo) - DAY_MS);
    const result = await run(root, [
        "pr",
        "list",
        "--state",
        "merged",
        "--search",
        `merged:>=${new Date(since).toISOString().slice(0, 10)}`,
        "--json",
        "number,mergedAt,body",
        "--limit",
        PULL_LIMIT,
    ]);
    if (!result.ok) return { state: "unavailable", reason: firstLine(result.stderr), findings: within(cache, floor) };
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
            findings: within(cache, floor),
        };
    }
    const pulls = listed.flatMap((item) => pullOf(item) ?? []);
    for (const pull of pulls) {
        cache.pulls[String(pull.number)] ??= { mergedAt: pull.mergedAt, findings: parseFindings(pull.body, pull.number, pull.mergedAt) };
        if (cache.syncedTo === null || Date.parse(pull.mergedAt) > Date.parse(cache.syncedTo)) cache.syncedTo = pull.mergedAt;
    }
    cache.pulls = Object.fromEntries(Object.entries(cache.pulls).filter(([, entry]) => Date.parse(entry.mergedAt) >= floor));
    writeCache(root, cache);
    return { state: "read", reason: "", findings: within(cache, floor) };
}
