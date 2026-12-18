import type { Graph } from "./structure.ts";

export const CHANCE = 0.01;
const WORST_FILES = 10;

export interface Commit {
    at: string;
    files: string[];
}

export interface CoupledPair {
    files: [string, string];
    commits: number;
}

export interface WorstFile {
    file: string;
    changes: number;
    reach: number;
    tangledWith: string[];
    coupledWith: string[];
}

function reachable(graph: Graph, from: string): Set<string> {
    const seen = new Set([from]);
    const queue = [from];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
        for (const to of graph.get(next) ?? []) {
            if (seen.has(to)) continue;
            seen.add(to);
            queue.push(to);
        }
    }
    return seen;
}

function reversed(graph: Graph): Graph {
    const back = new Map<string, string[]>([...graph.keys()].map((file) => [file, []]));
    for (const [from, targets] of graph) for (const to of targets) back.get(to)?.push(from);
    return back;
}

function inWindow(commits: readonly Commit[], from: string | null, to: string): Commit[] {
    return commits.filter((commit) => (from === null || commit.at > from) && commit.at <= to);
}

function logFactorials(count: number): number[] {
    const table = [0];
    for (let value = 1; value <= count; value++) table.push((table[value - 1] ?? 0) + Math.log(value));
    return table;
}

export function chanceOfTogether(commits: number, changesOfA: number, changesOfB: number, together: number): number {
    const log = logFactorials(commits);
    const choose = (all: number, some: number): number => (log[all] ?? 0) - (log[some] ?? 0) - (log[all - some] ?? 0);
    const total = choose(commits, changesOfB);
    let chance = 0;
    for (let shared = together; shared <= Math.min(changesOfA, changesOfB); shared++) {
        if (changesOfB - shared > commits - changesOfA) continue;
        chance += Math.exp(choose(changesOfA, shared) + choose(commits - changesOfA, changesOfB - shared) - total);
    }
    return chance;
}

export function hiddenCoupling(commits: readonly Commit[], graph: Graph, to: string): CoupledPair[] {
    const together = new Map<string, number>();
    const changes = new Map<string, number>();
    const born = new Set<string>();
    let window = 0;
    for (const commit of inWindow(commits, null, to)) {
        const touched = [...new Set(commit.files.filter((file) => graph.has(file)))].sort();
        const files = touched.filter((file) => born.has(file));
        touched.forEach((file) => born.add(file));
        if (files.length === 0) continue;
        window++;
        files.forEach((a, i) => {
            changes.set(a, (changes.get(a) ?? 0) + 1);
            for (const b of files.slice(i + 1)) together.set(`${a}\n${b}`, (together.get(`${a}\n${b}`) ?? 0) + 1);
        });
    }
    const reach = new Map<string, Set<string>>();
    const reachOf = (file: string): Set<string> => {
        const known = reach.get(file) ?? reachable(graph, file);
        reach.set(file, known);
        return known;
    };
    return [...together]
        .flatMap(([key, commitsTogether]): CoupledPair[] => {
            const [a = "", b = ""] = key.split("\n");
            if (chanceOfTogether(window, changes.get(a) ?? 0, changes.get(b) ?? 0, commitsTogether) >= CHANCE) return [];
            return reachOf(a).has(b) || reachOf(b).has(a) ? [] : [{ files: [a, b], commits: commitsTogether }];
        })
        .sort((x, y) => y.commits - x.commits || x.files[0].localeCompare(y.files[0]) || x.files[1].localeCompare(y.files[1]));
}

export function worstFiles(
    commits: readonly Commit[],
    graph: Graph,
    from: string | null,
    to: string,
    tangledWith: ReadonlyMap<string, readonly string[]>,
    pairs: readonly CoupledPair[],
): WorstFile[] {
    const changes = new Map<string, number>();
    for (const commit of inWindow(commits, from, to))
        for (const file of new Set(commit.files)) if (graph.has(file)) changes.set(file, (changes.get(file) ?? 0) + 1);
    const back = reversed(graph);
    return [...changes]
        .map(([file, count]) => ({
            file,
            changes: count,
            reach: reachable(back, file).size,
            tangledWith: [...(tangledWith.get(file) ?? [])],
            coupledWith: pairs.flatMap((pair) =>
                pair.files[0] === file ? [pair.files[1]] : pair.files[1] === file ? [pair.files[0]] : [],
            ),
        }))
        .filter((one) => one.changes * one.reach > 1)
        .sort((a, b) => b.changes * b.reach - a.changes * a.reach || a.file.localeCompare(b.file))
        .slice(0, WORST_FILES);
}
