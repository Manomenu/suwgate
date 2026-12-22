import { readFileSync } from "node:fs";

import { firstLine, gh, replace, RETENTION_DAYS, type Gh } from "./ciHistory.ts";
import { inCommonDir } from "./history.ts";

const WAITS_FILE = "suwgate-ci-waits.json";
const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const RED: ReadonlySet<string> = new Set(["failure", "timed_out", "startup_failure"]);

export interface CiWait {
    workflow: number;
    run: number;
    attempt: number;
    branch: string;
    commit: string;
    from: string;
    to: string;
    conclusion: string;
}

interface Cache {
    readFrom: string | null;
    waits: CiWait[];
}

interface Listed extends CiWait {
    createdAt: string;
    finished: boolean;
}

const time = (iso: string): number => Date.parse(iso);

const keyOf = ({ run, attempt }: Pick<CiWait, "run" | "attempt">): string => `${run}/${attempt}`;

export const isRedWait = (wait: CiWait): boolean => RED.has(wait.conclusion);

function readCache(root: string): Cache {
    const file = inCommonDir(root, WAITS_FILE);
    if (file === null) return { readFrom: null, waits: [] };
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as { readFrom?: unknown; waits?: unknown };
        return Array.isArray(parsed.waits) && typeof parsed.readFrom === "string" && !Number.isNaN(time(parsed.readFrom))
            ? { readFrom: parsed.readFrom, waits: parsed.waits as CiWait[] }
            : { readFrom: null, waits: [] };
    } catch {
        return { readFrom: null, waits: [] };
    }
}

export function readCiWaits(root: string): CiWait[] {
    return readCache(root).waits;
}

function listedRun(value: unknown): Listed | null {
    const item = value as Record<string, unknown>;
    const texts = [item["head_branch"], item["head_sha"], item["created_at"], item["run_started_at"], item["updated_at"]];
    if (typeof item["id"] !== "number" || typeof item["workflow_id"] !== "number" || !texts.every((text) => typeof text === "string"))
        return null;
    const [branch = "", commit = "", createdAt = "", from = "", to = ""] = texts;
    if ([createdAt, from, to].some((at) => Number.isNaN(time(at)))) return null;
    return {
        workflow: item["workflow_id"],
        run: item["id"],
        attempt: typeof item["run_attempt"] === "number" ? item["run_attempt"] : 1,
        branch,
        commit,
        from,
        to,
        conclusion: typeof item["conclusion"] === "string" ? item["conclusion"] : "",
        createdAt,
        finished: item["status"] === "completed",
    };
}

async function ask(root: string, path: string, run: Gh): Promise<{ answer: unknown } | string> {
    const result = await run(root, ["api", `repos/{owner}/{repo}/actions/${path}`]);
    if (!result.ok) return firstLine(result.stderr);
    try {
        return { answer: JSON.parse(result.stdout) as unknown };
    } catch {
        return "GitHub's answer about the runs of CI is not JSON";
    }
}

async function listSince(root: string, since: number, run: Gh): Promise<Listed[] | string> {
    const found: Listed[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
        const asked = await ask(root, `runs?per_page=${PAGE_SIZE}&page=${page}`, run);
        if (typeof asked === "string") return asked;
        const items = (asked.answer as { workflow_runs?: unknown } | null)?.workflow_runs;
        const runs = (Array.isArray(items) ? items : []).flatMap((item) => listedRun(item) ?? []);
        found.push(...runs.filter((one) => time(one.createdAt) >= since));
        if (!Array.isArray(items) || items.length < PAGE_SIZE || runs.some((one) => time(one.createdAt) < since)) break;
    }
    return found;
}

async function withEarlierAttempts(root: string, last: Listed, known: ReadonlyMap<string, CiWait>, run: Gh): Promise<Listed[] | string> {
    const found = [last];
    for (let attempt = 1; attempt < last.attempt; attempt += 1) {
        if (known.has(keyOf({ run: last.run, attempt }))) continue;
        const asked = await ask(root, `runs/${last.run}/attempts/${attempt}`, run);
        if (typeof asked === "string") return asked;
        const earlier = listedRun(asked.answer);
        if (earlier !== null) found.push(earlier);
    }
    return found;
}

export async function syncCiWaits(root: string, now: Date, run: Gh = gh): Promise<string> {
    const floor = now.getTime() - RETENTION_DAYS * DAY_MS;
    const cache = readCache(root);
    const since = cache.readFrom === null ? floor : Math.max(floor, time(cache.readFrom) - DAY_MS);
    const listed = await listSince(root, since, run);
    if (typeof listed === "string") return listed;
    const kept = new Map(cache.waits.filter((wait) => time(wait.to) >= floor).map((wait) => [keyOf(wait), wait]));
    for (const last of listed) {
        const attempts = await withEarlierAttempts(root, last, kept, run);
        if (typeof attempts === "string") return attempts;
        for (const { createdAt: _createdAt, finished, ...wait } of attempts) if (finished) kept.set(keyOf(wait), wait);
    }
    const unfinished = listed.filter((one) => !one.finished).map((one) => time(one.createdAt));
    const newest = listed.map((one) => time(one.createdAt));
    const readFrom = unfinished.length > 0 ? Math.min(...unfinished) : Math.max(since, ...newest);
    const file = inCommonDir(root, WAITS_FILE);
    try {
        if (file !== null) replace(file, `${JSON.stringify({ readFrom: new Date(readFrom).toISOString(), waits: [...kept.values()] })}\n`);
    } catch {
        return "the runs of CI could not be written to the git directory";
    }
    return "";
}

export function waitedMs(waits: readonly CiWait[], until: number): number {
    let total = 0;
    let covered = Number.NEGATIVE_INFINITY;
    for (const wait of waits.toSorted((a, b) => time(a.from) - time(b.from))) {
        const from = Math.max(time(wait.from), covered);
        const to = Math.min(time(wait.to), until);
        if (to <= from) continue;
        total += to - from;
        covered = to;
    }
    return total;
}
