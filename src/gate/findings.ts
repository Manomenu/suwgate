import { readFileSync } from "node:fs";

import { gh, replace, type Gh } from "./ciHistory.ts";
import { isGardenPull } from "./dashboardGarden.ts";
import type { MergedPull } from "./dashboardSpeed.ts";
import { askAll, askPage, PAGE_SIZE } from "./githubPages.ts";
import { inCommonDir } from "./history.ts";
import { mainRef } from "./mainCode.ts";
import { git } from "../git.ts";
import { gateChangeReason, hasGateChanges } from "./mergedGateChanges.ts";
import { kindOf, OTHER_KIND } from "./reviewKinds.ts";
import type { OpenPull } from "./dashboardWaiting.ts";

const PULLS_FILE = "suwgate-merged-pulls.json";

const DAY_MS = 24 * 60 * 60 * 1000;
const PARALLEL = 20;
const SECTION = "## Review findings";
const SEPARATOR = " · ";
const FIXED = "fixed";
const LEFT = /^left:\s*(.+)$/;
const LEFT_IN_TEXT = /\bleft unfixed\b[^:\n]*:[ \t]*(.*)$/i;
const NONE = /^none\b/i;
const NOTHING_LEFT = /\bnothing\b[^:\n]*\bleft unfixed\b/i;
const CACHE_VERSION = 5;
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

type ListedPull = MergedPull & { body: string };

function listedPull(value: unknown): ListedPull | null {
    const item = value as {
        number?: unknown;
        head?: { ref?: unknown } | null;
        created_at?: unknown;
        merged_at?: unknown;
        title?: unknown;
        body?: unknown;
        merge_commit_sha?: unknown;
    };
    const { created_at: createdAt, merged_at: mergedAt, merge_commit_sha: mergeCommit } = item;
    const branch = item.head?.ref;
    if (typeof item.number !== "number" || typeof mergedAt !== "string" || Number.isNaN(Date.parse(mergedAt))) return null;
    if (typeof branch !== "string" || typeof createdAt !== "string") return null;
    return {
        number: item.number,
        branch,
        createdAt,
        mergedAt,
        ...(typeof mergeCommit === "string" ? { mergeCommit } : {}),
        bugFix:
            (typeof item.title === "string" && FIX_TITLE.test(item.title)) || (typeof item.body === "string" && BUG_FIX.test(item.body)),
        garden: isGardenPull(branch, typeof item.title === "string" ? item.title : ""),
        body: typeof item.body === "string" ? item.body : "",
    };
}

async function mergedSince(root: string, since: number, run: Gh): Promise<ListedPull[] | string> {
    const found: ListedPull[] = [];
    for (let page = 1; ; page += 1) {
        const items = await askPage(root, "pulls?state=closed&sort=updated&direction=desc", page, run);
        if (typeof items === "string") return items;
        const updated = items.map((item) => Date.parse(String((item as { updated_at?: unknown }).updated_at)));
        found.push(...items.flatMap((item) => listedPull(item) ?? []));
        if (items.length < PAGE_SIZE || updated.some((at) => at < since)) return found;
    }
}

function holdsWholePull(root: string, commit: string, number: number): boolean {
    const [parents = "", subject = ""] = (git(root, ["show", "-s", "--format=%P%n%s", commit]) ?? "").split("\n");
    return parents.includes(" ") || subject.endsWith(`(#${number})`);
}

async function filesOf(root: string, pull: ListedPull, run: Gh): Promise<string[] | string> {
    const local =
        pull.mergeCommit === undefined || !holdsWholePull(root, pull.mergeCommit, pull.number)
            ? null
            : git(root, ["diff", "--name-only", "--no-renames", "-z", `${pull.mergeCommit}^1`, pull.mergeCommit]);
    if (local !== null) return local.split("\0").filter((file) => file !== "");
    const items = await askAll(root, `pulls/${pull.number}/files`, run);
    return typeof items === "string"
        ? items
        : items.flatMap((item) => {
              const { filename } = item as { filename?: unknown };
              return typeof filename === "string" ? [filename] : [];
          });
}

export function cachedPulls(root: string): MergedView {
    return { state: "off", reason: "", pulls: kept(root, readCache(root)) };
}

function keptPull({ body, ...pull }: ListedPull, files: string[]): KeptPull {
    return {
        ...pull,
        files,
        ...parseFindings(body, pull.number, pull.mergedAt),
        saysNoReview: NO_REVIEW.test(body),
        gateSection: hasGateChanges(body),
        gateReason: gateChangeReason(body),
    };
}

export async function readMergedPulls(root: string, run: Gh = gh, filesWithinMs = Number.POSITIVE_INFINITY): Promise<MergedView> {
    const cache = readCache(root);
    const failed = (reason: string): MergedView => ({ state: "unavailable", reason, pulls: kept(root, cache) });
    const since = cache.syncedTo === null ? Number.NEGATIVE_INFINITY : Date.parse(cache.syncedTo) - DAY_MS;
    const listed = await mergedSince(root, since, run);
    if (typeof listed === "string") return failed(listed);
    const unread = listed
        .filter((pull) => cache.pulls[String(pull.number)] === undefined)
        .toSorted((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt));
    const started = Date.now();
    let read = 0;
    while (read < unread.length && Date.now() - started < filesWithinMs) {
        const batch = unread.slice(read, read + PARALLEL);
        const files = await Promise.all(batch.map((pull) => filesOf(root, pull, run)));
        for (const [index, pull] of batch.entries()) {
            const own = files[index];
            if (own === undefined || typeof own === "string") {
                writeCache(root, cache);
                return failed(own ?? "");
            }
            cache.pulls[String(pull.number)] = keptPull(pull, own);
            cache.syncedTo = pull.mergedAt;
        }
        read += batch.length;
    }
    writeCache(root, cache);
    const withoutFiles = Object.fromEntries(unread.slice(read).map((pull) => [String(pull.number), keptPull(pull, [])]));
    return { state: "read", reason: "", pulls: kept(root, { ...cache, pulls: { ...cache.pulls, ...withoutFiles } }) };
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

interface OpenListed {
    number: number;
    branch: string;
    commit: string;
    title: string;
    body: string;
}

async function openPulls(root: string, run: Gh): Promise<OpenListed[] | null> {
    const items = await askAll(root, "pulls?state=open", run);
    if (typeof items === "string") return null;
    return items.flatMap((item) => {
        const { number, head, title, body } = item as {
            number?: unknown;
            title?: unknown;
            head?: { ref?: unknown; sha?: unknown } | null;
            body?: unknown;
        };
        return typeof number === "number" && typeof head?.ref === "string" && typeof head.sha === "string"
            ? [
                  {
                      number,
                      branch: head.ref,
                      commit: head.sha,
                      title: typeof title === "string" ? title : "",
                      body: typeof body === "string" ? body : "",
                  },
              ]
            : [];
    });
}

export async function openGardenPulls(root: string, run: Gh = gh): Promise<{ number: number; branch: string }[] | null> {
    const listed = await openPulls(root, run);
    return listed?.flatMap(({ number, branch, title }) => (isGardenPull(branch, title) ? [{ number, branch }] : [])) ?? null;
}

const PROOF_LINK = /PR proof[\s\S]{0,400}?https?:\/\/\S+/i;
const GREEN = new Set(["success", "skipped", "neutral"]);

interface Check {
    outcome: string;
    at: string | null;
}

function checkOf(outcome: unknown, at: unknown): Check {
    return { outcome: typeof outcome === "string" ? outcome : "", at: typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : null };
}

async function checksOf(root: string, commit: string, run: Gh): Promise<Check[] | null> {
    const [runs, statuses] = await Promise.all([
        askAll(root, `commits/${commit}/check-runs`, run, "check_runs"),
        askAll(root, `commits/${commit}/status`, run, "statuses"),
    ]);
    if (typeof runs === "string" || typeof statuses === "string") return null;
    return [
        ...runs.map((item) => {
            const { conclusion, completed_at: at } = item as { conclusion?: unknown; completed_at?: unknown };
            return checkOf(conclusion, at);
        }),
        ...statuses.map((item) => {
            const { state, updated_at: at } = item as { state?: unknown; updated_at?: unknown };
            return checkOf(state, at);
        }),
    ];
}

export async function readOpenPulls(root: string, run: Gh = gh): Promise<OpenPull[]> {
    const listed = (await openPulls(root, run)) ?? [];
    return Promise.all(
        listed.map(async ({ number, branch, commit, body }) => {
            const checks = (await checksOf(root, commit, run)) ?? [];
            const finished = checks.flatMap((check) => check.at ?? []);
            return {
                number,
                branch,
                proof: PROOF_LINK.test(body),
                green: checks.length > 0 && checks.every((check) => GREEN.has(check.outcome)),
                checkedAt: finished.length === 0 ? null : finished.reduce((a, b) => (Date.parse(a) > Date.parse(b) ? a : b)),
            };
        }),
    );
}
