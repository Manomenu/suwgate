import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { loadConfig, type Catalog } from "./config.ts";
import { collectDashboard, type GardenView, type PluginView, type WallCheck } from "./dashboard.ts";
import { renderDashboard } from "./dashboardPage.ts";
import { inCommonDir, readRuns } from "./history.ts";
import { git, repositoryFiles, repositoryRoot } from "./repository.ts";

const DASHBOARD_FILE = "suwgate-dashboard.html";
export const GARDEN_FILE = "suwgate-garden.jsonl";

export interface DashboardRequest {
    cwd: string;
    days: number;
    out: string | undefined;
    now: Date;
    catalog: Catalog;
    wall: (root: string) => Promise<readonly WallCheck[]>;
    criterionIds: (spec: string) => string[];
    plugin: (root: string) => PluginView | null;
    garden: (file: string | null) => GardenView | null;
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

export async function dashboard(request: DashboardRequest): Promise<{ exitCode: 0 | 2; text: string }> {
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
    const html = renderDashboard(
        collectDashboard({
            name: repositoryName(root),
            days: request.days,
            now: request.now,
            runs: readRuns(root),
            config: loaded.config,
            catalog: request.catalog,
            wall: await request.wall(root),
            files: repositoryFiles(root),
            read: (file) => readOptional(root, file),
            hooksPath: git(root, ["config", "--get", "core.hooksPath"])?.trim() ?? "",
            criterionIds: request.criterionIds,
            plugin: request.plugin(root),
            garden: request.garden(inCommonDir(root, GARDEN_FILE)),
        }),
    );
    const target = request.out === undefined ? inCommonDir(root, DASHBOARD_FILE) : path.resolve(request.cwd, request.out);
    if (target === null) return { exitCode: 2, text: "suwgate dashboard: no place to write the page: pass --out <path>" };
    writeFileSync(target, html);
    return { exitCode: 0, text: target };
}
