import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { allRuns } from "./ciHistory.ts";
import { HISTORY_FILE, inCloud, inCommonDir, parseRuns, type RunRecord } from "./history.ts";
import { parseTiming, readTiming, TIMING_FILE, type TimingEvent } from "./timing.ts";

const HISTORY_REF = "refs/heads/suwgate-history";
const FETCHED_REF = "refs/suwgate/history";
const SENT_FILE = "suwgate-history-sent";
const NETWORK_TIMEOUT_MS = 15_000;
const TRIES = 5;
const LOCK_FILE = "suwgate-history-send.lock";
const STALE_LOCK_MS = 2 * TRIES * NETWORK_TIMEOUT_MS;

const FOLDERS = { runs: HISTORY_FILE, timing: TIMING_FILE } as const;
type Folder = keyof typeof FOLDERS;

interface Unsent {
    path: string;
    id: string;
    line: string;
}

export interface BranchHistory {
    runs: RunRecord[];
    events: TimingEvent[];
}

function git(
    root: string,
    args: readonly string[],
    options: { input?: string; env?: NodeJS.ProcessEnv; timeout?: number } = {},
): string | null {
    try {
        return execFileSync("git", args, {
            cwd: root,
            encoding: "utf8",
            stdio: ["pipe", "pipe", "ignore"],
            maxBuffer: 256 * 1024 * 1024,
            ...options,
        }).trim();
    } catch {
        return null;
    }
}

function readText(file: string | null): string {
    if (file === null) return "";
    try {
        return readFileSync(file, "utf8");
    } catch {
        return "";
    }
}

function idOf(line: string): string | null {
    try {
        const id = (JSON.parse(line) as { id?: unknown } | null)?.id;
        return typeof id === "string" && /^[\w-]+$/.test(id) ? id : null;
    } catch {
        return null;
    }
}

function unsent(root: string): Unsent[] {
    const sent = new Set(readText(inCommonDir(root, SENT_FILE)).split("\n"));
    return (Object.keys(FOLDERS) as Folder[]).flatMap((folder) =>
        readText(inCommonDir(root, FOLDERS[folder]))
            .split("\n")
            .flatMap((line) => {
                const id = idOf(line);
                return id === null || sent.has(id) ? [] : [{ path: `${folder}/${id}.json`, id, line }];
            }),
    );
}

const network = { timeout: NETWORK_TIMEOUT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } };

export function fetchHistoryBranch(root: string): void {
    git(root, ["fetch", "--quiet", "--no-tags", "origin", `+${HISTORY_REF}:${FETCHED_REF}`], network);
}

function commitsOn(root: string, parent: string | null, records: readonly Unsent[], index: string): string | null {
    const env = { ...process.env, GIT_INDEX_FILE: index };
    if (git(root, parent === null ? ["read-tree", "--empty"] : ["read-tree", parent], { env }) === null) return null;
    let tip = parent;
    let last = parent === null ? null : git(root, ["rev-parse", `${parent}^{tree}`]);
    for (const record of records) {
        const blob = git(root, ["hash-object", "-w", "--stdin"], { input: `${record.line}\n` });
        if (blob === null) return null;
        if (git(root, ["update-index", "--add", "--cacheinfo", `100644,${blob},${record.path}`], { env }) === null) return null;
        const tree = git(root, ["write-tree"], { env });
        if (tree === null) return null;
        if (tree === last) continue;
        last = tree;
        tip = git(root, ["commit-tree", tree, ...(tip === null ? [] : ["-p", tip]), "-m", `suwgate history: ${record.path}`]);
        if (tip === null) return null;
    }
    return tip;
}

function sendOnce(root: string, sentFile: string, records: readonly Unsent[]): boolean {
    const folder = mkdtempSync(path.join(tmpdir(), "suwgate-history-"));
    try {
        for (let attempt = 0; attempt < TRIES; attempt++) {
            fetchHistoryBranch(root);
            const parent = git(root, ["rev-parse", "--verify", "--quiet", FETCHED_REF]);
            const tip = commitsOn(root, parent, records, path.join(folder, "index"));
            if (tip === null) return false;
            if (tip === parent || git(root, ["push", "--quiet", "origin", `${tip}:${HISTORY_REF}`], network) !== null) {
                git(root, ["update-ref", FETCHED_REF, tip]);
                appendFileSync(sentFile, records.map((record) => `${record.id}\n`).join(""));
                return true;
            }
        }
        return false;
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

const PAUSE = new Int32Array(new SharedArrayBuffer(4));
const PAUSE_MS = 100;

function heldFresh(lock: string): boolean {
    const held = statSync(lock, { throwIfNoEntry: false });
    return held !== undefined && Date.now() - held.mtimeMs <= STALE_LOCK_MS;
}

function takeLock(lock: string): boolean {
    for (const until = Date.now() + STALE_LOCK_MS; Date.now() < until; Atomics.wait(PAUSE, 0, 0, PAUSE_MS)) {
        if (!heldFresh(lock)) rmSync(lock, { force: true });
        try {
            closeSync(openSync(lock, "wx"));
            return true;
        } catch {
            continue;
        }
    }
    return false;
}

export type SendOutcome = "sent" | "busy" | "failed" | "off";

export function sendNow(root: string, env: NodeJS.ProcessEnv): SendOutcome {
    const sentFile = inCommonDir(root, SENT_FILE);
    const lock = inCommonDir(root, LOCK_FILE);
    if (!inCloud(env)) return "off";
    if (sentFile === null || lock === null) return "failed";
    for (let records = unsent(root); records.length > 0; records = unsent(root)) {
        if (!takeLock(lock)) return "busy";
        try {
            if (!sendOnce(root, sentFile, records)) return "failed";
        } catch {
            return "failed";
        } finally {
            rmSync(lock, { force: true });
        }
    }
    return "sent";
}

const CLI = fileURLToPath(new URL(`../cli${path.extname(fileURLToPath(import.meta.url))}`, import.meta.url));

export function sendHistory(root: string, env: NodeJS.ProcessEnv): void {
    const lock = inCommonDir(root, LOCK_FILE);
    if (!inCloud(env) || unsent(root).length === 0 || (lock !== null && heldFresh(lock))) return;
    try {
        spawn(process.execPath, [CLI, "history", "send"], { cwd: root, env, detached: true, stdio: "ignore" }).unref();
    } catch {
        return;
    }
}

function readHistoryBranch(root: string): BranchHistory {
    const listing = git(root, ["ls-tree", "-r", FETCHED_REF]) ?? "";
    const blobs = listing
        .split("\n")
        .map((line) => /^\d+ blob (\w+)\t(runs|timing)\//.exec(line))
        .flatMap((found) => (found?.[1] === undefined || found[2] === undefined ? [] : [{ blob: found[1], folder: found[2] as Folder }]));
    if (blobs.length === 0) return { runs: [], events: [] };
    const folderOf = new Map(blobs.map((one) => [one.blob, one.folder]));
    const output = git(root, ["cat-file", "--batch=%(objectname)"], { input: blobs.map((one) => `${one.blob}\n`).join("") }) ?? "";
    const read: Record<Folder, string[]> = { runs: [], timing: [] };
    let folder: Folder | undefined;
    for (const line of output.split("\n")) {
        if (folder !== undefined) read[folder].push(line);
        folder = folder === undefined ? folderOf.get(line) : undefined;
    }
    return { runs: parseRuns(read.runs.join("\n")), events: parseTiming(read.timing.join("\n")) };
}

export function allRecords(root: string): BranchHistory {
    const cloud = readHistoryBranch(root);
    return {
        runs: once([...allRuns(root), ...cloud.runs]),
        events: once([...readTiming(inCommonDir(root, TIMING_FILE)), ...cloud.events]),
    };
}

function once<T extends { id?: string }>(records: readonly T[]): T[] {
    const seen = new Set<string>();
    return records.filter((record) => {
        const key = record.id ?? JSON.stringify(record);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
