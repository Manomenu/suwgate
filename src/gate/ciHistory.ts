import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { inCommonDir, parseRuns, readRuns, type RunRecord } from "./history.ts";

export const CI_HISTORY_FILE = "suwgate-ci-runs.jsonl";
export const CI_SYNC_FILE = "suwgate-ci-sync.json";
export const CI_ARTIFACT = "gate-history";
export const CI_ARTIFACT_FILE = "runs.jsonl";
export const RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 100;
const MAX_PAGES = 30;
const PARALLEL = 6;
const GH_TIMEOUT_MS = 60_000;
const GH_BUFFER_BYTES = 32 * 1024 * 1024;

export interface GhResult {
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
    createdAt: string;
    runId: number;
    branch: string | null;
    commit: string | null;
    runUrl: string;
}

export const gh: Gh = (root, args) =>
    new Promise((resolve) => {
        execFile("gh", [...args], { cwd: root, timeout: GH_TIMEOUT_MS, maxBuffer: GH_BUFFER_BYTES }, (error, stdout, stderr) => {
            const missing = error !== null && (error as NodeJS.ErrnoException).code === "ENOENT";
            resolve({ ok: error === null, stdout, stderr: missing ? "the gh command is not installed" : stderr });
        });
    });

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

export function syncedTo(root: string): string | null {
    const file = inCommonDir(root, CI_SYNC_FILE);
    if (file === null) return null;
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as { syncedTo?: unknown };
        return typeof parsed.syncedTo === "string" ? parsed.syncedTo : null;
    } catch {
        return null;
    }
}

function artifactOf(value: unknown): Artifact | null {
    const item = value as {
        id?: unknown;
        url?: unknown;
        expired?: unknown;
        created_at?: unknown;
        workflow_run?: { id?: unknown; head_branch?: unknown; head_sha?: unknown } | null;
    };
    const runId = item.workflow_run?.id;
    if (typeof item.id !== "number" || typeof item.created_at !== "string" || typeof runId !== "number" || item.expired === true)
        return null;
    const repository = typeof item.url === "string" ? (/\/repos\/([^/]+\/[^/]+)\//.exec(item.url)?.[1] ?? "") : "";
    return {
        id: item.id,
        createdAt: item.created_at,
        runId,
        branch: typeof item.workflow_run?.head_branch === "string" ? item.workflow_run.head_branch : null,
        commit: typeof item.workflow_run?.head_sha === "string" ? item.workflow_run.head_sha : null,
        runUrl: repository === "" ? String(runId) : `https://github.com/${repository}/actions/runs/${runId}`,
    };
}

async function listNewer(root: string, since: number, run: Gh): Promise<Artifact[] | string> {
    const found: Artifact[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
        const listed = await run(root, [
            "api",
            `repos/{owner}/{repo}/actions/artifacts?name=${CI_ARTIFACT}&per_page=${PAGE_SIZE}&page=${page}`,
        ]);
        if (!listed.ok) return firstLine(listed.stderr);
        let items: unknown[];
        try {
            const parsed = JSON.parse(listed.stdout) as { artifacts?: unknown };
            items = Array.isArray(parsed.artifacts) ? parsed.artifacts : [];
        } catch {
            return "GitHub's answer about the artifacts is not JSON";
        }
        const newer = items.flatMap((item) => artifactOf(item) ?? []).filter((artifact) => Date.parse(artifact.createdAt) > since);
        found.push(...newer);
        if (items.length < PAGE_SIZE || newer.length === 0) break;
    }
    const latestOfRun = new Map<number, Artifact>();
    for (const artifact of found.toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
        latestOfRun.set(artifact.runId, artifact);
    }
    return [...latestOfRun.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

function firstLine(text: string): string {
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
        const downloaded = await run(root, ["run", "download", String(artifact.runId), "--name", CI_ARTIFACT, "--dir", folder]);
        if (!downloaded.ok) return firstLine(downloaded.stderr);
        let text: string;
        try {
            text = readFileSync(path.join(folder, CI_ARTIFACT_FILE), "utf8");
        } catch {
            return `the artifact of run ${artifact.runId} has no ${CI_ARTIFACT_FILE}`;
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

function save(root: string, records: readonly RunRecord[], to: string | null): void {
    const history = inCommonDir(root, CI_HISTORY_FILE);
    const sync = inCommonDir(root, CI_SYNC_FILE);
    if (history === null || sync === null) return;
    writeFileSync(history, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
    if (to !== null) writeFileSync(sync, `${JSON.stringify({ syncedTo: to })}\n`);
}

export async function syncCi(root: string, now: Date, run: Gh = gh): Promise<CiView> {
    const floor = now.getTime() - RETENTION_DAYS * DAY_MS;
    const before = syncedTo(root);
    const kept = readCiRuns(root).filter((record) => Date.parse(record.at) >= floor);
    const listed = await listNewer(root, Math.max(floor, before === null ? 0 : Date.parse(before)), run);
    if (typeof listed === "string") return { state: "unavailable", syncedTo: before, reason: listed };
    const known = new Set(kept.map(keyOf));
    let to = before;
    let failure = "";
    for (let start = 0; start < listed.length && failure === ""; start += PARALLEL) {
        const batch = listed.slice(start, start + PARALLEL);
        const results = await Promise.all(batch.map((artifact) => recordsOf(root, artifact, run)));
        for (const [index, result] of results.entries()) {
            if (typeof result === "string") {
                failure = result;
                break;
            }
            for (const record of result.filter((candidate) => !known.has(keyOf(candidate)))) {
                known.add(keyOf(record));
                kept.push(record);
            }
            to = batch[index]?.createdAt ?? to;
        }
    }
    try {
        save(root, kept, to);
    } catch {
        return { state: "unavailable", syncedTo: before, reason: "the runs of CI could not be written to the git directory" };
    }
    return failure === "" ? { state: "synced", syncedTo: to, reason: "" } : { state: "unavailable", syncedTo: to, reason: failure };
}
