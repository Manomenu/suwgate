#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { check, step } from "./gate/check.ts";
import type { SlowTestsSteps } from "./dev/slowTests.ts";
import type { ApiDiscovery } from "./dev/apiTypes.ts";
import { dev, realEnvironment } from "./dev/index.ts";
import { Failure } from "./dev/process.ts";
import { loadConfig, type Catalog } from "./gate/config.ts";
import { allSteps } from "./gate/plan.ts";
import { allRuns, RETENTION_DAYS, syncCi, type CiView } from "./gate/ciHistory.ts";
import { appendCapped, branchOf, inCommonDir, type RunMode, type RunSource } from "./gate/history.ts";
import { readContext } from "./gate/context.ts";
import { dashboard, dashboardAsJson, GARDEN_FILE, liveSources } from "./gate/dashboardFile.ts";
import { startDashboardServer } from "./gate/dashboardServer.ts";
import { formatStats, summarize } from "./gate/stats.ts";
import { PROFILES } from "./gate/contract.ts";
import { changedFiles, repositoryFiles, repositoryRoot } from "./gate/repository.ts";
import { criterionIds } from "./profiles/criteriaRan.ts";
import { guards, SHARED_RULES, writeSharedRules } from "./guards/index.ts";
import { discoverApiIn, dotnetGuards, failedTests, holdoutStep, stepsFor, verdict } from "./profiles/index.ts";
import { readTimes, reportLocation } from "./profiles/reports.ts";
import { doctor, type DoctorVerdict } from "./session/doctor.ts";
import { lastGarden, parseFound, recordGarden } from "./session/gardenRecord.ts";
import { findSuwagent, type PluginFiles } from "./session/suwagentInfo.ts";
import { guardPr } from "./session/guardPr.ts";
import { guardEdit, type EditHookProject, type EditHookSettings } from "./session/guardEdit.ts";
import { preCommit, runTool } from "./session/preCommit.ts";
import { prePush } from "./session/prePush.ts";
import { findOwnInstall } from "./session/ownInstall.ts";
import { LEFT_TO_CI, ship } from "./session/ship.ts";
import { stop } from "./session/stop.ts";
import { formatTiming, readTiming, recordTiming, summarizeTiming, TIMING_FILE } from "./session/timing.ts";

const USAGE = `usage: suwgate check [--quick] [--verbose] | suwgate step [<id> [--only] [--verbose] [-- <args>]] | suwgate hook <guard-edit|guard-pr|stop|pre-commit|pre-push|timing> | suwgate ship | suwgate stats [--days <n>] [--json] | suwgate timing [--days <n>] | suwgate doctor | suwgate context | suwgate dashboard [--days <n>] [--no-ci] [--out <path> | --serve [--port <n>] | --json] | suwgate garden-ran <kind>=<count>... | suwgate dev <command> | suwgate agents-shared | suwgate --help | --version
  suwgate check            every step of the repository's profiles (suwgate.yml) and the repository guards
  suwgate check --quick    the guards, and the quick steps only for what changed since master; has a time budget
                           (SUWGATE_QUICK_LIMIT seconds, default 20) because the Stop hook runs it after every turn
  --verbose                list every step with its time, also when all pass, and the whole output of a failed step; suwgate step also of a passed one
  suwgate step             the steps of this repository, with their titles and the tool that takes -- arguments
  suwgate step <id>        one step and the steps it needs (after, transitively), with the same report; not a gate
                           pass: the Stop hook does not count it. --only: that step alone. After --, arguments for the
                           step's tool: suwgate step e2e -- --headed -g notes (Playwright), suwgate step unit-tests --
                           -t "name" (Vitest), suwgate step dotnet-test -- --filter-method "*Notes*" (xUnit v3)
  suwgate hook guard-edit  Claude Code PreToolUse hook: refuses an agent's edit of the gate and of generated files
                           (ALLOW_GATE_EDIT=1 lifts the gate part for one session); only files of its own project
                           (CLAUDE_PROJECT_DIR, else the git checkout it runs in), with the lists of its profiles
  suwgate hook guard-pr    Claude Code PreToolUse hook for Bash: refuses gh pr create and the commands of
                           settings.hooks.prCommands while the HEAD tree has no ship record, and --no-verify always
  suwgate hook stop        Claude Code Stop hook: runs the quick gate unless nothing changed since it last passed
  suwgate hook pre-commit  git pre-commit hook: gitleaks on the staged changes, then the quick gate
  suwgate hook pre-push    git pre-push hook: refuses a push of a branch whose tree has no ship record
  suwgate hook timing      Claude Code hook, wired by the plugin to run in the background: appends one line to suwgate-timing.jsonl in
                           the git common directory for a subagent's start and stop, a Skill call, a Bash command that is a step of
                           shipping (suwgate ship and step, waiting for CI, opening and merging the pull request, the recordings, git
                           commit and push), a permission prompt and the tool call that ends it, the end of a turn and the next
                           prompt; never blocks and never fails
  suwgate ship             needs a clean working tree: runs every step of the gate except the e2e tests whose files did
                           not change on the branch (CI runs those), then records the tree (the pre-push and guard-pr hooks let a
                           push of it through)
  suwgate stats            what the gate caught: runs and red share per mode, quick gate times and budget overruns, the slowest
                           steps, the guards by findings and the guards with none, from suwgate-runs.jsonl in the git common
                           directory (every run of check, ship, step, the Stop and pre-commit hooks appends a line there)
                           --days <n> the period (30 by default), --json the same numbers as one JSON object
  suwgate timing           where the time of shipping goes, from suwgate-timing.jsonl: every subagent, skill and shipping step with
                           its times, total, median and share of the work, nested under the agent or skill it ran in, with that one's
                           own work; the waiting for a person apart and never inside a step: permission prompts and the time between
                           turns; --days <n> the period (7 by default)
  suwgate doctor           is the wall up: reads the rules and the branch protection of the main branch through gh and fails
                           when it needs no pull request, requires no status check or not the gate's, allows force pushes or
                           deletion, or when core.hooksPath and the hooks are not wired here; exit 2 when gh cannot answer
                           (not installed, not logged in, no GitHub remote); read-only, needs the network, never part of the gate
  suwgate context          a short plain-text map for an agent (at most 1,800 characters): how work reaches a pull request here,
                           the version, profiles, unwired hooks and the last run on this branch, where to look; local data only, no
                           network, no gate run; empty output without a valid suwgate.yml; the plugin's SessionStart hook prints it
  suwgate dashboard        one self-contained, read-only HTML page with the whole method of this repository: what needs the owner,
                           the wall (as suwgate doctor reads it), runs, what broke and on which branch, what the repository has,
                           which acceptance criteria have a test, the installed suwagent and the last cleaning; written to
                           suwgate-dashboard.html in the git common directory (--out <path> elsewhere), the path is printed;
                           --days <n> the period (30 by default, 90 at most); never runs the gate and never records a run; exit 2 on a
                           bad suwgate.yml; the runs are this machine's and CI's: each call asks GitHub (gh) only for the gate-history
                           artifacts newer than the last one it read, keeps them 90 days in the git common directory and says in the
                           page's first line up to when CI was read, or why it was not; --no-ci reads this machine only
  suwgate dashboard --json
                           the data of the page as one JSON object on stdout (schemaVersion, attention, ci, wall, runs, stopped,
                           branches, steps, guards, exceptions, hooks, quietGuards, criteria, plugin, garden, about), no file
  suwgate dashboard --serve [--port <n>]
                           the same page live, at http://127.0.0.1:<port>/ (4780, else the next free port), for a browser tab kept
                           open beside the work: it follows new runs, cleaning traces and changes of suwgate.yml within seconds and
                           keeps the opened parts open; answers only this machine, asks GitHub for the wall and for new runs of CI at
                           most every 5 minutes, writes only the runs of CI it read; runs until interrupted, so start it in the background  suwgate garden-ran <kind>=<count> ...
                           records a cleaning run (e.g. suwgate garden-ran docs=3 guards=2) as one line of suwgate-garden.jsonl in the
                           git common directory, which suwgate dashboard shows; a kind is a kebab-case word, a count a whole number
  suwgate dev <db|logs|smoke|server|tmux|sibling|api-types|slow-tests|checkout-env>
                           the local stack of the repository (the dev section of suwgate.yml), and the images of the
                           sibling repositories it runs, rebuilt from their checkouts when stale, the API contract and types regenerated
                           from the server, and a report of the slowest tests; suwgate dev --help
  suwgate agents-shared    writes AGENTS.shared.md, the rules every repository shares, as this suwgate ships it, into the
                           repository root (the agents-shared guard fails until the copy is current)
  suwgate verdict <tests|holdout|guards|tsconfig|eslint> ...
                           what the steps call after their tool: did tests run, did the .NET guards run (evidence),
                           are the strict compiler options and the eslint rules in effect, which holdout scenarios failed
Every step has a ceiling (SUWGATE_STEP_LIMIT seconds overrides them all). A step whose tool is missing is SKIP,
and a SKIP fails the gate when CI is set. Exit code: 0 green, 1 red, 2 a usage or suwgate.yml problem.`;

const DEFAULT_PORT = 4780;
const PORT_FALLBACKS = 20;

const catalog: Catalog = { guards, dotnetGuards, stepsFor, holdoutStep, failedTests };

function version(): string {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    return manifest.version;
}

function editHookProject(root: string): EditHookProject {
    const loaded = loadConfig(root, catalog);
    if (!("config" in loaded)) return { root, profiles: PROFILES, settings: {} };
    const settings = loaded.config.settings["hooks"] as EditHookSettings | undefined;
    return { root, profiles: loaded.config.profiles, settings: settings ?? {} };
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

const pluginFiles: PluginFiles = {
    read: (file) => {
        try {
            return readFileSync(file, "utf8");
        } catch {
            return null;
        }
    },
    list: (folder) => {
        try {
            return readdirSync(folder);
        } catch {
            return [];
        }
    },
};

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

function ownVersionFirst(argv: readonly string[]): number | null {
    if (process.env[HANDED_OVER] === "1") return null;
    const root = repositoryRoot(process.cwd());
    if (root === null) return null;
    const own = findOwnInstall(root);
    if (own.cli === null) {
        if (own.declaredIn === null) return null;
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
            verbose: { type: "boolean" },
            help: { type: "boolean" },
            version: { type: "boolean" },
            days: { type: "string" },
            json: { type: "boolean" },
            "no-ci": { type: "boolean" },
            out: { type: "string" },
            serve: { type: "boolean" },
            port: { type: "string" },
        },
    });
    const [command, hook, ...rest] = positionals;
    if (values.help === true) {
        console.log(USAGE);
        return 0;
    }
    if (values.version === true) {
        console.log(version());
        return 0;
    }
    const runCheck = (
        cwd: string,
        quick: boolean,
        verbose: boolean,
        label: { mode?: RunMode; source?: RunSource; without?: readonly string[] } = {},
    ) => check({ cwd, quick, verbose, env: process.env, catalog, ...label });
    if (command === "doctor" && hook === undefined) {
        const verdict = await runDoctor(repositoryRoot(process.cwd()) ?? process.cwd());
        (verdict.exitCode === 0 ? console.log : console.error)(verdict.text);
        return verdict.exitCode;
    }
    if (command === "context" && hook === undefined) {
        const text = readContext(
            {
                cwd: process.cwd(),
                days: 30,
                out: undefined,
                now: () => new Date(),
                catalog,
                extraFiles: [],
                wall: () => Promise.resolve([]),
                ci: () => Promise.resolve({ state: "off", syncedTo: null, reason: "" }),
                criterionIds,
                plugin: () => null,
                garden: () => null,
            },
            version(),
            process.argv[1] ?? "",
        );
        if (text !== "") console.log(text.trimEnd());
        return 0;
    }
    if (command === "dashboard" && hook === undefined) {
        const days = values.days === undefined ? 30 : Number(values.days);
        if (!Number.isInteger(days) || days < 1 || days > RETENTION_DAYS) {
            console.error(
                `suwgate dashboard: --days takes a whole number of days from 1 to ${RETENTION_DAYS}, not '${values.days}': pass e.g. --days 30`,
            );
            return 2;
        }
        const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
        if (!Number.isInteger(port) || port < 0 || port > 65_535 || (values.port !== undefined && values.serve !== true)) {
            console.error(
                `suwgate dashboard: --port takes a port number and only with --serve, not '${values.port}': pass e.g. --serve --port ${DEFAULT_PORT}`,
            );
            return 2;
        }
        if (values.json === true && (values.serve === true || values.out !== undefined)) {
            console.error("suwgate dashboard: --json prints the data and writes no file, so it takes neither --serve nor --out");
            return 2;
        }
        if (values.serve === true && values.out !== undefined) {
            console.error("suwgate dashboard: --serve writes no file, so --out has no meaning with it");
            return 2;
        }
        const configDir = process.env["CLAUDE_CONFIG_DIR"] ?? path.join(homedir(), ".claude");
        const request = {
            cwd: process.cwd(),
            days,
            out: values.out,
            now: () => new Date(),
            catalog,
            extraFiles: [path.join(configDir, "plugins", "installed_plugins.json")],
            wall: async (root: string) => (await runDoctor(root)).checks,
            ci: (root: string, now: Date): Promise<CiView> =>
                values["no-ci"] === true ? Promise.resolve({ state: "off", syncedTo: null, reason: "" }) : syncCi(root, now),
            criterionIds,
            plugin: (root: string) => findSuwagent(configDir, root, pluginFiles),
            garden: lastGarden,
        };
        if (values.serve !== true) {
            const result = await (values.json === true ? dashboardAsJson : dashboard)(request);
            (result.exitCode === 0 ? console.log : console.error)(result.text);
            return result.exitCode;
        }
        const sources = liveSources(request);
        if ("exitCode" in sources) {
            console.error(sources.text);
            return sources.exitCode;
        }
        let server;
        try {
            server = await startDashboardServer({ port, fallbacks: PORT_FALLBACKS, ...sources });
        } catch (error) {
            console.error(error instanceof Error ? error.message : String(error));
            return 1;
        }
        console.log(`http://127.0.0.1:${server.port}/`);
        await new Promise<void>((resolve) => {
            process.once("SIGINT", resolve);
            process.once("SIGTERM", resolve);
        });
        await server.close();
        return 0;
    }
    if (command === "garden-ran") {
        const parsed = parseFound(positionals.slice(1));
        if ("problem" in parsed) {
            console.error(parsed.problem);
            return 2;
        }
        const root = repositoryRoot(process.cwd());
        const file = root === null ? null : inCommonDir(root, GARDEN_FILE);
        if (root === null || file === null) {
            console.error(`suwgate garden-ran: ${process.cwd()} is not inside a git repository: run it in a checkout`);
            return 2;
        }
        recordGarden(file, { at: new Date().toISOString(), branch: branchOf(root), found: parsed.found });
        console.log(`recorded a cleaning run in ${file}`);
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
    if (command === "timing" && hook === undefined) {
        const days = values.days === undefined ? 7 : Number(values.days);
        if (!Number.isInteger(days) || days < 1) {
            console.error(`suwgate timing: --days takes a whole number of days, not '${values.days}': pass e.g. --days 7`);
            return 2;
        }
        const root = repositoryRoot(process.cwd());
        if (root === null) {
            console.error(`suwgate timing: ${process.cwd()} is not inside a git repository: run it in a checkout`);
            return 2;
        }
        console.log(formatTiming(summarizeTiming(readTiming(inCommonDir(root, TIMING_FILE)), days, new Date())));
        return 0;
    }
    if (command === "hook" && rest.length === 0 && hook === "timing") {
        const root = process.env["CLAUDE_PROJECT_DIR"] ?? repositoryRoot(process.cwd()) ?? process.cwd();
        recordTiming(readInput(), inCommonDir(root, TIMING_FILE), new Date(), (file, line) => appendCapped(file, line));
        return 0;
    }
    if (command === "check" && hook === undefined) {
        const result = await runCheck(process.cwd(), values.quick === true, values.verbose === true);
        (result.exitCode === 0 ? console.log : console.error)(result.text);
        return result.exitCode;
    }
    if (command === "agents-shared" && hook === undefined) {
        const root = repositoryRoot(process.cwd()) ?? process.cwd();
        const result = writeSharedRules(root);
        console.log(
            result === "written" ? `wrote ${SHARED_RULES} of suwgate ${version()}: commit it` : `${SHARED_RULES} is already current`,
        );
        return 0;
    }
    if (command === "hook" && rest.length === 0 && hook === "pre-commit") {
        const root = repositoryRoot(process.cwd()) ?? process.cwd();
        const verdict = await preCommit(root, runTool, () => runCheck(root, true, false, { source: "pre-commit" }));
        if (verdict.message !== "") console.error(verdict.message);
        return verdict.exitCode;
    }
    if (command === "ship" && hook === undefined) {
        const root = repositoryRoot(process.cwd()) ?? process.cwd();
        const verdict = await ship(root, {
            changedFiles: () => changedFiles(root),
            gate: () => runCheck(root, false, false, { mode: "ship", without: LEFT_TO_CI }),
            e2e: (files) =>
                step({ cwd: root, id: "e2e", only: false, args: files, verbose: false, recordedAs: "ship", env: process.env, catalog }),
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
                ? guardEdit(readInput(), editHookProject(root), process.env["ALLOW_GATE_EDIT"] === "1")
                : await stop(readInput(), root, () => runCheck(root, true, false, { source: "stop" }));
        if (verdict.message !== "") console.error(verdict.message);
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
