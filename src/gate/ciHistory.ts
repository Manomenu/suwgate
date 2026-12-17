import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { inCommonDir, parseRuns, readRuns, type RunRecord } from "./history.ts";

export const CI_HISTORY_FILE = "suwgate-ci-runs.jsonl";
const CI_SYNC_FILE = "suwgate-ci-sync.json";
export const CI_ARTIFACT = "gate-history";
export const CI_ARTIFACT_FILE = "runs.jsonl";
export const RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const OVERLAP_MS = 60 * 60 * 1000;
const PARALLEL = 6;
const GH_TIMEOUT_MS = 60_000;
const GH_BUFFER_BYTES = 32 * 1024 * 1024;

interface GhResult {
    ok: boolean;
    stdout: string;
    stderr: string;
}

export type Gh = (root: string, args: readonly string[]) => Promise<GhResult>;

export interface CiView {
    state: "synced" | "syncing" | "unavailable" | "off";
    syncedTo: string | null;
    reason: string;
}

interface Artifact {
    id: number;
    name: string;
    createdAt: string;
    runId: number;
    branch: string | null;
    commit: string | null;
    runUrl: string;
}

export const ghWithin =
    (timeout: number): Gh =>
    (root, args) =>
        new Promise((resolve) => {
            execFile("gh", [...args], { cwd: root, timeout, maxBuffer: GH_BUFFER_BYTES }, (error, stdout, stderr) => {
                const missing = error !== null && (error as NodeJS.ErrnoException).code === "ENOENT";
                resolve({ ok: error === null, stdout, stderr: missing ? "the gh command is not installed" : stderr });
            });
        });

export const gh: Gh = ghWithin(GH_TIMEOUT_MS);

export function readCiRuns(root: string): RunRecord[] {
    const file = inCommonDir(root, CI_HISTORY_FILE);
    if (file === null) return [];
    try {
        return parseRuns(readFileSync(file, "utf8"));
    } catch {
        return [];
    }
}

export function allRuns(root: string): RunRecord[] {
    return [...readRuns(root), ...readCiRuns(root)];
}

interface SyncState {
    syncedTo: string | null;
    seen: Record<string, string>;
}

function syncState(root: string): SyncState {
    const file = inCommonDir(root, CI_SYNC_FILE);
    if (file === null) return { syncedTo: null, seen: {} };
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as { syncedTo?: unknown; seen?: unknown };
        const to = typeof parsed.syncedTo === "string" && !Number.isNaN(Date.parse(parsed.syncedTo)) ? parsed.syncedTo : null;
        const seen = typeof parsed.seen === "object" && parsed.seen !== null ? (parsed.seen as Record<string, unknown>) : {};
        return {
            syncedTo: to,
            seen: Object.fromEntries(Object.entries(seen).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
        };
    } catch {
        return { syncedTo: null, seen: {} };
    }
}

export function syncedTo(root: string): string | null {
    return syncState(root).syncedTo;
}

function artifactOf(value: unknown): Artifact | null {
    const item = value as {
        id?: unknown;
        name?: unknown;
        url?: unknown;
        expired?: unknown;
        created_at?: unknown;
        workflow_run?: { id?: unknown; head_branch?: unknown; head_sha?: unknown } | null;
    };
    const runId = item.workflow_run?.id;
    if (typeof item.id !== "number" || typeof item.name !== "string" || !item.name.startsWith(CI_ARTIFACT)) return null;
    if (typeof item.created_at !== "string" || typeof runId !== "number" || item.expired === true) return null;
    const repository = typeof item.url === "string" ? (/\/repos\/([^/]+\/[^/]+)\//.exec(item.url)?.[1] ?? "") : "";
    return {
        id: item.id,
        name: item.name,
        createdAt: item.created_at,
        runId,
        branch: typeof item.workflow_run?.head_branch === "string" ? item.workflow_run.head_branch : null,
        commit: typeof item.workflow_run?.head_sha === "string" ? item.workflow_run.head_sha : null,
        runUrl: repository === "" ? String(runId) : `https://github.com/${repository}/actions/runs/${runId}`,
    };
}

function createdAt(item: unknown): number {
    const value = (item as { created_at?: unknown }).created_at;
    return typeof value === "string" ? Date.parse(value) : Number.NaN;
}

async function listUnread(root: string, since: number, seen: Readonly<Record<string, string>>, run: Gh): Promise<Artifact[] | string> {
    const found: Artifact[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
        const listed = await run(root, ["api", `repos/{owner}/{repo}/actions/artifacts?per_page=${PAGE_SIZE}&page=${page}`]);
        if (!listed.ok) return firstLine(listed.stderr);
        let items: unknown[];
        try {
            const parsed = JSON.parse(listed.stdout) as { artifacts?: unknown };
            items = Array.isArray(parsed.artifacts) ? parsed.artifacts : [];
        } catch {
            return "GitHub's answer about the artifacts is not JSON";
        }
        const recent = items.filter((item) => createdAt(item) >= since);
        found.push(...recent.flatMap((item) => artifactOf(item) ?? []).filter((artifact) => seen[String(artifact.id)] === undefined));
        if (items.length < PAGE_SIZE || recent.length === 0) break;
    }
    return found.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id);
}

export function firstLine(text: string): string {
    return (
        text
            .split("\n")
            .map((line) => line.trim())
            .find((line) => line !== "") ?? "gh failed without a message"
    );
}

async function recordsOf(root: string, artifact: Artifact, run: Gh): Promise<RunRecord[] | string> {
    const folder = mkdtempSync(path.join(tmpdir(), "suwgate-ci-"));
    try {
        const downloaded = await run(root, ["run", "download", String(artifact.runId), "--name", artifact.name, "--dir", folder]);
        if (!downloaded.ok) return firstLine(downloaded.stderr);
        let text: string;
        try {
            text = readFileSync(path.join(folder, CI_ARTIFACT_FILE), "utf8");
        } catch {
            return [];
        }
        return parseRuns(text).map((record) => ({
            ...record,
            branch: artifact.branch ?? record.branch,
            ci: true,
            run: artifact.runUrl,
            ...(artifact.commit === null ? {} : { commit: artifact.commit }),
        }));
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

function keyOf(record: RunRecord): string {
    return `${record.run ?? ""}|${record.at}`;
}

export function replace(file: string, text: string): void {
    const draft = `${file}.${process.pid}.tmp`;
    writeFileSync(draft, text);
    renameSync(draft, file);
}

function later(a: string | null, b: string | null): string | null {
    if (a === null || b === null) return a ?? b;
    return Date.parse(a) >= Date.parse(b) ? a : b;
}

function save(root: string, read: readonly RunRecord[], state: SyncState, floor: number): string | null {
    const history = inCommonDir(root, CI_HISTORY_FILE);
    const sync = inCommonDir(root, CI_SYNC_FILE);
    if (history === null || sync === null) return state.syncedTo;
    const onDisk = syncState(root);
    const records = new Map([...readCiRuns(root), ...read].map((record) => [keyOf(record), record]));
    const to = later(onDisk.syncedTo, state.syncedTo);
    const overlap = to === null ? 0 : Date.parse(to) - OVERLAP_MS;
    const seen = Object.fromEntries(Object.entries({ ...onDisk.seen, ...state.seen }).filter(([, at]) => Date.parse(at) >= overlap));
    replace(
        history,
        [...records.values()]
            .filter((record) => Date.parse(record.at) >= floor)
            .map((record) => `${JSON.stringify(record)}\n`)
            .join(""),
    );
    if (to !== null) replace(sync, `${JSON.stringify({ syncedTo: to, seen })}\n`);
    return to;
}

export async function syncCi(root: string, now: Date, run: Gh = gh): Promise<CiView> {
    const floor = now.getTime() - RETENTION_DAYS * DAY_MS;
    const before = syncState(root);
    const since = before.syncedTo === null ? floor : Math.max(floor, Date.parse(before.syncedTo) - OVERLAP_MS);
    const listed = await listUnread(root, since, before.seen, run);
    if (typeof listed === "string") return { state: "unavailable", syncedTo: before.syncedTo, reason: listed };
    const read: RunRecord[] = [];
    const state: SyncState = { syncedTo: before.syncedTo, seen: {} };
    let failure = "";
    for (let start = 0; start < listed.length && failure === ""; start += PARALLEL) {
        const batch = listed.slice(start, start + PARALLEL);
        const results = await Promise.all(batch.map((artifact) => recordsOf(root, artifact, run)));
        for (const [index, result] of results.entries()) {
            const artifact = batch[index];
            if (typeof result === "string" || artifact === undefined) {
                failure = typeof result === "string" ? result : failure;
                break;
            }
            read.push(...result);
            state.seen[String(artifact.id)] = artifact.createdAt;
            state.syncedTo = later(state.syncedTo, artifact.createdAt);
        }
    }
    let to: string | null;
    try {
        to = save(root, read, state, floor);
    } catch {
        return { state: "unavailable", syncedTo: before.syncedTo, reason: "the runs of CI could not be written to the git directory" };
    }
    return failure === "" ? { state: "synced", syncedTo: to, reason: "" } : { state: "unavailable", syncedTo: to, reason: failure };
}
