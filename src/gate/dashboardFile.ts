import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { allRuns, CI_HISTORY_FILE, syncedTo, type CiView } from "./ciHistory.ts";
import { CONFIG_FILE, loadConfig, type Catalog, type Config } from "./config.ts";
import { collectDashboard, type DashboardData, type GardenView, type PluginView, type TimingView, type WallCheck } from "./dashboard.ts";
import { dashboardJson } from "./dashboardJson.ts";
import { renderDashboard } from "./dashboardPage.ts";
import { HISTORY_FILE, inCommonDir, readRuns } from "./history.ts";
import { git, repositoryFiles, repositoryRoot } from "./repository.ts";

const DASHBOARD_FILE = "suwgate-dashboard.html";
const SPECS_FOLDER = "docs/visual/spec";
const WALL_TTL_MS = 5 * 60 * 1000;

export const GARDEN_FILE = "suwgate-garden.jsonl";
export const TIMING_FILE = "suwgate-timing.jsonl";

export interface DashboardRequest {
    cwd: string;
    days: number;
    out: string | undefined;
    now: () => Date;
    catalog: Catalog;
    extraFiles: readonly string[];
    wall: (root: string) => Promise<readonly WallCheck[]>;
    ci: (root: string, now: Date) => Promise<CiView>;
    criterionIds: (spec: string) => string[];
    plugin: (root: string) => PluginView | null;
    garden: (file: string | null) => GardenView | null;
    timing: (file: string | null, days: number, now: Date) => TimingView;
}

interface Wall {
    checks: readonly WallCheck[];
    checkedAt: Date;
}

type Prepared = { root: string; config: Config } | { exitCode: 2; text: string };

export interface LiveSources {
    page: () => Promise<string>;
    fingerprint: () => string;
}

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
    return { root, config: loaded.config };
}

function collect(request: DashboardRequest, root: string, config: Config, wall: Wall, ci: CiView, live: boolean): DashboardData {
    return collectDashboard({
        name: repositoryName(root),
        days: request.days,
        now: request.now(),
        runs: ci.state === "off" ? readRuns(root) : allRuns(root),
        ci,
        config,
        catalog: request.catalog,
        wall: wall.checks,
        wallCheckedAt: wall.checkedAt,
        live,
        files: repositoryFiles(root),
        read: (file) => readOptional(root, file),
        hooksPath: git(root, ["config", "--get", "core.hooksPath"])?.trim() ?? "",
        criterionIds: request.criterionIds,
        plugin: request.plugin(root),
        garden: request.garden(inCommonDir(root, GARDEN_FILE)),
        timing: request.timing(inCommonDir(root, TIMING_FILE), request.days, request.now()),
    });
}

export async function dashboardAsJson(request: DashboardRequest): Promise<{ exitCode: 0 | 2; text: string }> {
    const prepared = prepare(request);
    if ("exitCode" in prepared) return prepared;
    const wall = { checks: await request.wall(prepared.root), checkedAt: request.now() };
    const ci = await request.ci(prepared.root, request.now());
    return { exitCode: 0, text: JSON.stringify(dashboardJson(collect(request, prepared.root, prepared.config, wall, ci, false))) };
}

export async function dashboard(request: DashboardRequest): Promise<{ exitCode: 0 | 2; text: string }> {
    const prepared = prepare(request);
    if ("exitCode" in prepared) return prepared;
    const { root, config } = prepared;
    const wall = { checks: await request.wall(root), checkedAt: request.now() };
    const html = renderDashboard(collect(request, root, config, wall, await request.ci(root, request.now()), false));
    const target = request.out === undefined ? inCommonDir(root, DASHBOARD_FILE) : path.resolve(request.cwd, request.out);
    if (target === null) return { exitCode: 2, text: "suwgate dashboard: no place to write the page: pass --out <path>" };
    writeFileSync(target, html);
    return { exitCode: 0, text: target };
}

function cachedWall(read: () => Promise<readonly WallCheck[]>, now: () => Date) {
    let current: Wall | null = null;
    let pending: Promise<Wall> | null = null;
    const expired = () => current === null || now().getTime() - current.checkedAt.getTime() >= WALL_TTL_MS;
    return {
        stamp: () => (expired() ? "due" : String(current?.checkedAt.getTime())),
        get: async (): Promise<Wall> => {
            if (current !== null && !expired()) return current;
            pending ??= read()
                .then((checks) => {
                    current = { checks, checkedAt: now() };
                    return current;
                })
                .finally(() => {
                    pending = null;
                });
            return await pending;
        },
    };
}

function backgroundCi(read: () => Promise<CiView>, before: string | null, now: () => Date) {
    let current: CiView = { state: "syncing", syncedTo: before, reason: "" };
    let finishedAt = 0;
    let pending = false;
    return {
        get: (): CiView => {
            if (!pending && now().getTime() - finishedAt >= WALL_TTL_MS) {
                pending = true;
                read()
                    .then((view) => {
                        current = view;
                    })
                    .catch((error: unknown) => {
                        current = {
                            state: "unavailable",
                            syncedTo: current.syncedTo,
                            reason: error instanceof Error ? error.message : String(error),
                        };
                    })
                    .finally(() => {
                        finishedAt = now().getTime();
                        pending = false;
                    });
            }
            return current;
        },
    };
}

function fileStamp(file: string): string {
    try {
        const found = statSync(file);
        return `${file}:${found.size}:${found.mtimeMs}`;
    } catch {
        return `${file}:-`;
    }
}

function folderStamps(folder: string): string[] {
    try {
        return readdirSync(folder)
            .toSorted()
            .map((name) => fileStamp(path.join(folder, name)));
    } catch {
        return [];
    }
}

export function liveSources(request: DashboardRequest): LiveSources | { exitCode: 2; text: string } {
    const prepared = prepare(request);
    if ("exitCode" in prepared) return prepared;
    const { root } = prepared;
    const wall = cachedWall(() => request.wall(root), request.now);
    const ci = backgroundCi(() => request.ci(root, request.now()), syncedTo(root), request.now);
    const watched = [
        inCommonDir(root, HISTORY_FILE),
        inCommonDir(root, CI_HISTORY_FILE),
        inCommonDir(root, GARDEN_FILE),
        inCommonDir(root, TIMING_FILE),
        path.join(root, CONFIG_FILE),
        path.join(root, ".claude", "settings.json"),
        path.join(root, "criteria.json"),
        ...request.extraFiles,
    ];
    return {
        page: async () => {
            const current = prepare(request);
            if ("exitCode" in current) throw new Error(current.text);
            return renderDashboard(collect(request, root, current.config, await wall.get(), ci.get(), true));
        },
        fingerprint: () =>
            createHash("sha1")
                .update(
                    [
                        ...watched.map((file) => (file === null ? "-" : fileStamp(file))),
                        ...folderStamps(path.join(root, SPECS_FOLDER)),
                        wall.stamp(),
                        JSON.stringify(ci.get()),
                        request.now().toISOString().slice(0, 10),
                    ].join("\n"),
                )
                .digest("hex")
                .slice(0, 16),
    };
}
