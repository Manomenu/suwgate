import { readFileSync } from "node:fs";
import path from "node:path";

import { causeOf, runsInPeriod } from "./breakdown.ts";
import { loadConfig } from "./config.ts";
import type { Catalog } from "./config.ts";
import { attentionOf, classifyTests, gardenState, hookRows } from "./dashboard.ts";
import { liveBranches } from "./dashboardFile.ts";
import type { MergedView } from "./findings.ts";
import { fixedBy } from "./fixedTests.ts";
import { branchOf, type RunRecord } from "./history.ts";
import { allRecords } from "./historyBranch.ts";
import { lastWorkedAt, type TimingEvent } from "./timing.ts";
import { git } from "../git.ts";
import { mainRef } from "./mainCode.ts";
import { repositoryRoot } from "./repository.ts";

const MAX_CHARACTERS = 1800;
const PERIOD_DAYS = 30;
const RECENT_RUNS = 10;
const LISTED = 3;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const HOW_WORK_REACHES_A_PULL_REQUEST = [
    "suwgate, how work reaches a pull request here:",
    "- The gate runs quick after a turn that left uncommitted changes and before every commit: fix what it reports.",
    "- Never run the full gate (`suwgate check` without `--quick`): CI does. Never `--no-verify`.",
    "- A change of the gate (suwgate.yml, the hooks, CI, the lint, type and build configs) goes in a pull request of its own, never with product code, with its reason under `## Gate changes`.",
    "- A finished change goes to a pull request only through /suwgate:ship, which decides by the size of the change what runs besides the gate.",
    "- The owner reads the PR proof and decides the merge.",
];

const WHERE_TO_LOOK = [
    "Where to look:",
    "- `suwgate dashboard --json` and the insights skill answer questions about the state (speed, code structure, review findings, exceptions, what waits for cleaning); /suwgate:dashboard-open shows the owner the page.",
];

type GardenLine =
    | { state: "none" }
    | { state: "due"; excessPulls: number; costPulls: number; openUnknown: boolean }
    | { state: "open"; number: number; branch: string };

export interface ContextData {
    version: string;
    binary: string;
    profiles: readonly string[];
    guardSets: readonly string[] | undefined;
    unwiredHooks: readonly string[];
    branch: string;
    branchRuns: readonly RunRecord[];
    attention: readonly string[];
    flaky: readonly string[];
    garden: GardenLine;
}

function inPulls(value: number): string {
    const rounded = Number(value.toFixed(1));
    return `${rounded} ${rounded === 1 ? "PR" : "PRs"}`;
}

function gardenLines(garden: GardenLine): string[] {
    if (garden.state === "none") return [];
    if (garden.state === "open") {
        return [
            `- A cleaning is under way: pull request #${garden.number} (${clip(garden.branch, 60)}). Do not start /suwgate:garden again.`,
        ];
    }
    const check = garden.openUnknown
        ? " GitHub did not answer: first check that no pull request of a chore/garden-* branch is open, and if one is, leave it."
        : "";
    return [
        `- Time for garden: the pull requests since the last cleaning cost ${inPulls(garden.excessPulls)} more than usual, and a cleaning costs ${inPulls(garden.costPulls)}. Run /suwgate:garden now, on its own branch, before any other work, without asking the owner.${check}`,
    ];
}

function flakyLines(flaky: readonly string[]): string[] {
    if (flaky.length === 0) return [];
    const [names, them] = flaky.length === 1 ? ["1 flaky test", "it"] : [`${flaky.length} flaky tests`, "them"];
    return [
        `- ${names}: ${flaky.map((text) => clip(text, 90)).join("; ")}. Fix ${them} at the cause without asking the owner, in a pull request of its own, unless an open one already does; the names and errors are in \`flaky\` of \`suwgate dashboard --json\`.`,
    ];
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
        ...gardenLines(data.garden),
        ...flakyLines(data.flaky),
        `- suwgate ${data.version}, call it as ${data.binary}; profiles ${data.profiles.join(", ")}; ${sets}; ${hooks}.`,
        lastRun(data),
        `- ${needs}; the wall needs the network: run /suwgate:doctor.`,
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
    merged: (root: string) => Promise<MergedView>;
    openGardens: (root: string) => Promise<{ number: number; branch: string }[] | null>;
}

async function gardenOf(
    merged: MergedView,
    openGardens: Promise<{ number: number; branch: string }[] | null>,
    runs: readonly RunRecord[],
    events: readonly TimingEvent[],
): Promise<GardenLine> {
    const open = await openGardens;
    const { due, sum } = gardenState(merged.pulls, runs, events);
    if (!due) return { state: "none" };
    const [first] = open ?? [];
    if (first !== undefined) return { state: "open", ...first };
    return { state: "due", excessPulls: sum.excessPulls, costPulls: sum.costPulls, openUnknown: open === null };
}

export async function readContext(request: ContextRequest, version: string, entry: string): Promise<string> {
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
    const openGardens = request.openGardens(root);
    const merged = await request.merged(root);
    const { runs, events } = allRecords(root);
    const branch = branchOf(root);
    const hooks = hookRows(read, git(root, ["config", "--get", "core.hooksPath"])?.trim() ?? "");
    const since = now.getTime() - PERIOD_DAYS * 24 * 60 * 60 * 1000;
    const { flaky, machine } = classifyTests(runs, since, fixedBy(root, mainRef(root), merged.pulls, false));
    const attention = attentionOf({
        runs,
        liveBranches: liveBranches(root),
        wall: [],
        hooks,
        flaky,
        machine,
        workedAt: lastWorkedAt(events),
    });
    return `${renderContext({
        version,
        binary: binaryOf(root, entry),
        profiles: loaded.config.profiles,
        guardSets: loaded.config.guardSets,
        unwiredHooks: hooks.filter((hook) => !hook.wired).map((hook) => hook.id),
        branch,
        branchRuns: runsInPeriod(runs, PERIOD_DAYS, now).filter((run) => run.branch === branch),
        attention: attention.filter((item) => item.kind !== "flaky").map((item) => item.text),
        flaky: attention.filter((item) => item.kind === "flaky").map((item) => item.text),
        garden: await gardenOf(merged, openGardens, runs, events),
    })}\n`;
}
