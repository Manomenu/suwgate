import { readFileSync } from "node:fs";
import path from "node:path";

import { causeOf, runsInPeriod } from "./breakdown.ts";
import { loadConfig } from "./config.ts";
import type { Catalog } from "./config.ts";
import { attentionOf, flakyTests, hookRows, type GardenView } from "./dashboard.ts";
import { changesSinceCleaning, GARDEN_FILE, liveBranches } from "./dashboardFile.ts";
import { allRuns } from "./ciHistory.ts";
import { branchOf, inCommonDir, type RunRecord } from "./history.ts";
import { lastWorkedAt, readTiming, TIMING_FILE } from "./timing.ts";
import { git, repositoryRoot } from "./repository.ts";

const MAX_CHARACTERS = 1800;
const PERIOD_DAYS = 30;
const RECENT_RUNS = 10;
const LISTED = 3;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const HOW_WORK_REACHES_A_PULL_REQUEST = [
    "suwgate, how work reaches a pull request here:",
    "- The gate runs quick after a turn that left uncommitted changes and before every commit: fix what it reports.",
    "- Never run the full gate (`suwgate check` without `--quick`): CI does. Never `--no-verify`, never edit the gate.",
    "- A finished change goes to a pull request only through /suwgate:ship, which decides by the size of the change what runs besides the gate.",
    "- The owner reads the PR proof and decides the merge.",
];

const WHERE_TO_LOOK = [
    "Where to look:",
    "- `suwgate dashboard --json` and the insights skill answer questions about the state; /suwgate:dashboard-open shows the owner the page.",
];

export interface ContextData {
    version: string;
    binary: string;
    profiles: readonly string[];
    guardSets: readonly string[] | undefined;
    unwiredHooks: readonly string[];
    branch: string;
    branchRuns: readonly RunRecord[];
    attention: readonly string[];
    cleaningDue: string | null;
}

function clip(text: string, length: number): string {
    return text.length <= length ? text : `${text.slice(0, length - 3)}...`;
}

function stamp(iso: string): string {
    const date = new Date(iso);
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()] ?? ""} ${iso.slice(11, 16)} UTC`;
}

function lastRun(data: ContextData): string {
    const recent = data.branchRuns.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, RECENT_RUNS);
    const [last] = recent;
    if (last === undefined) return `- Branch ${clip(data.branch, 60)}: no run recorded here yet.`;
    const red = recent.filter((run) => run.verdict === "red").length;
    const verdict = last.verdict === "red" ? `red, stopped by ${clip(causeOf(last), 80)}` : "green";
    return `- Branch ${clip(data.branch, 60)}: last run ${stamp(last.at)}, ${verdict}; red runs among the last ${recent.length} here: ${red}.`;
}

export function renderContext(data: ContextData): string {
    const sets =
        data.guardSets === undefined
            ? "all guard sets"
            : data.guardSets.length === 0
              ? "no guard set"
              : `guard sets ${data.guardSets.join(", ")}`;
    const hooks = data.unwiredHooks.length === 0 ? "all five hooks wired" : `hooks not wired here: ${data.unwiredHooks.join(", ")}`;
    const needs =
        data.attention.length === 0
            ? "nothing from the runs or the hooks needs the owner"
            : `${data.attention.length} thing${data.attention.length === 1 ? "" : "s"} from the runs and the hooks need the owner: ${data.attention
                  .slice(0, LISTED)
                  .map((text) => clip(text, 90))
                  .join("; ")}`;
    const text = [
        ...HOW_WORK_REACHES_A_PULL_REQUEST,
        "This repository now:",
        `- suwgate ${data.version}, call it as ${data.binary}; profiles ${data.profiles.join(", ")}; ${sets}; ${hooks}.`,
        lastRun(data),
        `- ${needs}; the wall needs the network: run /suwgate:doctor.`,
        ...(data.cleaningDue === null
            ? []
            : [
                  `- The cleaning is due (${data.cleaningDue}): offer the owner once, in one line, to run /suwgate:garden on a branch of its own; it ends in small pull requests through /suwgate:ship.`,
              ]),
        ...WHERE_TO_LOOK,
    ].join("\n");
    return clip(text, MAX_CHARACTERS);
}

function binaryOf(root: string, entry: string): string {
    const relative = path.relative(root, entry);
    return relative.startsWith("..") || relative.includes("node_modules")
        ? "the repository's own `suwgate` (node_modules)"
        : `\`node ${relative}\``;
}

export interface ContextRequest {
    cwd: string;
    now: () => Date;
    catalog: Catalog;
    garden: (file: string | null) => GardenView | null;
}

export function readContext(request: ContextRequest, version: string, entry: string): string {
    const root = repositoryRoot(request.cwd);
    if (root === null) return "";
    const loaded = loadConfig(root, request.catalog);
    if ("problems" in loaded) return "";
    const read = (file: string): string | null => {
        try {
            return readFileSync(path.join(root, file), "utf8");
        } catch {
            return null;
        }
    };
    const now = request.now();
    const runs = allRuns(root);
    const garden = request.garden(inCommonDir(root, GARDEN_FILE));
    const branch = branchOf(root);
    const hooks = hookRows(read, git(root, ["config", "--get", "core.hooksPath"])?.trim() ?? "");
    const attention = attentionOf({
        runs,
        liveBranches: liveBranches(root),
        wall: [],
        hooks,
        garden,
        mainChanges: changesSinceCleaning(root, garden),
        flaky: flakyTests(runs, PERIOD_DAYS, now).tests,
        now,
        workedAt: lastWorkedAt(readTiming(inCommonDir(root, TIMING_FILE))),
    });
    return `${renderContext({
        version,
        binary: binaryOf(root, entry),
        profiles: loaded.config.profiles,
        guardSets: loaded.config.guardSets,
        unwiredHooks: hooks.filter((hook) => !hook.wired).map((hook) => hook.id),
        branch,
        branchRuns: runsInPeriod(runs, PERIOD_DAYS, now).filter((run) => run.branch === branch),
        attention: attention.map((item) => item.text),
        cleaningDue: attention.find((item) => item.kind === "cleaning")?.text ?? null,
    })}\n`;
}
