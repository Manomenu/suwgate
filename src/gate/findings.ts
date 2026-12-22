import { readFileSync } from "node:fs";

import { firstLine, gh, replace, type Gh } from "./ciHistory.ts";
import { isGardenBranch } from "./dashboardGarden.ts";
import type { MergedPull } from "./dashboardSpeed.ts";
import { inCommonDir } from "./history.ts";
import { mainRef } from "./mainCode.ts";
import { git } from "../git.ts";
import { gateChangeReason, hasGateChanges } from "./mergedGateChanges.ts";
import { kindOf, OTHER_KIND } from "./reviewKinds.ts";
import type { OpenPull } from "./dashboardWaiting.ts";

const PULLS_FILE = "suwgate-merged-pulls.json";

const DAY_MS = 24 * 60 * 60 * 1000;
const PULL_LIMIT = "100000";
const SECTION = "## Review findings";
const SEPARATOR = " · ";
const FIXED = "fixed";
const LEFT = /^left:\s*(.+)$/;
const LEFT_IN_TEXT = /\bleft unfixed\b[^:\n]*:[ \t]*(.*)$/i;
const NONE = /^none\b/i;
const NOTHING_LEFT = /\bnothing\b[^:\n]*\bleft unfixed\b/i;
const CACHE_VERSION = 4;
const NO_REVIEW = /\bno review\b/i;
const BUG_FIX = /^[^\w\n]*(?:behaviour unchanged|kind)[^\w\n]*:[^\w\n]*bug fix\b/im;
const FIX_TITLE = /^fix(?:\([^)]*\))?!?:/i;

export interface ReviewFinding {
    kind: string;
    severity: string;
    guard: string;
    text: string;
    location: string | null;
    pull: number;
    mergedAt: string;
    fixed: boolean;
    why: string | null;
}

interface KeptPull extends MergedPull {
    reviewed: boolean;
    saysNoReview: boolean;
    findings: ReviewFinding[];
    files: string[];
    gateSection: boolean;
    gateReason: string | null;
}

export interface MergedView {
    state: "read" | "unavailable" | "off";
    reason: string;
    pulls: KeptPull[];
}

export interface FindingsView {
    state: "read" | "unavailable" | "off";
    reason: string;
    since: string | null;
    silent: { number: number; at: string }[];
    findings: ReviewFinding[];
}

interface Cache {
    version: number;
    syncedTo: string | null;
    pulls: Record<string, KeptPull>;
}

function sectionLines(body: string): string[] | null {
    const lines = body.split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === SECTION);
    if (start < 0) return null;
    const end = lines.findIndex((line, index) => index > start && line.startsWith("#"));
    return lines.slice(start + 1, end < 0 ? undefined : end).flatMap((line) => (line.startsWith("- ") ? [line.slice(2).trim()] : []));
}

function splitLocation(rest: string): { text: string; location: string | null } {
    const found = /^(.*?)\s*\(([^()]+)\)$/.exec(rest);
    return found === null ? { text: rest, location: null } : { text: found[1] ?? rest, location: found[2] ?? null };
}

function outcomeOf(parts: string[]): { text: string[]; fixed: boolean; why: string | null } {
    const last = parts.at(-1)?.trim() ?? "";
    const left = LEFT.exec(last);
    if (parts.length > 1 && left !== null) return { text: parts.slice(0, -1), fixed: false, why: left[1]?.trim() ?? null };
    if (parts.length > 1 && last === FIXED) return { text: parts.slice(0, -1), fixed: true, why: null };
    return { text: parts, fixed: true, why: null };
}

function listAfter(lines: readonly string[], index: number): string[] {
    const items: string[] = [];
    for (const line of lines.slice(index + 1)) {
        if (line.trim() === "" && items.length === 0) continue;
        if (!line.startsWith("- ")) break;
        items.push(line.slice(2).trim());
    }
    return items;
}

function leftInText(body: string): string[] {
    const lines = body.split(/\r?\n/);
    return lines.flatMap((line, index) => {
        if (line.startsWith("#")) return /\bleft unfixed\b/i.test(line) ? listAfter(lines, index) : [];
        const tail = LEFT_IN_TEXT.exec(line)?.[1]?.trim();
        if (tail === undefined || NONE.test(tail) || NOTHING_LEFT.test(line)) return [];
        return tail === "" ? listAfter(lines, index) : [tail];
    });
}

function leftFinding(text: string, pull: number, mergedAt: string): ReviewFinding {
    return { kind: OTHER_KIND, severity: "", guard: "", text, location: null, pull, mergedAt, fixed: false, why: null };
}

export function parseFindings(body: string, pull: number, mergedAt: string): { reviewed: boolean; findings: ReviewFinding[] } {
    const lines = sectionLines(body);
    if (lines === null) return { reviewed: false, findings: leftInText(body).map((text) => leftFinding(text, pull, mergedAt)) };
    const findings = lines.flatMap((line) => {
        const [kind, severity, guard, ...rest] = line.split(SEPARATOR);
        if (kind === undefined || severity === undefined || guard === undefined || rest.length === 0) return [];
        const { text, fixed, why } = outcomeOf(rest);
        return [
            {
                kind: kindOf(kind),
                severity: severity.trim(),
                guard: guard.trim(),
                ...splitLocation(text.join(SEPARATOR).trim()),
                pull,
                mergedAt,
                fixed,
                why,
            },
        ];
    });
    return { reviewed: true, findings };
}

function readCache(root: string): Cache {
    const file = inCommonDir(root, PULLS_FILE);
    if (file === null) return { version: CACHE_VERSION, syncedTo: null, pulls: {} };
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown; syncedTo?: unknown; pulls?: unknown };
        const pulls = typeof parsed.pulls === "object" && parsed.pulls !== null ? (parsed.pulls as Cache["pulls"]) : {};
        const to = typeof parsed.syncedTo === "string" && !Number.isNaN(Date.parse(parsed.syncedTo)) ? parsed.syncedTo : null;
        return parsed.version === CACHE_VERSION &&
            Object.values(pulls).every((pull) => Array.isArray(pull.files) && typeof pull.bugFix === "boolean")
            ? { version: CACHE_VERSION, syncedTo: to, pulls }
            : { version: CACHE_VERSION, syncedTo: null, pulls: {} };
    } catch {
        return { version: CACHE_VERSION, syncedTo: null, pulls: {} };
    }
}

function writeCache(root: string, cache: Cache): void {
    const file = inCommonDir(root, PULLS_FILE);
    if (file === null) return;
    try {
        replace(file, `${JSON.stringify(cache)}\n`);
    } catch {
        return;
    }
}

function fixesOnMain(root: string): Set<string> {
    const log = git(root, ["log", "--first-parent", "--format=%H %s", mainRef(root)]) ?? "";
    return new Set(
        log.split("\n").flatMap((line) => {
            const [commit = "", ...subject] = line.split(" ");
            return FIX_TITLE.test(subject.join(" ")) ? [commit] : [];
        }),
    );
}

function kept(root: string, cache: Cache): KeptPull[] {
    const fixes = fixesOnMain(root);
    return Object.values(cache.pulls)
        .map((pull) => ({ ...pull, bugFix: pull.bugFix || fixes.has(pull.mergeCommit ?? "") }))
        .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.number - b.number);
}

function listedPull(value: unknown): (MergedPull & { body: string; files: string[] }) | null {
    const item = value as {
        number?: unknown;
        headRefName?: unknown;
        createdAt?: unknown;
        mergedAt?: unknown;
        title?: unknown;
        body?: unknown;
        files?: unknown;
        mergeCommit?: { oid?: unknown } | null;
    };
    if (typeof item.number !== "number" || typeof item.mergedAt !== "string" || Number.isNaN(Date.parse(item.mergedAt))) return null;
    if (typeof item.headRefName !== "string" || typeof item.createdAt !== "string") return null;
    const files = (Array.isArray(item.files) ? (item.files as { path?: unknown }[]) : []).flatMap((file) =>
        typeof file.path === "string" ? [file.path] : [],
    );
    const mergeCommit = item.mergeCommit?.oid;
    return {
        number: item.number,
        branch: item.headRefName,
        createdAt: item.createdAt,
        mergedAt: item.mergedAt,
        ...(typeof mergeCommit === "string" ? { mergeCommit } : {}),
        bugFix:
            (typeof item.title === "string" && FIX_TITLE.test(item.title)) || (typeof item.body === "string" && BUG_FIX.test(item.body)),
        body: typeof item.body === "string" ? item.body : "",
        files,
    };
}

export function cachedPulls(root: string): MergedView {
    return { state: "off", reason: "", pulls: kept(root, readCache(root)) };
}

export async function readMergedPulls(root: string, run: Gh = gh): Promise<MergedView> {
    const cache = readCache(root);
    const since = cache.syncedTo === null ? [] : [`merged:>=${new Date(Date.parse(cache.syncedTo) - DAY_MS).toISOString().slice(0, 10)}`];
    const result = await run(root, [
        "pr",
        "list",
        "--state",
        "merged",
        ...(since.length === 0 ? [] : ["--search", ...since]),
        "--json",
        "number,headRefName,createdAt,mergedAt,title,body,files,mergeCommit",
        "--limit",
        PULL_LIMIT,
    ]);
    if (!result.ok) return { state: "unavailable", reason: firstLine(result.stderr), pulls: kept(root, cache) };
    let listed: unknown;
    try {
        listed = JSON.parse(result.stdout);
    } catch {
        listed = null;
    }
    if (!Array.isArray(listed)) {
        return { state: "unavailable", reason: "gh answered something that is not a list of pull requests", pulls: kept(root, cache) };
    }
    for (const { body, ...pull } of listed.flatMap((item) => listedPull(item) ?? [])) {
        cache.pulls[String(pull.number)] ??= {
            ...pull,
            ...parseFindings(body, pull.number, pull.mergedAt),
            saysNoReview: NO_REVIEW.test(body),
            gateSection: hasGateChanges(body),
            gateReason: gateChangeReason(body),
        };
        if (cache.syncedTo === null || Date.parse(pull.mergedAt) > Date.parse(cache.syncedTo)) cache.syncedTo = pull.mergedAt;
    }
    writeCache(root, cache);
    return { state: "read", reason: "", pulls: kept(root, cache) };
}

export function findingsOf(view: MergedView): FindingsView {
    const since = view.pulls.find((pull) => pull.reviewed)?.mergedAt ?? null;
    return {
        state: view.state,
        reason: view.reason,
        since,
        silent: view.pulls
            .filter((pull) => since !== null && Date.parse(pull.mergedAt) > Date.parse(since) && !pull.reviewed && !pull.saysNoReview)
            .map((pull) => ({ number: pull.number, at: pull.mergedAt })),
        findings: view.pulls.flatMap((pull) => pull.findings),
    };
}

export async function openGardenPulls(root: string, run: Gh = gh): Promise<{ number: number; branch: string }[] | null> {
    const result = await run(root, ["pr", "list", "--state", "open", "--json", "number,headRefName", "--limit", PULL_LIMIT]);
    if (!result.ok) return null;
    try {
        const listed: unknown = JSON.parse(result.stdout);
        if (!Array.isArray(listed)) return null;
        return listed.flatMap((item) => {
            const { number, headRefName } = item as { number?: unknown; headRefName?: unknown };
            return typeof number === "number" && typeof headRefName === "string" && isGardenBranch(headRefName)
                ? [{ number, branch: headRefName }]
                : [];
        });
    } catch {
        return null;
    }
}

const PROOF_LINK = /PR proof[\s\S]{0,400}?https?:\/\/\S+/i;
const GREEN = new Set(["SUCCESS", "SKIPPED", "NEUTRAL"]);

interface Check {
    conclusion?: unknown;
    state?: unknown;
    completedAt?: unknown;
}

function openPullOf(value: unknown): OpenPull | null {
    const item = value as { number?: unknown; headRefName?: unknown; body?: unknown; statusCheckRollup?: unknown };
    if (typeof item.number !== "number" || typeof item.headRefName !== "string") return null;
    const checks = (Array.isArray(item.statusCheckRollup) ? (item.statusCheckRollup as Check[]) : []).map((check) => {
        const outcome = check.conclusion ?? check.state;
        return {
            outcome: typeof outcome === "string" ? outcome : "",
            at: typeof check.completedAt === "string" ? check.completedAt : null,
        };
    });
    const finished = checks.flatMap((check) => (check.at === null || Number.isNaN(Date.parse(check.at)) ? [] : [check.at]));
    return {
        number: item.number,
        branch: item.headRefName,
        proof: PROOF_LINK.test(typeof item.body === "string" ? item.body : ""),
        green: checks.length > 0 && checks.every((check) => GREEN.has(check.outcome)),
        checkedAt: finished.length === 0 ? null : finished.reduce((a, b) => (Date.parse(a) > Date.parse(b) ? a : b)),
    };
}

export async function readOpenPulls(root: string, run: Gh = gh): Promise<OpenPull[]> {
    const result = await run(root, [
        "pr",
        "list",
        "--state",
        "open",
        "--json",
        "number,headRefName,body,statusCheckRollup",
        "--limit",
        PULL_LIMIT,
    ]);
    if (!result.ok) return [];
    try {
        const listed: unknown = JSON.parse(result.stdout);
        return Array.isArray(listed) ? listed.flatMap((item) => openPullOf(item) ?? []) : [];
    } catch {
        return [];
    }
}
