import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { isProductCode, type CodeLayout } from "./changeKind.ts";
import { inCommonDir } from "./history.ts";
import { git } from "./repository.ts";
import { partGraphs, structureOf, type Graph, type MeasuredProfile } from "./structure.ts";
import { days } from "./trend.ts";

const CACHE_FILE = "suwgate-structure-history.json";
const DAY_MS = 24 * 60 * 60 * 1000;
const READ_BUFFER_BYTES = 1024 * 1024 * 1024;

export interface PastPart {
    profile: MeasuredProfile;
    files: number;
    reach: number;
    tangle: string[];
    graph: Graph;
}

export interface PastDay {
    at: string;
    parts: PastPart[];
}

interface CachedPart {
    profile: MeasuredProfile;
    files: string[];
    edges: number[][];
}

type Cache = Record<string, CachedPart[]>;

function packed(profile: MeasuredProfile, graph: Graph): CachedPart {
    const files = [...graph.keys()].sort();
    const position = new Map(files.map((file, index) => [file, index]));
    return { profile, files, edges: files.map((file) => (graph.get(file) ?? []).flatMap((to) => position.get(to) ?? [])) };
}

function unpacked(part: CachedPart): PastPart {
    const graph: Graph = new Map(part.files.map((file, index) => [file, (part.edges[index] ?? []).map((to) => part.files[to] ?? "")]));
    const { files, reach, tangle } = structureOf(graph);
    return { profile: part.profile, files, reach, tangle, graph };
}

function readCache(file: string | null): Cache {
    if (file === null) return {};
    try {
        const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
        return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Cache) : {};
    } catch {
        return {};
    }
}

function writeCache(file: string | null, cache: Cache): void {
    if (file === null) return;
    writeFileSync(`${file}.tmp`, JSON.stringify(cache));
    renameSync(`${file}.tmp`, file);
}

function blobs(root: string, commit: string, files: readonly string[]): Map<string, string> {
    const output = execFileSync("git", ["cat-file", "--batch"], {
        cwd: root,
        input: files.map((file) => `${commit}:${file}\n`).join(""),
        maxBuffer: READ_BUFFER_BYTES,
        stdio: ["pipe", "pipe", "ignore"],
    });
    const found = new Map<string, string>();
    let offset = 0;
    for (const file of files) {
        const end = output.indexOf(10, offset);
        const size = Number(/^\S+ blob (\d+)$/.exec(output.toString("utf8", offset, end))?.[1] ?? -1);
        offset = end + 1;
        if (size < 0) continue;
        found.set(file, output.toString("utf8", offset, offset + size));
        offset += size + 1;
    }
    return found;
}

function measuredAt(root: string, commit: string, layout: CodeLayout): CachedPart[] {
    const files = (git(root, ["ls-tree", "-r", "-z", "--name-only", commit]) ?? "").split("\0").filter((file) => file !== "");
    const read = blobs(
        root,
        commit,
        files.filter((file) => isProductCode(file, layout) || path.posix.basename(file) === "tsconfig.json"),
    );
    return partGraphs(
        (file) => {
            const text = read.get(file);
            if (text === undefined) throw new Error(`${file} is not in ${commit}`);
            return text;
        },
        layout.profiles,
        layout.directories,
        files,
    )
        .filter(({ graph }) => graph.size > 0)
        .map(({ profile, graph }) => packed(profile, graph));
}

function lastCommitOfEachDay(root: string, ref: string, from: number, to: number): { at: string; commit: string }[] {
    const log = (git(root, ["log", "--first-parent", "--format=%H %cI", ref]) ?? "").split("\n").flatMap((line) => {
        const [commit = "", at = ""] = line.split(" ");
        return commit === "" ? [] : [{ commit, at: Date.parse(at) }];
    });
    return days(from, to).flatMap((day) => {
        const last = log.find((entry) => entry.at < day + DAY_MS);
        return last === undefined ? [] : [{ at: new Date(day).toISOString(), commit: last.commit }];
    });
}

export function pastStructure(root: string, ref: string, layout: CodeLayout, from: number, to: number): PastDay[] {
    const wanted = lastCommitOfEachDay(root, ref, from, to);
    if (wanted.length === 0) return [];
    const file = inCommonDir(root, CACHE_FILE);
    const cache = readCache(file);
    const missing = [...new Set(wanted.map((day) => day.commit))].filter((commit) => cache[commit] === undefined);
    for (const commit of missing) cache[commit] = measuredAt(root, commit, layout);
    if (missing.length > 0) writeCache(file, cache);
    const unpackedOf = new Map<string, PastPart[]>();
    return wanted.map(({ at, commit }) => {
        const parts = unpackedOf.get(commit) ?? (cache[commit] ?? []).map(unpacked);
        unpackedOf.set(commit, parts);
        return { at, parts };
    });
}
