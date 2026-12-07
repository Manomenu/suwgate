import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { allRuns, firstLine, gh, type CiView, type Gh } from "./ciHistory.ts";
import { loadConfig, type Catalog } from "./config.ts";
import {
    collectDashboard,
    hookRows,
    type DashboardData,
    type GardenView,
    type MergedPull,
    type PullsView,
    type WallCheck,
} from "./dashboard.ts";
import { dashboardJson } from "./dashboardJson.ts";
import { renderDashboard } from "./dashboardPage.ts";
import { inCommonDir } from "./history.ts";
import { git, repositoryRoot } from "./repository.ts";
import { readTiming, summarizeTiming, TIMING_FILE } from "./timing.ts";

const DASHBOARD_FILE = "suwgate-dashboard.html";
const MAIN_BRANCH = "master";
const PULL_LIMIT = "1000";

export const GARDEN_FILE = "suwgate-garden.jsonl";

export interface DashboardRequest {
    cwd: string;
    days: number;
    out: string | undefined;
    now: () => Date;
    catalog: Catalog;
    wall: (root: string) => Promise<readonly WallCheck[]>;
    ci: (root: string, now: Date) => Promise<CiView>;
    pulls: (root: string, since: Date) => Promise<PullsView>;
    garden: (file: string | null) => GardenView | null;
}

type Prepared = { root: string } | { exitCode: 2; text: string };

function repositoryName(root: string): string {
    const remote = git(root, ["remote", "get-url", "origin"])?.trim() ?? "";
    const slug = /[:/]([^/:]+\/[^/:]+?)(?:\.git)?$/.exec(remote)?.[1];
    return slug ?? path.basename(root);
}

function readOptional(root: string, file: string): string | null {
    try {
        return readFileSync(path.join(root, file), "utf8");
    } catch {
        return null;
    }
}

function prepare(request: DashboardRequest): Prepared {
    const root = repositoryRoot(request.cwd);
    if (root === null) {
        return { exitCode: 2, text: `suwgate dashboard: ${request.cwd} is not inside a git repository: run it in a checkout` };
    }
    const loaded = loadConfig(root, request.catalog);
    if ("problems" in loaded) {
        return {
            exitCode: 2,
            text: ["suwgate dashboard: suwgate.yml is not valid:", ...loaded.problems.map((line) => `  ${line}`)].join("\n"),
        };
    }
    return { root };
}

export function changesSinceCleaning(root: string, garden: GardenView | null): number {
    const main =
        git(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${MAIN_BRANCH}`]) === null
            ? MAIN_BRANCH
            : `origin/${MAIN_BRANCH}`;
    const since = garden === null ? [] : [`--since=${garden.at}`];
    const counted = Number(git(root, ["rev-list", "--count", "--first-parent", ...since, main])?.trim());
    return Number.isInteger(counted) ? counted : 0;
}

export function liveBranches(root: string): Set<string> {
    const listed =
        git(root, ["for-each-ref", "--no-merged", MAIN_BRANCH, "--format=%(refname)", "refs/heads", "refs/remotes/origin"]) ?? "";
    return new Set(
        listed
            .split("\n")
            .map((ref) =>
                ref
                    .trim()
                    .replace(/^refs\/heads\//, "")
                    .replace(/^refs\/remotes\/origin\//, ""),
            )
            .filter((branch) => branch !== "" && branch !== "HEAD" && branch !== MAIN_BRANCH),
    );
}

function pullOf(value: unknown): MergedPull | null {
    if (typeof value !== "object" || value === null) return null;
    const item = value as Record<string, unknown>;
    const { number, headRefName, createdAt, mergedAt } = item;
    if (typeof number !== "number" || typeof headRefName !== "string" || typeof createdAt !== "string" || typeof mergedAt !== "string")
        return null;
    return { number, branch: headRefName, createdAt, mergedAt };
}

export async function mergedPulls(root: string, since: Date, run: Gh = gh): Promise<PullsView> {
    const result = await run(root, [
        "pr",
        "list",
        "--state",
        "merged",
        "--search",
        `merged:>=${since.toISOString().slice(0, 10)}`,
        "--json",
        "number,headRefName,createdAt,mergedAt",
        "--limit",
        PULL_LIMIT,
    ]);
    if (!result.ok) return { state: "unavailable", reason: firstLine(result.stderr), pulls: [] };
    try {
        const parsed: unknown = JSON.parse(result.stdout);
        const pulls = Array.isArray(parsed) ? parsed.flatMap((item) => pullOf(item) ?? []) : [];
        return { state: "read", reason: "", pulls };
    } catch {
        return { state: "unavailable", reason: "gh answered something that is not a list of pull requests", pulls: [] };
    }
}

async function collect(request: DashboardRequest, root: string): Promise<DashboardData> {
    const now = request.now();
    const ci = await request.ci(root, now);
    const runs = allRuns(root);
    const garden = request.garden(inCommonDir(root, GARDEN_FILE));
    const pulls = await request.pulls(root, new Date(Math.min(now.getTime(), ...runs.map((run) => Date.parse(run.at)))));
    return collectDashboard({
        name: repositoryName(root),
        days: request.days,
        now,
        runs,
        ci,
        pulls,
        liveBranches: liveBranches(root),
        wall: await request.wall(root),
        hooks: hookRows((file) => readOptional(root, file), git(root, ["config", "--get", "core.hooksPath"])?.trim() ?? ""),
        garden,
        mainChanges: changesSinceCleaning(root, garden),
        timing: summarizeTiming(readTiming(inCommonDir(root, TIMING_FILE)), request.days, now),
    });
}

export async function dashboardAsJson(request: DashboardRequest): Promise<{ exitCode: 0 | 2; text: string }> {
    const prepared = prepare(request);
    if ("exitCode" in prepared) return prepared;
    return { exitCode: 0, text: JSON.stringify(dashboardJson(await collect(request, prepared.root))) };
}

export async function dashboard(request: DashboardRequest): Promise<{ exitCode: 0 | 2; text: string }> {
    const prepared = prepare(request);
    if ("exitCode" in prepared) return prepared;
    const html = renderDashboard(await collect(request, prepared.root));
    const target = request.out === undefined ? inCommonDir(prepared.root, DASHBOARD_FILE) : path.resolve(request.cwd, request.out);
    if (target === null) return { exitCode: 2, text: "suwgate dashboard: no place to write the page: pass --out <path>" };
    writeFileSync(target, html);
    return { exitCode: 0, text: target };
}
