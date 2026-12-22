import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { isProductCode, type CodeLayout } from "./contract.ts";
import type { CiView } from "./ciHistory.ts";
import { readCiWaits } from "./ciWaits.ts";
import { loadConfig, type Catalog, type Config } from "./config.ts";
import type { Commit } from "./coupling.ts";
import { collectDashboard, hookRows, type DashboardData, type Outdated, type WallCheck } from "./dashboard.ts";
import { dashboardJson } from "./dashboardJson.ts";
import { gardensOf } from "./dashboardGarden.ts";
import { renderDashboard } from "./dashboardPage.ts";
import type { Pull } from "./dashboardSpeed.ts";
import { findingsOf, type MergedView } from "./findings.ts";
import { fixedBy } from "./fixedTests.ts";
import { inCommonDir, suwgateVersion } from "./history.ts";
import { allRecords } from "./historyBranch.ts";
import { git } from "../git.ts";
import { filesAt, MAIN_BRANCH, mainRef, textsAt } from "./mainCode.ts";
import { repositoryRoot } from "./repository.ts";
import type { GateChange } from "./mergedGateChanges.ts";
import type { RuleExceptions } from "./ruleExceptions.ts";
import { graphsAt, pastStructure } from "./structureHistory.ts";
import type { BranchRef, OpenPull, Worktree } from "./dashboardWaiting.ts";

const DASHBOARD_FILE = "suwgate-dashboard.html";
const DAY_MS = 24 * 60 * 60 * 1000;
const COMMIT_MARK = "\u0001";

export interface DashboardRequest {
    cwd: string;
    days: number;
    out: string | undefined;
    now: () => Date;
    catalog: Catalog;
    wall: (root: string) => Promise<readonly WallCheck[]>;
    ci: (root: string, now: Date) => Promise<CiView>;
    merged: (root: string) => Promise<MergedView>;
    exceptions: (root: string, ref: string, lastGarden: string | null, now: Date) => RuleExceptions;
    gateChanges: (merged: MergedView, config: Config, since: Date) => readonly GateChange[];
    online: boolean;
    fetch: (root: string) => void;
    open: (root: string) => Promise<readonly OpenPull[]>;
}

type Prepared = { root: string; config: Config } | { exitCode: 2; text: string };

function repositoryName(root: string): string {
    const remote = git(root, ["remote", "get-url", "origin"])?.trim() ?? "";
    const slug = /[:/]([^/:]+\/[^/:]+?)(?:\.git)?$/.exec(remote)?.[1];
    return slug ?? path.basename(root);
}

function readOptional(file: string): string | null {
    try {
        return readFileSync(file, "utf8");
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
    return { root, config: loaded.config };
}

export function liveBranches(root: string): Set<string> {
    const listed =
        git(root, ["for-each-ref", "--no-merged", mainRef(root), "--format=%(refname)", "refs/heads", "refs/remotes/origin"]) ?? "";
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

function branchRefs(root: string): BranchRef[] {
    const main = mainRef(root);
    const listed =
        git(root, ["for-each-ref", "--format=%(refname)%09%(committerdate:iso-strict)", "refs/heads", "refs/remotes/origin"]) ?? "";
    return listed.split("\n").flatMap((line): BranchRef[] => {
        const [ref = "", at = ""] = line.trim().split("\t");
        const remote = ref.startsWith("refs/remotes/origin/");
        const name = ref.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/origin\//, "");
        if (name === "" || name === "HEAD" || Number.isNaN(Date.parse(at))) return [];
        const ahead = remote ? 0 : Number(git(root, ["rev-list", "--count", `${main}..${ref}`]) ?? "0") || 0;
        return [{ name, remote, lastCommit: new Date(at).toISOString(), ahead }];
    });
}

function worktrees(root: string): Worktree[] {
    const listed = git(root, ["worktree", "list", "--porcelain"]) ?? "";
    return listed
        .split("\n\n")
        .filter((block) => block.trim() !== "")
        .map((block, index) => {
            const lines = block.split("\n");
            const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length) ?? "";
            const branch = lines.find((line) => line.startsWith("branch "))?.slice("branch refs/heads/".length) ?? null;
            return { path, branch, main: index === 0 };
        });
}

function askRules(root: string, home: string = homedir()): string[] {
    const files = [
        path.join(root, ".claude/settings.json"),
        path.join(root, ".claude/settings.local.json"),
        path.join(home, ".claude/settings.json"),
    ];
    return files.flatMap((file) => {
        try {
            const ask = (JSON.parse(readOptional(file) ?? "{}") as { permissions?: { ask?: unknown } }).permissions?.ask;
            return Array.isArray(ask) ? ask.filter((rule): rule is string => typeof rule === "string") : [];
        } catch {
            return [];
        }
    });
}

function masterCommits(root: string): Commit[] {
    const log =
        git(root, ["log", "--first-parent", "--diff-merges=first-parent", "--name-only", `--format=${COMMIT_MARK}%cI`, mainRef(root)]) ??
        "";
    return log
        .split(COMMIT_MARK)
        .slice(1)
        .map((chunk) => {
            const [at = "", ...files] = chunk.split("\n").filter((line) => line !== "");
            return { at: new Date(at).toISOString(), files };
        })
        .reverse();
}

function removedLines(diff: string): Map<string, string[]> {
    const found = new Map<string, string[]>();
    let file: string | null = null;
    for (const line of diff.split("\n")) {
        if (line.startsWith("--- ")) file = line === "--- /dev/null" ? null : line.slice(6);
        const hunk = /^@@ -(\d+)(?:,(\d+))? /.exec(line);
        if (hunk === null || file === null) continue;
        const count = Number(hunk[2] ?? "1");
        if (count > 0) found.set(file, [...(found.get(file) ?? []), `${hunk[1]},+${count}`]);
    }
    return found;
}

export function freshFix(root: string, layout: CodeLayout, pull: Pull, since: string): boolean {
    if (pull.mergeCommit === null) return false;
    const base = `${pull.mergeCommit}^1`;
    const changed = removedLines(
        git(root, ["diff", "-U0", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", base, pull.mergeCommit]) ?? "",
    );
    const limit = Date.parse(since) / 1000;
    return [...changed].some(([file, ranges]) => {
        if (!isProductCode(file, layout)) return false;
        const blame = git(root, ["blame", "--porcelain", "-M", "-C", ...ranges.flatMap((range) => ["-L", range]), base, "--", file]) ?? "";
        return [...blame.matchAll(/^committer-time (\d+)$/gm)].some((found) => Number(found[1]) > limit);
    });
}

const PACKAGE = "@maniumek/suwgate";
const PINNED = /^[\^~]?(\d.*)$/;
const MANIFEST = /^(?:[^/]+\/)?package\.json$/;

function pinOf(manifest: string): string | null {
    try {
        const parsed = JSON.parse(manifest) as Record<string, Record<string, unknown> | undefined>;
        const pin = parsed["devDependencies"]?.[PACKAGE] ?? parsed["dependencies"]?.[PACKAGE];
        return typeof pin === "string" ? (PINNED.exec(pin)?.[1] ?? null) : null;
    } catch {
        return null;
    }
}

function outdated(root: string, ref: string): Outdated | null {
    const manifests = textsAt(
        root,
        ref,
        filesAt(root, ref).filter((file) => MANIFEST.test(file)),
    );
    const main = [...manifests.values()].map(pinOf).find((pin) => pin !== null) ?? null;
    const running = suwgateVersion();
    return main !== null && running.localeCompare(main, "en", { numeric: true }) < 0 ? { running, main } : null;
}

async function collect(request: DashboardRequest, root: string, config: Config): Promise<DashboardData> {
    const now = request.now();
    const ci = await request.ci(root, now);
    request.fetch(root);
    const ref = mainRef(root);
    const { runs, events } = allRecords(root);
    const merged = await request.merged(root);
    const gardens = gardensOf(merged.pulls);
    const lastGarden = gardens.at(-1)?.at ?? null;
    const since = now.getTime() - request.days * DAY_MS;
    const firstMeasured = Math.min(
        ...runs.filter((run) => run.branch === MAIN_BRANCH && run.structure !== undefined).map((run) => Date.parse(run.at)),
    );
    return collectDashboard({
        name: repositoryName(root),
        days: request.days,
        now,
        runs,
        ci,
        ciWaits: readCiWaits(root),
        pulls: { state: merged.state, reason: merged.reason, pulls: merged.pulls },
        liveBranches: liveBranches(root),
        wall: await request.wall(root),
        hooks: hookRows((file) => readOptional(path.join(root, file)), git(root, ["config", "--get", "core.hooksPath"])?.trim() ?? ""),
        events,
        askRules: askRules(root),
        findings: findingsOf(merged),
        fresh: (pull, since) => freshFix(root, config, pull, since),
        code: graphsAt(root, ref, config),
        past: pastStructure(root, ref, config, since, Math.min(now.getTime(), firstMeasured - DAY_MS)),
        commits: masterCommits(root),
        exceptions: request.exceptions(root, ref, lastGarden, now),
        gateChanges: request.gateChanges(merged, config, new Date(lastGarden ?? since)),
        open: await request.open(root),
        branches: branchRefs(root),
        worktrees: worktrees(root),
        fixedBy: fixedBy(root, ref, merged.pulls, request.online),
        outdated: outdated(root, ref),
    });
}

export async function dashboardAsJson(request: DashboardRequest): Promise<{ exitCode: 0 | 2; text: string }> {
    const prepared = prepare(request);
    if ("exitCode" in prepared) return prepared;
    return { exitCode: 0, text: JSON.stringify(dashboardJson(await collect(request, prepared.root, prepared.config))) };
}

export async function dashboard(request: DashboardRequest): Promise<{ exitCode: 0 | 2; text: string }> {
    const prepared = prepare(request);
    if ("exitCode" in prepared) return prepared;
    const html = renderDashboard(await collect(request, prepared.root, prepared.config));
    const target = request.out === undefined ? inCommonDir(prepared.root, DASHBOARD_FILE) : path.resolve(request.cwd, request.out);
    if (target === null) return { exitCode: 2, text: "suwgate dashboard: no place to write the page: pass --out <path>" };
    writeFileSync(target, html);
    return { exitCode: 0, text: target };
}
