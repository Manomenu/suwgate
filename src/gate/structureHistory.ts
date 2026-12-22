import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { isProductCode, type CodeLayout } from "./contract.ts";
import { inCommonDir } from "./history.ts";
import { filesAt, textsAt } from "./mainCode.ts";
import { git } from "../git.ts";
import { partGraphs, structureOf, type Graph, type MeasuredProfile, type PartGraph } from "./structure.ts";
import { days } from "./trend.ts";

const CACHE_FILE = "suwgate-structure-history.json";
const DAY_MS = 24 * 60 * 60 * 1000;

interface PastPart {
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

export function graphsAt(root: string, commit: string, layout: CodeLayout): PartGraph[] {
    const files = filesAt(root, commit);
    const read = textsAt(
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
    );
}

function measuredAt(root: string, commit: string, layout: CodeLayout): CachedPart[] {
    return graphsAt(root, commit, layout)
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
