import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { parse } from "yaml";

import { loadConfig, MAX_ALIASES, type Catalog, type Config, type FailedTest } from "./config.ts";
import type { GuardException } from "./contract.ts";
import { sameException } from "./guardsStep.ts";
import {
    branchOf,
    errorLine,
    headOf,
    inCloud,
    recordRun,
    suwgateVersion,
    type RunMode,
    type RunRecord,
    type RunSource,
    type ShipFacts,
} from "./history.ts";
import { allSteps, GUARDS_STEP, listSteps, plan, type Target } from "./plan.ts";
import { sendHistory } from "./historyBranch.ts";
import { report } from "./report.ts";
import { changedFiles, fileOnMaster, repositoryFiles, repositoryRoot } from "./repository.ts";
import { rerunStep, runSteps, type StepResult } from "./runner.ts";
import { measureStructure, type PartStructure } from "./structure.ts";

const DEFAULT_QUICK_LIMIT_SECONDS = 20;

export interface CheckOptions {
    cwd: string;
    quick: boolean;
    verbose: boolean;
    env: NodeJS.ProcessEnv;
    catalog: Catalog;
    mode?: RunMode;
    source?: RunSource;
    ship?: ShipFacts;
    without?: readonly string[];
}

export interface StepOptions {
    cwd: string;
    id: string | undefined;
    only: boolean;
    args: readonly string[];
    verbose: boolean;
    runFolder?: string;
    recordedAs?: RunMode;
    env: NodeJS.ProcessEnv;
    catalog: Catalog;
}

export interface CheckResult {
    exitCode: number;
    text: string;
}

type Prepared = { root: string; config: Config; stepLimit: number | null; quickLimit: number | null } | CheckResult;

function seconds(env: NodeJS.ProcessEnv, name: string): number | null | string {
    const value = env[name];
    if (value === undefined || value === "") return null;
    return /^\d+$/.test(value) && Number(value) > 0 ? Number(value) : `${name} must be a whole number of seconds, not '${value}'`;
}

function prepare(command: string, cwd: string, env: NodeJS.ProcessEnv, catalog: Catalog): Prepared {
    const root = repositoryRoot(cwd);
    if (root === null) return { exitCode: 2, text: `${command}: ${cwd} is not inside a git repository` };
    const quickLimit = seconds(env, "SUWGATE_QUICK_LIMIT");
    const stepLimit = seconds(env, "SUWGATE_STEP_LIMIT");
    for (const limit of [quickLimit, stepLimit]) {
        if (typeof limit === "string") return { exitCode: 2, text: `${command}: ${limit}` };
    }
    const loaded = loadConfig(root, catalog);
    if ("problems" in loaded)
        return { exitCode: 2, text: [`${command}: suwgate.yml is not valid:`, ...loaded.problems.map((line) => `  ${line}`)].join("\n") };
    return {
        root,
        config: loaded.config,
        stepLimit: typeof stepLimit === "number" ? stepLimit : null,
        quickLimit: typeof quickLimit === "number" ? quickLimit : null,
    };
}

function mergedOnceExceptions(root: string, config: Config): GuardException[] {
    const once = config.exceptions.filter((exception) => exception.once === true);
    if (once.length === 0) return [];
    const text = fileOnMaster(root, "suwgate.yml");
    if (text === null) return [];
    let onMaster: unknown;
    try {
        onMaster = (parse(text, { maxAliasCount: MAX_ALIASES }) as { exceptions?: unknown } | null)?.exceptions;
    } catch {
        return [];
    }
    const listed = Array.isArray(onMaster) ? (onMaster as GuardException[]) : [];
    return once.filter((exception) => listed.some((other) => sameException(other, exception)));
}

async function run(
    command: string,
    prepared: Exclude<Prepared, CheckResult>,
    options: {
        quick: boolean;
        verbose: boolean;
        env: NodeJS.ProcessEnv;
        catalog: Catalog;
        target?: Target;
        without?: readonly string[];
        runFolder?: string;
        recorded?: { mode: RunMode; source: RunSource; ship?: ShipFacts };
    },
): Promise<CheckResult> {
    const { root, config } = prepared;
    let changed: readonly string[] | undefined;
    const merged = mergedOnceExceptions(root, config);
    const files = repositoryFiles(root);
    const steps = plan({
        root,
        quick: options.quick,
        config,
        catalog: options.catalog,
        files,
        changed: () => (changed ??= changedFiles(root)),
        merged,
        ...(options.target === undefined ? {} : { target: options.target }),
        ...(options.without === undefined ? {} : { without: options.without }),
    });
    const began = performance.now();
    const keep = options.runFolder !== undefined;
    const runFolder = options.runFolder ?? mkdtempSync(path.join(tmpdir(), "suwgate-run-"));
    const failedTests = new Map<string, FailedTest[]>();
    const passedOnRerun = new Map<string, string[]>();
    const executed = new Map<string, number>();
    const stepEnv = { ...options.env, SUWGATE_ROOT: root, SUWGATE_QUICK: options.quick ? "1" : "", SUWGATE_RUN: runFolder };
    const rerunsFailed = (options.env["CI"] ?? "") !== "" && !options.quick && options.target === undefined;
    const results = await runSteps(steps, stepEnv, prepared.stepLimit)
        .then(async (finished) => {
            for (const { step } of finished) {
                const count = options.catalog.executedTests?.(runFolder, step.id) ?? null;
                if (count !== null) executed.set(step.id, count);
            }
            for (const result of finished.filter((one) => one.status === "fail")) {
                const id = result.step.id;
                failedTests.set(id, options.catalog.failedTests?.(runFolder, id) ?? []);
                const args = rerunsFailed ? (options.catalog.rerunArguments?.(runFolder, id) ?? []) : [];
                if (args.length === 0) continue;
                options.catalog.clearReports?.(runFolder, id);
                await rerunStep(result.step, args, stepEnv, prepared.stepLimit);
                const passed = new Set(options.catalog.passedTests?.(runFolder, id) ?? []);
                passedOnRerun.set(
                    id,
                    (failedTests.get(id) ?? []).map((test) => test.name).filter((name) => passed.has(name)),
                );
            }
            return finished;
        })
        .finally(() => {
            if (!keep) rmSync(runFolder, { recursive: true, force: true });
        });
    const totalSeconds = Math.round((performance.now() - began) / 1000);
    const { text, passed } = report({
        results,
        command,
        totalSeconds,
        quickLimit: options.quick ? (prepared.quickLimit ?? config.quickLimitSeconds ?? DEFAULT_QUICK_LIMIT_SECONDS) : null,
        ci: (options.env["CI"] ?? "") !== "",
        exceptions: config.exceptions.length,
        mergedOnce: merged.length,
        verbose: options.verbose,
        ...(options.verbose && options.target !== undefined ? { passedLogOf: options.target.id } : {}),
    });
    if (options.recorded !== undefined) {
        const quickLimit = options.quick ? (prepared.quickLimit ?? config.quickLimitSeconds ?? DEFAULT_QUICK_LIMIT_SECONDS) : null;
        recordRun(
            root,
            runRecord({
                ...options.recorded,
                root,
                results,
                failedTests,
                passedOnRerun,
                executed,
                passed,
                elapsed: (performance.now() - began) / 1000,
                overBudget: quickLimit !== null && totalSeconds > quickLimit && results.every((result) => result.status !== "fail"),
                ci: (options.env["CI"] ?? "") !== "",
                cloud: inCloud(options.env),
                machine: options.env["CLAUDE_CODE_REMOTE_SESSION_ID"],
                ...(options.recorded.mode === "full" ? measured(root, config, files) : {}),
            }),
        );
        sendHistory(root, options.env);
    }
    return { exitCode: passed ? 0 : 1, text };
}

function runRecord(input: {
    mode: RunMode;
    source: RunSource;
    ship?: ShipFacts;
    root: string;
    results: readonly StepResult[];
    failedTests: ReadonlyMap<string, readonly FailedTest[]>;
    passedOnRerun: ReadonlyMap<string, string[]>;
    executed: ReadonlyMap<string, number>;
    passed: boolean;
    elapsed: number;
    overBudget: boolean;
    ci: boolean;
    cloud: boolean;
    machine: string | undefined;
    structure?: PartStructure[];
}): RunRecord {
    const tally = input.results.find((result) => result.guards !== undefined)?.guards;
    return {
        at: new Date().toISOString(),
        mode: input.mode,
        source: input.source,
        branch: branchOf(input.root),
        verdict: input.passed ? "green" : "red",
        seconds: tenths(input.elapsed),
        overBudget: input.overBudget,
        steps: input.results.map((result) => {
            const failed = input.failedTests.get(result.step.id) ?? [];
            const errors = Object.fromEntries(
                failed.flatMap((test): [string, string][] => {
                    const line = errorLine(test.message);
                    return line === "" ? [] : [[test.name, line]];
                }),
            );
            const rerun = input.passedOnRerun.get(result.step.id) ?? [];
            const tests = input.executed.get(result.step.id);
            return {
                id: result.step.id,
                verdict: result.status,
                seconds: tenths(result.elapsed ?? 0),
                ...(failed.length === 0 ? {} : { failed: failed.map((test) => test.name) }),
                ...(Object.keys(errors).length === 0 ? {} : { errors }),
                ...(rerun.length === 0 ? {} : { passedOnRerun: rerun }),
                ...(tests === undefined ? {} : { tests }),
            };
        }),
        ran: tally?.ran ?? [],
        guards: tally?.failed ?? {},
        excepted: tally?.excepted ?? {},
        ci: input.ci,
        ...(input.cloud ? { cloud: true, ...(input.machine === undefined ? {} : { machine: input.machine }) } : {}),
        ...headOf(input.root),
        version: suwgateVersion(),
        ...input.ship,
        ...(input.structure === undefined ? {} : { structure: input.structure }),
    };
}

function measured(root: string, config: Config, files: readonly string[]): { structure?: PartStructure[] } {
    try {
        return { structure: measureStructure(root, config.profiles, config.directories, files) };
    } catch {
        return {};
    }
}

function tenths(seconds: number): number {
    return Math.round(seconds * 10) / 10;
}

export async function check(options: CheckOptions): Promise<CheckResult> {
    const command = `suwgate check${options.quick ? " --quick" : ""}`;
    const prepared = prepare(command, options.cwd, options.env, options.catalog);
    if ("exitCode" in prepared) return prepared;
    return run(command, prepared, {
        ...options,
        recorded: {
            mode: options.mode ?? (options.quick ? "quick" : "full"),
            source: options.source ?? "cli",
            ...(options.ship === undefined ? {} : { ship: options.ship }),
        },
    });
}

function listing(config: Config, root: string, catalog: Catalog): string {
    const listed = listSteps({ root, quick: false, config, catalog, files: [], changed: () => [] });
    const width = Math.max(...listed.map((step) => step.id.length));
    return [
        "usage: suwgate step <id> [--only] [--verbose] [-- <arguments for the step's tool>]; the steps of this repository:",
        ...listed.map(
            (step) =>
                `  ${step.id.padEnd(width)}  ${step.title}${step.args === undefined ? "" : ` [-- args: ${step.args}]`}${step.skipped === undefined ? "" : ` [skipped in suwgate.yml: ${step.skipped}]`}`,
        ),
    ].join("\n");
}

export async function step(options: StepOptions): Promise<CheckResult> {
    const command = `suwgate step${options.id === undefined ? "" : ` ${options.id}`}`;
    const prepared = prepare(command, options.cwd, options.env, options.catalog);
    if ("exitCode" in prepared) return prepared;
    const { config, root } = prepared;
    if (options.id === undefined) return { exitCode: 0, text: listing(config, root, options.catalog) };
    const steps = allSteps(config, options.catalog);
    const chosen = steps.find((candidate) => candidate.id === options.id);
    if (chosen === undefined && options.id !== GUARDS_STEP) {
        return { exitCode: 2, text: `${command}: this repository has no step "${options.id}"\n${listing(config, root, options.catalog)}` };
    }
    if (options.args.length > 0 && chosen?.args === undefined) {
        const taking = steps
            .filter((candidate) => candidate.args !== undefined)
            .map((candidate) => `${candidate.id} (${candidate.args ?? ""})`);
        return {
            exitCode: 2,
            text: `${command}: the step ${options.id} passes no arguments to a tool, so it refuses "-- ${options.args.join(" ")}"; the steps that take them: ${taking.length === 0 ? "none here" : taking.join(", ")}`,
        };
    }
    return run(`${command}${options.only ? " --only" : ""}`, prepared, {
        quick: false,
        verbose: options.verbose,
        env: options.env,
        catalog: options.catalog,
        target: { id: options.id, only: options.only, args: options.args },
        ...(options.runFolder === undefined ? {} : { runFolder: options.runFolder }),
        ...(options.recordedAs === undefined ? {} : { recorded: { mode: options.recordedAs, source: "cli" as const } }),
    });
}
