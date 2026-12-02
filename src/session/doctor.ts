import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { parse } from "yaml";

import type { RunTool } from "./preCommit.ts";

const HOOKS_PATH = ".githooks";
const GATE_JOB = "gate";
const WORKFLOWS = ".github/workflows";

interface DoctorFinding {
    target: string;
    message: string;
}

interface WallFinding extends DoctorFinding {
    check: string;
}

const CHECK_PULL_REQUEST = "pull request required before merging";
const CHECK_GATE = "the gate's check required";
const CHECK_FORCE_PUSH = "force pushes blocked";
const CHECK_DELETION = "deleting the branch blocked";
const CHECK_HOOKS = "local hooks wired";
const REMOTE_CHECKS = [CHECK_PULL_REQUEST, CHECK_GATE, CHECK_FORCE_PUSH, CHECK_DELETION];

interface DoctorCheck {
    name: string;
    state: "holds" | "broken" | "unchecked";
    detail: string;
}

export interface DoctorVerdict {
    exitCode: 0 | 1 | 2;
    text: string;
    checks: DoctorCheck[];
}

export interface DoctorLocal {
    hookFindings: () => Promise<readonly DoctorFinding[]>;
}

type Json = Record<string, unknown>;

type GateCheck = { names: readonly string[] } | { unknown: string };

function record(value: unknown): Json | null {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function text(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
}

function gitConfig(root: string, key: string): string {
    try {
        return execFileSync("git", ["config", "--get", key], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
        return "";
    }
}

function workflowFiles(root: string): { file: string; document: Json }[] {
    const folder = path.join(root, WORKFLOWS);
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
        .filter((file) => /\.ya?ml$/.test(file))
        .sort()
        .flatMap((file) => {
            try {
                const document = record(parse(readFileSync(path.join(folder, file), "utf8")));
                return document === null ? [] : [{ file, document }];
            } catch {
                return [];
            }
        });
}

function innerGateJob(root: string, uses: string): string | null {
    const local = /^\.\/\.github\/workflows\/gate\.ya?ml$/.test(uses);
    if (!local) return GATE_JOB;
    const file = path.join(root, uses);
    if (!existsSync(file)) return null;
    const jobs = record(record(parse(readFileSync(file, "utf8")))?.["jobs"]);
    const job = record(jobs?.[GATE_JOB]);
    return job === null ? null : (text(job["name"]) ?? GATE_JOB);
}

export function gateCheck(root: string): GateCheck {
    const names: string[] = [];
    for (const { document } of workflowFiles(root)) {
        const jobs = record(document["jobs"]) ?? {};
        for (const [id, value] of Object.entries(jobs)) {
            const job = record(value);
            const uses = text(job?.["uses"]);
            if (job === null || uses === null || !/\/gate\.ya?ml(@.+)?$/.test(uses)) continue;
            const inner = innerGateJob(root, uses.replace(/@.+$/, ""));
            if (inner !== null) names.push(`${text(job["name"]) ?? id} / ${inner}`);
        }
    }
    return names.length > 0
        ? { names }
        : { unknown: `no job of ${WORKFLOWS} calls the reusable gate.yml, so the name of the gate's check cannot be read from there` };
}

interface Wall {
    pullRequest: boolean;
    blocksPushes: boolean;
    checks: string[] | null;
    forcePushBlocked: boolean;
    deletionBlocked: boolean;
}

function fromRules(rules: readonly unknown[]): Wall {
    const kinds = rules.flatMap((rule) => text(record(rule)?.["type"]) ?? []);
    const checks = rules.flatMap((rule) => {
        const parameters = record(record(rule)?.["parameters"]);
        const required = parameters?.["required_status_checks"];
        return record(rule)?.["type"] === "required_status_checks" && Array.isArray(required)
            ? required.flatMap((check) => text(record(check)?.["context"]) ?? [])
            : [];
    });
    return {
        pullRequest: kinds.includes("pull_request"),
        blocksPushes: kinds.includes("update"),
        checks: kinds.includes("required_status_checks") ? checks : null,
        forcePushBlocked: kinds.includes("non_fast_forward"),
        deletionBlocked: kinds.includes("deletion"),
    };
}

function fromProtection(protection: Json): Wall {
    const status = record(protection["required_status_checks"]);
    const contexts = Array.isArray(status?.["contexts"]) ? status["contexts"].flatMap((context) => text(context) ?? []) : [];
    const checks = Array.isArray(status?.["checks"]) ? status["checks"].flatMap((check) => text(record(check)?.["context"]) ?? []) : [];
    return {
        pullRequest: record(protection["required_pull_request_reviews"]) !== null,
        blocksPushes: record(protection["restrictions"]) !== null,
        checks: status === null ? null : [...new Set([...contexts, ...checks])],
        forcePushBlocked: record(protection["allow_force_pushes"])?.["enabled"] === false,
        deletionBlocked: record(protection["allow_deletions"])?.["enabled"] === false,
    };
}

function merge(walls: readonly Wall[]): Wall {
    const checkLists = walls.flatMap((wall) => wall.checks ?? []);
    return {
        pullRequest: walls.some((wall) => wall.pullRequest),
        blocksPushes: walls.some((wall) => wall.blocksPushes),
        checks: walls.some((wall) => wall.checks !== null) ? [...new Set(checkLists)] : null,
        forcePushBlocked: walls.some((wall) => wall.forcePushBlocked),
        deletionBlocked: walls.some((wall) => wall.deletionBlocked),
    };
}

async function localFindings(root: string, local: DoctorLocal): Promise<DoctorFinding[]> {
    const findings: DoctorFinding[] = [];
    if (gitConfig(root, "core.hooksPath") !== HOOKS_PATH) {
        findings.push({
            target: "core.hooksPath",
            message: `it does not point at ${HOOKS_PATH}, so the pre-commit and pre-push hooks do not run in this checkout: run git config core.hooksPath ${HOOKS_PATH}`,
        });
    }
    findings.push(...(await local.hookFindings()));
    return findings;
}

function hooksCheck(findings: readonly DoctorFinding[]): DoctorCheck {
    return {
        name: CHECK_HOOKS,
        state: findings.length === 0 ? "holds" : "broken",
        detail: findings.map((finding) => `${finding.target}: ${finding.message}`).join(" "),
    };
}

interface Unreachable {
    cannot: string;
}

function cannot(why: string): Unreachable {
    return { cannot: why };
}

function parseJson(value: string): unknown {
    try {
        return JSON.parse(value);
    } catch {
        return undefined;
    }
}

function failureOf(output: string, what: string): Unreachable {
    if (/auth login|not logged in|GH_TOKEN|authentication/i.test(output)) {
        return cannot("gh is not logged in: run gh auth login, then suwgate doctor again");
    }
    if (/no git remotes|known GitHub host|Could not resolve to a Repository|not a git repository/i.test(output)) {
        return cannot(
            "this repository has no GitHub remote: add one with git remote add origin git@github.com:<owner>/<repo>.git, or run suwgate doctor in a clone of the repository",
        );
    }
    return cannot(
        `${what} failed (${output.trim().split("\n").at(-1) ?? "no output"}): fix what gh reports, then run suwgate doctor again`,
    );
}

async function readWall(root: string, run: RunTool, local: DoctorLocal): Promise<DoctorVerdict | Unreachable> {
    const view = await run("gh", ["repo", "view", "--json", "nameWithOwner,defaultBranchRef"], root);
    if (view.missing)
        return cannot("gh is not installed: install the GitHub CLI (https://cli.github.com), run gh auth login, then suwgate doctor again");
    if (view.exitCode !== 0) return failureOf(view.text, "gh repo view");
    const repository = record(parseJson(view.text));
    const slug = text(repository?.["nameWithOwner"]);
    const branch = text(record(repository?.["defaultBranchRef"])?.["name"]);
    if (slug === null || branch === null) {
        return cannot(
            "gh repo view named no repository or default branch: push the repository to GitHub first, then run suwgate doctor again",
        );
    }
    const rules = await run("gh", ["api", `repos/${slug}/rules/branches/${branch}`], root);
    if (rules.exitCode !== 0) return failureOf(rules.text, `gh api repos/${slug}/rules/branches/${branch}`);
    const ruleList = parseJson(rules.text);
    if (!Array.isArray(ruleList)) return cannot(`gh api repos/${slug}/rules/branches/${branch} did not return a list of rules`);
    const protection = await run("gh", ["api", `repos/${slug}/branches/${branch}/protection`], root);
    let protectionWall: Wall | null = null;
    if (protection.exitCode === 0) {
        const parsed = record(parseJson(protection.text));
        protectionWall = parsed === null ? null : fromProtection(parsed);
    } else if (!/Branch not protected/i.test(protection.text)) {
        if (/HTTP 40[13]/.test(protection.text)) {
            return cannot(
                `the gh login cannot read the branch protection of ${slug} (the call needs read access to the repository's Administration): log in as an owner of the repository with gh auth login, then run suwgate doctor again`,
            );
        }
        return failureOf(protection.text, `gh api repos/${slug}/branches/${branch}/protection`);
    }
    const wall = merge([fromRules(ruleList), ...(protectionWall === null ? [] : [protectionWall])]);
    const settings = `https://github.com/${slug}/settings/rules`;
    const findings: WallFinding[] = [];
    const notes: string[] = [];
    if (!wall.pullRequest && !wall.blocksPushes) {
        findings.push({
            check: CHECK_PULL_REQUEST,
            target: branch,
            message: `nothing requires a pull request before merging or blocks direct pushes, so anyone can push to ${branch}: open ${settings}, New ruleset, New branch ruleset, target ${branch}, enable "Require a pull request before merging"`,
        });
    }
    if (wall.checks === null || wall.checks.length === 0) {
        findings.push({
            check: CHECK_GATE,
            target: branch,
            message: `no status check is required, so a red gate does not stop a merge: in the ruleset of ${settings} enable "Require status checks to pass" and add the gate's check`,
        });
    } else {
        const expected = gateCheck(root);
        if ("names" in expected) {
            const missing = expected.names.filter((name) => !wall.checks?.includes(name));
            if (missing.length > 0) {
                findings.push({
                    check: CHECK_GATE,
                    target: branch,
                    message: `the required checks (${wall.checks.join(", ")}) lack the gate's check ${missing.map((name) => `"${name}"`).join(", ")}: in the ruleset of ${settings}, under "Require status checks to pass", add it (it appears after the gate has run once)`,
                });
            }
        } else {
            notes.push(
                `note: ${expected.unknown}; the required checks are ${wall.checks.join(", ")}: confirm in ${settings} that the gate is among them`,
            );
        }
    }
    if (!wall.forcePushBlocked) {
        findings.push({
            check: CHECK_FORCE_PUSH,
            target: branch,
            message: `force pushes are not blocked: in the ruleset of ${settings} enable "Block force pushes"`,
        });
    }
    if (!wall.deletionBlocked) {
        findings.push({
            check: CHECK_DELETION,
            target: branch,
            message: `deleting the branch is not blocked: in the ruleset of ${settings} enable "Restrict deletions"`,
        });
    }
    const hooks = await localFindings(root, local);
    findings.push(...hooks.map((finding) => ({ ...finding, check: CHECK_HOOKS })));
    const lines = findings.map((finding) => `${finding.target}: ${finding.message}`);
    const checks = [...REMOTE_CHECKS, CHECK_HOOKS].map((name): DoctorCheck => {
        const own = findings.filter((finding) => finding.check === name);
        return {
            name,
            state: own.length === 0 ? "holds" : "broken",
            detail: name === CHECK_HOOKS ? hooksCheck(hooks).detail : own.map((finding) => finding.message).join(" "),
        };
    });
    if (findings.length === 0) {
        return { exitCode: 0, text: [`suwgate doctor: the wall is up on ${branch} of ${slug}`, ...notes].join("\n"), checks };
    }
    return {
        exitCode: 1,
        text: [
            ...lines,
            ...notes,
            `suwgate doctor: ${findings.length} finding${findings.length === 1 ? "" : "s"} on ${branch} of ${slug}: fix them above`,
        ].join("\n"),
        checks,
    };
}

export async function doctor(root: string, run: RunTool, local: DoctorLocal): Promise<DoctorVerdict> {
    const wall = await readWall(root, run, local);
    if (!("cannot" in wall)) return wall;
    return {
        exitCode: 2,
        text: `suwgate doctor: cannot check the remote wall: ${wall.cannot}`,
        checks: [
            ...REMOTE_CHECKS.map((name): DoctorCheck => ({ name, state: "unchecked", detail: wall.cannot })),
            hooksCheck(await localFindings(root, local)),
        ],
    };
}
