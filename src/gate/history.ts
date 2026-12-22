import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";

import type { PartStructure } from "./structure.ts";

export const HISTORY_FILE = "suwgate-runs.jsonl";
const MAX_HISTORY_BYTES = 5 * 1024 * 1024;

export type RunMode = "quick" | "full" | "ship" | "step";
export type ShipReason = "first" | "main" | "ship" | "review" | "proof" | "ci" | "flaky" | "change";
export type ChangeKind = "feature" | "behaviour change" | "bug fix" | "no code" | "refactor";
export type RunSource = "cli" | "stop" | "pre-commit";
export type Environment = "laptop" | "cloud" | "ci";

interface StepRecord {
    id: string;
    verdict: "pass" | "fail" | "skip";
    seconds: number;
    failed?: string[];
    errors?: Record<string, string>;
    passedOnRerun?: string[];
    tests?: number;
}

export interface RunRecord {
    id?: string;
    at: string;
    mode: RunMode;
    source: RunSource;
    branch: string;
    verdict: "green" | "red";
    seconds: number;
    overBudget: boolean;
    steps: StepRecord[];
    ran: string[];
    guards: Record<string, number>;
    excepted: Record<string, number>;
    ci: boolean;
    cloud?: boolean;
    machine?: string;
    commit?: string;
    clean?: boolean;
    version?: string;
    reason?: ShipReason;
    kind?: ChangeKind;
    productLines?: number;
    run?: string;
    structure?: PartStructure[];
}

const ERROR_LENGTH = 200;
const HIDDEN = "***";
const SECRETS: readonly [RegExp, string][] = [
    [/\b\w+=[^;\s]*(?:;\s*\w+(?: \w+)?=[^;\s]*)+;?/g, HIDDEN],
    [/\b(bearer|basic)\s+[\w\-.~+/]+=*/gi, `$1 ${HIDDEN}`],
    [/\b([a-z][\w+.-]*:\/\/)[^\s/@]+@/gi, `$1${HIDDEN}@`],
    [/\b(password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|authorization)(["']?\s*[:=]\s*["']?)[^\s"';,]+/gi, `$1$2${HIDDEN}`],
    [/\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{32,}/gi, HIDDEN],
];

export function errorLine(message: string): string {
    const line = stripVTControlCharacters(message)
        .split("\n")
        .map((one) => one.trim())
        .find((one) => one !== "");
    return SECRETS.reduce((text, [pattern, by]) => text.replace(pattern, by), line ?? "").slice(0, ERROR_LENGTH);
}

export const inCloud = (env: NodeJS.ProcessEnv): boolean => env["CLAUDE_CODE_REMOTE"] === "true";

export const environmentOf = (run: RunRecord): Environment => (run.ci ? "ci" : run.cloud === true ? "cloud" : "laptop");

export type ShipFacts = Pick<RunRecord, "reason" | "kind" | "productLines">;

function git(root: string, args: readonly string[]): string {
    try {
        return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
        return "";
    }
}

export function inCommonDir(root: string, file: string): string | null {
    const common = git(root, ["rev-parse", "--git-common-dir"]);
    return common === "" ? null : path.join(path.resolve(root, common), file);
}

export function historyFile(root: string): string | null {
    return inCommonDir(root, HISTORY_FILE);
}

export function headOf(root: string): { commit?: string; clean: boolean } {
    const commit = git(root, ["rev-parse", "-q", "--verify", "HEAD"]);
    return { ...(commit === "" ? {} : { commit }), clean: git(root, ["status", "--porcelain"]) === "" };
}

export function suwgateVersion(): string {
    try {
        return (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;
    } catch {
        return "";
    }
}

export function branchOf(root: string): string {
    return git(root, ["symbolic-ref", "-q", "--short", "HEAD"]) || "HEAD";
}

function dropOldestHalf(file: string): void {
    const lines = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "");
    const kept = `${file}.${process.pid}.tmp`;
    writeFileSync(
        kept,
        lines
            .slice(Math.ceil(lines.length / 2))
            .map((line) => `${line}\n`)
            .join(""),
    );
    renameSync(kept, file);
}

export function appendCapped(file: string, line: string, maxBytes: number = MAX_HISTORY_BYTES): void {
    try {
        if (statSync(file).size > maxBytes) dropOldestHalf(file);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    appendFileSync(file, `${line}\n`);
}

export function recordRun(root: string, record: RunRecord, maxBytes: number = MAX_HISTORY_BYTES): void {
    try {
        const file = historyFile(root);
        if (file === null) return;
        appendCapped(file, JSON.stringify({ ...record, id: record.id ?? randomUUID() }), maxBytes);
    } catch {
        return;
    }
}

export function readRuns(root: string): RunRecord[] {
    const file = historyFile(root);
    if (file === null) return [];
    let text: string;
    try {
        text = readFileSync(file, "utf8");
    } catch {
        return [];
    }
    return parseRuns(text);
}

const MODES: readonly string[] = ["quick", "full", "ship", "step"];
const STEP_VERDICTS: readonly string[] = ["pass", "fail", "skip"];

function counts(value: unknown): boolean {
    return typeof value === "object" && value !== null && Object.values(value).every((count) => typeof count === "number");
}

function optionalNames(value: unknown): boolean {
    return value === undefined || strings(value);
}

function isStep(value: unknown): boolean {
    const step = value as {
        id?: unknown;
        verdict?: unknown;
        seconds?: unknown;
        failed?: unknown;
        errors?: unknown;
        passedOnRerun?: unknown;
        tests?: unknown;
    } | null;
    return (
        optionalNames(step?.failed) &&
        (step?.errors === undefined ||
            (typeof step.errors === "object" &&
                step.errors !== null &&
                Object.values(step.errors).every((line) => typeof line === "string"))) &&
        optionalNames(step?.passedOnRerun) &&
        (step?.tests === undefined || typeof step.tests === "number") &&
        typeof step?.id === "string" &&
        typeof step.verdict === "string" &&
        STEP_VERDICTS.includes(step.verdict) &&
        typeof step.seconds === "number"
    );
}

function strings(value: unknown): boolean {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isPart(value: unknown): boolean {
    const part = value as Partial<Record<keyof PartStructure, unknown>> | null;
    return (
        typeof part?.profile === "string" &&
        typeof part.files === "number" &&
        typeof part.reach === "number" &&
        strings(part.tangle) &&
        Array.isArray(part.worst) &&
        part.worst.every((worst: unknown) => {
            const file = worst as { file?: unknown; dependencies?: unknown; tangledWith?: unknown } | null;
            return typeof file?.file === "string" && typeof file.dependencies === "number" && strings(file.tangledWith);
        })
    );
}

function isRun(value: unknown): value is RunRecord {
    if (typeof value !== "object" || value === null) return false;
    const run = value as Partial<Record<keyof RunRecord, unknown>>;
    return (
        typeof run.at === "string" &&
        !Number.isNaN(Date.parse(run.at)) &&
        typeof run.mode === "string" &&
        MODES.includes(run.mode) &&
        typeof run.branch === "string" &&
        (run.verdict === "green" || run.verdict === "red") &&
        typeof run.seconds === "number" &&
        Array.isArray(run.steps) &&
        run.steps.every(isStep) &&
        Array.isArray(run.ran) &&
        run.ran.every((id: unknown) => typeof id === "string") &&
        counts(run.guards) &&
        counts(run.excepted) &&
        (run.structure === undefined || (Array.isArray(run.structure) && run.structure.every(isPart)))
    );
}

export function parseRuns(text: string): RunRecord[] {
    return text.split("\n").flatMap((line) => {
        try {
            const parsed: unknown = JSON.parse(line);
            return isRun(parsed) ? [parsed] : [];
        } catch {
            return [];
        }
    });
}
