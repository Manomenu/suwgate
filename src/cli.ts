#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { check, step } from "./gate/check.ts";
import type { SlowTestsSteps } from "./dev/slowTests.ts";
import type { ApiDiscovery } from "./dev/apiTypes.ts";
import { dev, realEnvironment } from "./dev/index.ts";
import { Failure } from "./dev/process.ts";
import { loadConfig, type Catalog, type Config } from "./gate/config.ts";
import { allSteps } from "./gate/plan.ts";
import { allRuns, ghWithin, RETENTION_DAYS, syncCi, type CiView } from "./gate/ciHistory.ts";
import { syncCiWaits } from "./gate/ciWaits.ts";
import { inCommonDir, suwgateVersion, type RunMode, type RunSource, type ShipFacts } from "./gate/history.ts";
import { readContext } from "./gate/context.ts";
import { dashboard, dashboardAsJson } from "./gate/dashboardFile.ts";
import { cachedPulls, openGardenPulls, readMergedPulls, readOpenPulls, type MergedView } from "./gate/findings.ts";
import { gateChangesOf } from "./gate/mergedGateChanges.ts";
import { ruleExceptions } from "./gate/ruleExceptions.ts";
import { openInBrowser } from "./gate/openInBrowser.ts";
import { fetchMain } from "./gate/mainCode.ts";
import { recordTiming, TIMING_FILE } from "./gate/timing.ts";
import { fetchHistoryBranch, sendHistory, sendNow } from "./gate/historyBranch.ts";
import { formatStats, summarize } from "./gate/stats.ts";
import { formatReviewKinds, REVIEW_KINDS } from "./gate/reviewKinds.ts";
import { GARDEN_FILE, PROFILES } from "./gate/contract.ts";
import { git } from "./git.ts";
import { changedFiles, repositoryFiles, repositoryRoot } from "./gate/repository.ts";
import {
    confirmReworded,
    editNotice,
    guards,
    gateFilesOf,
    isGate,
    readGardenRegistry,
    SHARED_RULES,
    writeSharedRules,
    type GateLayout,
} from "./guards/index.ts";
import {
    clearReports,
    discoverApiIn,
    dotnetGuards,
    failedTests,
    holdoutStep,
    passedTests,
    rerunArguments,
    stepsFor,
    verdict,
} from "./profiles/index.ts";
import { readTimes, reportLocation } from "./profiles/reports.ts";
import { doctor, type DoctorVerdict } from "./session/doctor.ts";
import { guardPr } from "./session/guardPr.ts";
import { guardEdit, type EditHookProject, type EditHookSettings } from "./session/guardEdit.ts";
import { formatStaged } from "./session/formatStaged.ts";
import { preCommit, runTool } from "./session/preCommit.ts";
import { quickGreen } from "./session/quickGreen.ts";
import { prePush } from "./session/prePush.ts";
import { findOwnInstall } from "./session/ownInstall.ts";
import { LEFT_TO_CI, ship } from "./session/ship.ts";
import { isClean } from "./session/shipRecord.ts";
import { changeOf } from "./gate/changeKind.ts";
import { formatPlan, planOf } from "./gate/shipPlan.ts";
import { shipReason } from "./gate/shipReason.ts";
import { stop } from "./session/stop.ts";

const USAGE = `usage: suwgate check [--quick] [--verbose] | suwgate step [<id> [--only] [--verbose] [-- <args>]] | suwgate hook <guard-edit|guard-pr|stop|pre-commit|pre-push|timing> | suwgate ship [--plan] | suwgate stats [--days <n>] [--json] | suwgate doctor | suwgate context | suwgate dashboard [--days <n>] [--no-ci] [--out <path>] [--open | --json] | suwgate review-kinds [--json] | suwgate reworded <criterion id> | suwgate dev <command> | suwgate agents-shared | suwgate --help | --version
  suwgate check            every step of the repository's profiles (suwgate.yml) and the repository guards
  suwgate check --quick    the guards, and the quick steps only for what changed since master; has a time budget
                           (SUWGATE_QUICK_LIMIT seconds, default 20) because the Stop hook runs it after an agent's turn
  --verbose                list every step with its time, also when all pass, and the whole output of a failed step; suwgate step also of a passed one
  suwgate step             the steps of this repository, with their titles and the tool that takes -- arguments
  suwgate step <id>        one step and the steps it needs (after, transitively), with the same report; not a gate
                           pass: the Stop hook does not count it. --only: that step alone. After --, arguments for the
                           step's tool: suwgate step e2e -- --headed -g notes (Playwright), suwgate step unit-tests --
                           -t "name" (Vitest), suwgate step dotnet-test -- --filter-method "*Notes*" (xUnit v3)
  suwgate hook guard-edit  Claude Code PreToolUse hook: refuses an agent's edit of generated files and of an existing
                           migration, and tells it when an edit mixes the gate with product code on one branch; only
                           files of its own project (CLAUDE_PROJECT_DIR, else the git checkout it runs in), with the
                           lists of its profiles
  suwgate hook guard-pr    Claude Code PreToolUse hook for Bash: refuses gh pr create and the commands of
                           settings.hooks.prCommands while the HEAD tree has no ship record, and --no-verify always;
                           only in a repository with suwgate.yml
  suwgate hook stop        Claude Code Stop hook: runs the quick gate when the turn left uncommitted changes that did not pass it yet
  suwgate hook pre-commit  git pre-commit hook: gitleaks on the staged changes, Prettier on them, then the quick gate unless the files are the ones it
                           last passed on (the Stop hook and pre-commit share that mark)
  suwgate hook pre-push    git pre-push hook: refuses a push of a branch whose tree has no ship record; lets suwgate-history through
  suwgate hook timing      Claude Code hook, wired by the plugin to run in the background: appends one line to suwgate-timing.jsonl in
                           the git common directory for a subagent's start and stop, a Skill call, a Bash command that is a step of
                           shipping (suwgate ship and step, waiting for CI, opening and merging the pull request, the recordings, git
                           commit and push), a permission prompt and the tool call that ends it, the end of a turn and the next
                           prompt; in a Claude Code cloud session it then starts a detached sender of every unsent record to the
                           branch suwgate-history of origin, as check does after a run; never blocks and never fails
  suwgate ship             needs a clean working tree and a branch that holds master of origin (it fetches it first, and only
                           says so when it cannot): runs every step of the gate except the e2e tests whose files did
                           not change on the branch (CI runs those); the new or changed ones run 10 times in a row, each run
                           against a fresh database, without retries, and one failure stops ship as flaky; then records the tree (the pre-push and guard-pr hooks let a
                           push of it through); the run records why this round runs (first, main, ship, review, proof, ci,
                           flaky or change) and the kind of the change with its lines of product code, both worked out from the
                           branch
  suwgate ship --plan      what shipping this branch takes, and runs nothing: its size (small: at most 50 lines of product code
                           and no spec changed), its kind, what its PR proof shows and which phases of /suwgate:ship run
  suwgate stats            what the gate caught: runs and red share per mode, quick gate times and budget overruns, the slowest
                           steps, the guards by findings and the guards with none, from suwgate-runs.jsonl in the git common
                           directory (every run of check, ship, step, the Stop and pre-commit hooks appends a line there)
                           --days <n> the period (30 by default), --json the same numbers as one JSON object
  suwgate doctor           is the wall up: reads the rules and the branch protection of the main branch through gh and fails
                           when it needs no pull request, requires no status check or not the gate's, allows force pushes or
                           deletion, or when core.hooksPath and the hooks are not wired here; exit 2 when gh cannot answer
                           (not installed, not logged in, no GitHub remote); read-only, needs the network, never part of the gate
  suwgate context          a short plain-text map for an agent (at most 1,800 characters): how work reaches a pull request here,
                           the version, profiles, unwired hooks and the last run on this branch, where to look; local data only, no
                           network, no gate run; empty output without a valid suwgate.yml; the plugin's SessionStart hook prints it
  suwgate dashboard        one self-contained, read-only HTML page with what needs the owner now (a wall check that does not
                           hold, an unwired hook, a live branch left red, flaky and machine-dependent tests, data not read), when a
                           cleaning pays off, then the eight questions: Speed (cost of a change, where the agent's time goes, why
                           ship runs again, what stops the agent for your yes) and Quality (structure of the code,
                           mistakes, exceptions to the rules), each number with its change since the last cleaning and its trend;
                           written to suwgate-dashboard.html in the git common directory (--out <path> elsewhere, --open opens it),
                           the path is printed; --days <n> the period (90 by default and at most); never runs the gate; exit 2 on a
                           bad suwgate.yml; asks GitHub (gh) for the merged pull requests, their review findings and the
                           gate-history artifacts newer than the last one it read; --no-ci asks GitHub for nothing but the wall
  suwgate dashboard --json
                           the data of the page and more (worst files, flaky test names, other findings) as one JSON object on
                           stdout (schemaVersion 8, repository, days, generated, sources, now, later, garden, cost, work, rounds,
                           asked, structure, findings, exceptions, breakouts, flaky, machine, broken), no file
  suwgate dev <db|logs|smoke|server|tmux|sibling|api-types|slow-tests|checkout-env>
                           the local stack of the repository (the dev section of suwgate.yml), and the images of the
                           sibling repositories it runs, rebuilt from their checkouts when stale, the API contract and types regenerated
                           from the server, and a report of the slowest tests; suwgate dev --help
  suwgate agents-shared    writes AGENTS.shared.md, the rules every repository shares, as this suwgate ships it, into the
                           repository root (the agents-shared guard fails until the copy is current)
  suwgate reworded <criterion id>
                           confirms that only the wording of a criterion changed on the branch: writes the SHA-256 of its
                           current text into criteria-reworded.json, which the criterion-tests guard reads; commit that file
  suwgate verdict <tests|holdout|guards|tsconfig|eslint> ...
                           what the steps call after their tool: did tests run, did the .NET guards run (evidence),
                           are the strict compiler options and the eslint rules in effect, which holdout scenarios failed
Every step has a ceiling (SUWGATE_STEP_LIMIT seconds overrides them all). A step whose tool is missing is SKIP,
and a SKIP fails the gate when CI is set. Exit code: 0 green, 1 red, 2 a usage or suwgate.yml problem.`;

const catalog: Catalog = {
    guards,
    dotnetGuards,
    stepsFor,
    holdoutStep,
    failedTests,
    rerunArguments,
    clearReports,
    passedTests,
};

function gateLayout(config: Config): GateLayout {
    return { profiles: config.profiles, directories: config.directories, files: gateFilesOf(config.settings["gate-changes"]) };
}

function editHookProject(root: string): EditHookProject {
    const loaded = loadConfig(root, catalog);
    if (!("config" in loaded)) return { root, profiles: PROFILES, settings: {}, notice: () => null };
    const { config } = loaded;
    const settings = config.settings["hooks"] as EditHookSettings | undefined;
    const layout = gateLayout(config);
    return { root, profiles: config.profiles, settings: settings ?? {}, notice: (relative) => editNotice(root, layout, relative) };
}

function formatFolders(root: string): string[] {
    const loaded = loadConfig(root, catalog);
    if (!("config" in loaded)) return [];
    const { config } = loaded;
    if (config.skip.some((entry) => entry.step === "format")) return [];
    const folders = allSteps(config, catalog)
        .filter((found) => found.id === "format")
        .map((found) => (found.profile === undefined ? undefined : config.directories[found.profile]) ?? "");
    return [...new Set(folders)];
}

function discoverApi(cwd: string): ApiDiscovery {
    const root = repositoryRoot(cwd) ?? cwd;
    const loaded = loadConfig(root, catalog);
    if (!("config" in loaded)) return { problem: `suwgate.yml is not valid: ${loaded.problems.join("; ")}` };
    const { profiles, directories, configure } = loaded.config;
    const layout = discoverApiIn({ root, profiles, directories, contractSettings: configure["api-contract"]?.settings });
    return "problem" in layout ? layout : { root, layout };
}

function slowTestsSteps(cwd: string): SlowTestsSteps {
    const root = repositoryRoot(cwd) ?? cwd;
    const loaded = loadConfig(root, catalog);
    if (!("config" in loaded)) throw new Failure(`suwgate dev slow-tests: suwgate.yml is not valid: ${loaded.problems.join("; ")}`, 2);
    const { config } = loaded;
    const skipped = config.skip.map((entry) => entry.step);
    return {
        root,
        available: allSteps(config, catalog)
            .map((found) => found.id)
            .filter((id) => !skipped.includes(id)),
        run: (id, runFolder) => step({ cwd: root, id, only: false, args: [], verbose: false, runFolder, env: process.env, catalog }),
        times: (format, id, runFolder) => readTimes(format, reportLocation(runFolder, id, format)),
    };
}

function readInput(): string {
    try {
        return readFileSync(0, "utf8");
    } catch {
        return "";
    }
}

async function runDoctor(root: string): Promise<DoctorVerdict> {
    const hooksGuard = guards.find((guard) => guard.id === "hooks");
    return await doctor(root, runTool, {
        hookFindings: async () => {
            if (hooksGuard === undefined) return [];
            return await hooksGuard.check({
                root,
                files: repositoryFiles(root),
                profiles: PROFILES,
                directories: {},
                exceptions: [],
                settings: undefined,
                read: (file) => readFileSync(path.join(root, file), "utf8"),
            });
        },
    });
}

async function runStep(argv: readonly string[]): Promise<number> {
    const separator = argv.indexOf("--");
    const own = separator === -1 ? argv : argv.slice(0, separator);
    const args = separator === -1 ? [] : argv.slice(separator + 1);
    if (own.includes("--help")) {
        console.log(USAGE);
        return 0;
    }
    const { values, positionals } = parseArgs({
        args: [...own],
        allowPositionals: true,
        strict: true,
        options: { only: { type: "boolean" }, verbose: { type: "boolean" } },
    });
    if (positionals.length > 1) throw new Error(`suwgate step takes one step id, not ${positionals.join(" ")}`);
    const result = await step({
        cwd: process.cwd(),
        id: positionals[0],
        only: values.only === true,
        recordedAs: "step",
        args,
        verbose: values.verbose === true,
        env: process.env,
        catalog,
    });
    (result.exitCode === 0 ? console.log : console.error)(result.text);
    return result.exitCode;
}

const HANDED_OVER = "SUWGATE_OWN";
const GUARDS_OF_ONE_TOOL_CALL = new Set(["guard-pr", "guard-edit"]);
const CONTEXT_GH_MS = 5000;
const CONTEXT_FILES_MS = 3000;

function judgesOneToolCall(argv: readonly string[]): boolean {
    return argv.length === 2 && argv[0] === "hook" && GUARDS_OF_ONE_TOOL_CALL.has(argv[1] ?? "");
}

function ownVersionFirst(argv: readonly string[]): number | null {
    if (process.env[HANDED_OVER] === "1") return null;
    const root = repositoryRoot(process.cwd());
    if (root === null) return null;
    const own = findOwnInstall(root);
    if (own.cli === null) {
        if (own.declaredIn === null || judgesOneToolCall(argv)) return null;
        console.error(
            `suwgate: this repository pins its own suwgate in ${path.join(path.relative(root, own.declaredIn), "package.json")}, and it is not installed: run pnpm install there. Its version, not the one on this machine, is the one CI runs.`,
        );
        return 2;
    }
    if (realpathSync(own.cli) === realpathSync(fileURLToPath(import.meta.url))) return null;
    const handed = spawnSync(process.execPath, [own.cli, ...argv], { stdio: "inherit", env: { ...process.env, [HANDED_OVER]: "1" } });
    return handed.status ?? 1;
}

async function main(argv: readonly string[]): Promise<number> {
    const handed = ownVersionFirst(argv);
    if (handed !== null) return handed;
    if (argv[0] === "dev") return dev(argv.slice(1), realEnvironment(discoverApi, slowTestsSteps));
    if (argv[0] === "step") return runStep(argv.slice(1));
    if (argv[0] === "verdict") {
        const result = verdict(argv.slice(1));
        if (result.text !== "") console.error(result.text);
        return result.exitCode;
    }
    const { values, positionals } = parseArgs({
        args: [...argv],
        allowPositionals: true,
        strict: true,
        options: {
            quick: { type: "boolean" },
            plan: { type: "boolean" },
            verbose: { type: "boolean" },
            help: { type: "boolean" },
            version: { type: "boolean" },
            days: { type: "string" },
            json: { type: "boolean" },
            "no-ci": { type: "boolean" },
            out: { type: "string" },
            serve: { type: "boolean" },
            open: { type: "boolean" },
            port: { type: "string" },
        },
    });
    const [command, hook, ...rest] = positionals;
    if (values.help === true) {
        console.log(USAGE);
        return 0;
    }
    if (values.version === true) {
        console.log(suwgateVersion());
        return 0;
    }
    const runCheck = (
        cwd: string,
        quick: boolean,
        verbose: boolean,
        label: { mode?: RunMode; source?: RunSource; ship?: ShipFacts; without?: readonly string[] } = {},
    ) => check({ cwd, quick, verbose, env: process.env, catalog, ...label });
    if (command === "doctor" && hook === undefined) {
        const verdict = await runDoctor(repositoryRoot(process.cwd()) ?? process.cwd());
        (verdict.exitCode === 0 ? console.log : console.error)(verdict.text);
        return verdict.exitCode;
    }
    if (command === "context" && hook === undefined) {
        const quick = ghWithin(CONTEXT_GH_MS);
        const text = await readContext(
            {
                cwd: process.cwd(),
                now: () => new Date(),
                catalog,
                merged: (root) => readMergedPulls(root, quick, CONTEXT_FILES_MS),
                openGardens: (root) => openGardenPulls(root, quick),
            },
            suwgateVersion(),
            process.argv[1] ?? "",
        );
        if (text !== "") console.log(text.trimEnd());
        return 0;
    }
    if (command === "dashboard" && hook === undefined) {
        if (values.serve === true || values.port !== undefined) {
            console.error(
                "suwgate dashboard: the page is a file now, with no live mode: run suwgate dashboard --open, which writes it and opens it in the browser",
            );
            return 2;
        }
        const days = values.days === undefined ? RETENTION_DAYS : Number(values.days);
        if (!Number.isInteger(days) || days < 1 || days > RETENTION_DAYS) {
            console.error(
                `suwgate dashboard: --days takes a whole number of days from 1 to ${RETENTION_DAYS}, not '${values.days}': pass e.g. --days 30`,
            );
            return 2;
        }
        if (values.json === true && values.open === true) {
            console.error("suwgate dashboard: --json prints the data and writes no page, so there is nothing to --open");
            return 2;
        }
        if (values.json === true && values.out !== undefined) {
            console.error("suwgate dashboard: --json prints the data and writes no file, so it takes no --out");
            return 2;
        }
        const offline = values["no-ci"] === true;
        const request = {
            cwd: process.cwd(),
            days,
            out: values.out,
            now: () => new Date(),
            catalog,
            wall: async (root: string) => (await runDoctor(root)).checks,
            ci: async (root: string, now: Date): Promise<CiView> => {
                if (offline) return { state: "off", syncedTo: null, reason: "" };
                const [view, reason] = await Promise.all([syncCi(root, now), syncCiWaits(root, now)]);
                return view.state === "synced" && reason !== "" ? { ...view, state: "unavailable", reason } : view;
            },
            merged: (root: string) => (offline ? Promise.resolve(cachedPulls(root)) : readMergedPulls(root)),
            exceptions: (root: string, ref: string, lastGarden: string | null, now: Date) => {
                const file = git(root, ["show", `${ref}:${GARDEN_FILE}`]);
                return ruleExceptions({ root, ref, registry: file === null ? null : readGardenRegistry(file), lastGarden, now });
            },
            gateChanges: (merged: MergedView, config: Config, since: Date) => {
                const layout = gateLayout(config);
                return gateChangesOf(merged, since, (file) => isGate(file, layout));
            },
            online: !offline,
            fetch: (root: string) => {
                if (offline) return;
                fetchMain(root);
                fetchHistoryBranch(root);
            },
            open: (root: string) => (offline ? Promise.resolve([]) : readOpenPulls(root)),
        };
        const result = await (values.json === true ? dashboardAsJson : dashboard)(request);
        (result.exitCode === 0 ? console.log : console.error)(result.text);
        if (result.exitCode !== 0 || values.open !== true) return result.exitCode;
        if (await openInBrowser(result.text)) return 0;
        console.error("suwgate dashboard: no browser could be opened here: open the path above yourself");
        return 1;
    }
    if (command === "review-kinds" && hook === undefined) {
        console.log(values.json === true ? JSON.stringify(REVIEW_KINDS) : formatReviewKinds());
        return 0;
    }
    if (command === "stats" && hook === undefined) {
        const days = values.days === undefined ? 30 : Number(values.days);
        if (!Number.isInteger(days) || days < 1) {
            console.error(`suwgate stats: --days takes a whole number of days, not '${values.days}': pass e.g. --days 30`);
            return 2;
        }
        const root = repositoryRoot(process.cwd());
        if (root === null) {
            console.error(`suwgate stats: ${process.cwd()} is not inside a git repository: run it in a checkout`);
            return 2;
        }
        const stats = summarize(allRuns(root), days, new Date());
        console.log(values.json === true ? JSON.stringify(stats) : formatStats(stats));
        return 0;
    }
    if (command === "hook" && rest.length === 0 && hook === "timing") {
        const root = process.env["CLAUDE_PROJECT_DIR"] ?? repositoryRoot(process.cwd()) ?? process.cwd();
        recordTiming(readInput(), inCommonDir(root, TIMING_FILE), new Date(), root);
        sendHistory(root, process.env);
        return 0;
    }
    if (command === "history" && hook === "send" && rest.length === 0) {
        sendNow(repositoryRoot(process.cwd()) ?? process.cwd(), process.env);
        return 0;
    }
    if (command === "check" && hook === undefined) {
        const result = await runCheck(process.cwd(), values.quick === true, values.verbose === true);
        (result.exitCode === 0 ? console.log : console.error)(result.text);
        return result.exitCode;
    }
    if (command === "reworded" && hook !== undefined && rest.length === 0) {
        const result = confirmReworded(repositoryRoot(process.cwd()) ?? process.cwd(), hook);
        (result.exitCode === 0 ? console.log : console.error)(result.message);
        return result.exitCode;
    }
    if (command === "agents-shared" && hook === undefined) {
        const root = repositoryRoot(process.cwd()) ?? process.cwd();
        const result = writeSharedRules(root);
        console.log(
            result === "written" ? `wrote ${SHARED_RULES} of suwgate ${suwgateVersion()}: commit it` : `${SHARED_RULES} is already current`,
        );
        return 0;
    }
    if (command === "hook" && rest.length === 0 && hook === "pre-commit") {
        const root = repositoryRoot(process.cwd()) ?? process.cwd();
        const verdict = await preCommit(
            root,
            runTool,
            () => quickGreen(root, () => runCheck(root, true, false, { source: "pre-commit" })),
            () => formatStaged(root, formatFolders(root), runTool),
        );
        if (verdict.message !== "") console.error(verdict.message);
        return verdict.exitCode;
    }
    if (command === "ship" && hook === undefined && values.plan === true) {
        const root = repositoryRoot(process.cwd()) ?? process.cwd();
        const loaded = loadConfig(root, catalog);
        const layout = "config" in loaded ? gateLayout(loaded.config) : null;
        if (!isClean(root)) {
            console.error(
                "suwgate ship --plan: the working tree has uncommitted or untracked changes, which the plan would miss: commit first",
            );
            return 2;
        }
        const plan = layout === null ? null : planOf(root, layout, allRuns(root), (file) => isGate(file, layout));
        if (plan === null) {
            console.error(
                "suwgate ship --plan: nothing to ship here: run it in a repository with a valid suwgate.yml, on a feature branch with commits master lacks",
            );
            return 2;
        }
        console.log(formatPlan(plan));
        return 0;
    }
    if (command === "ship" && hook === undefined) {
        const root = repositoryRoot(process.cwd()) ?? process.cwd();
        const runs = allRuns(root);
        const loaded = loadConfig(root, catalog);
        const change = "config" in loaded ? changeOf(root, loaded.config, runs) : null;
        const facts = { reason: shipReason(root, runs), ...change };
        const verdict = await ship(root, {
            changedFiles: () => changedFiles(root),
            gate: () => runCheck(root, false, false, { mode: "ship", ship: facts, without: LEFT_TO_CI }),
            e2e: async (args) => {
                const runFolder = mkdtempSync(path.join(tmpdir(), "suwgate-ship-e2e-"));
                try {
                    const result = await step({
                        cwd: root,
                        id: "e2e",
                        only: true,
                        args,
                        verbose: false,
                        recordedAs: "ship",
                        runFolder,
                        env: process.env,
                        catalog,
                    });
                    return { ...result, failed: failedTests(runFolder, "e2e").map((test) => test.name) };
                } finally {
                    rmSync(runFolder, { recursive: true, force: true });
                }
            },
        });
        (verdict.exitCode === 0 ? console.log : console.error)(verdict.message);
        return verdict.exitCode;
    }
    if (command === "hook" && rest.length === 0 && hook === "pre-push") {
        const root = repositoryRoot(process.cwd()) ?? process.cwd();
        const verdict = prePush(readInput(), root);
        if (verdict.message !== "") console.error(verdict.message);
        return verdict.exitCode;
    }
    if (command === "hook" && rest.length === 0 && hook === "guard-pr") {
        const root = process.env["CLAUDE_PROJECT_DIR"] ?? repositoryRoot(process.cwd()) ?? process.cwd();
        const verdict = guardPr(readInput(), root, editHookProject(root).settings.prCommands ?? []);
        if (verdict.message !== "") console.error(verdict.message);
        return verdict.exitCode;
    }
    if (command === "hook" && rest.length === 0 && (hook === "guard-edit" || hook === "stop")) {
        const root = process.env["CLAUDE_PROJECT_DIR"] ?? repositoryRoot(process.cwd()) ?? process.cwd();
        const verdict =
            hook === "guard-edit"
                ? guardEdit(readInput(), editHookProject(root))
                : await stop(readInput(), root, () => runCheck(root, true, false, { source: "stop" }));
        if (verdict.message !== "") console.error(verdict.message);
        if ("context" in verdict && verdict.context !== undefined) {
            console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: verdict.context } }));
        }
        return verdict.exitCode;
    }
    console.error(USAGE);
    return 2;
}

try {
    process.exitCode = await main(process.argv.slice(2));
} catch (error) {
    console.error(`suwgate: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    process.exitCode = 2;
}
