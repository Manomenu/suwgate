import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { Failure, quoted, type Io } from "./process.ts";
import type { DevSettings } from "./settings.ts";

export const CHECKOUT_ENV_USAGE = `usage: eval "$(suwgate dev checkout-env)"
Prints shell \`export\` lines, so the shell that evals them has the variables of this checkout: the builds leave no worker
processes behind (MSBUILDDISABLENODEREUSE, DOTNET_CLI_USE_MSBUILD_SERVER), and a linked git worktree gets its own test and
e2e databases and its own e2e ports, so checkouts that run the gate or the browser tests at the same time do not collide.
The main checkout and CI keep the plain names and ports (<database>_e2e, ports dev.ports.e2eServer and e2eWeb). A linked
worktree takes a suffix from its directory name (lower-case [a-z0-9_], at most 30 chars, and a hash of the repository's git
directory and that name, so same-named worktrees of two repositories differ) for the database names and a port pair
(20000-29999) from the same hash. It records the suffix in the repository's git directory, and suwgate dev db prune, which
the e2e step runs first, drops the databases of a recorded worktree that is gone, never those of another clone. A value already in the environment wins. What it chose goes to stderr.`;

const SUFFIX_NAME_LENGTH = 30;
const PORT_BASE = 20000;
const PORT_PAIRS = 5000;

export function checkoutHash(repository: string, checkoutName: string): number {
    return createHash("sha256").update(`${repository}\n${checkoutName}`).digest().readUInt32BE(0);
}

export function suffixOf(name: string, hash: number): string {
    const safe = Array.from(Buffer.from(name.toLowerCase(), "utf8"), (byte) =>
        /[a-z0-9_]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : "_",
    ).join("");
    return `${safe.slice(0, SUFFIX_NAME_LENGTH)}_${hash}`;
}

export function checkoutDatabases(name: string, suffix: string): { e2e: string; test: string } {
    return { e2e: `${name}_e2e_${suffix}`, test: `${name}_test_${suffix}` };
}

export interface CheckoutInputs {
    checkoutName: string;
    repository: string;
    linked: boolean;
    ci: boolean;
    env: Readonly<Record<string, string | undefined>>;
    settings: DevSettings;
}

export interface CheckoutEnv {
    variables: [string, string][];
    notice: string | null;
    suffix: string | null;
}

export function checkoutEnv(inputs: CheckoutInputs): CheckoutEnv {
    const { settings, env } = inputs;
    const chosen = (name: string, fallback: string): string => {
        const set = env[name];
        return set !== undefined && set !== "" ? set : fallback;
    };
    const { database } = settings;
    const isolated = !inputs.ci && inputs.linked;
    const hash = checkoutHash(inputs.repository, inputs.checkoutName);
    const suffix = suffixOf(inputs.checkoutName, hash);
    const base = PORT_BASE + (hash % PORT_PAIRS) * 2;
    const own = checkoutDatabases(database.name, suffix);
    const variables: [string, string][] = [
        ["MSBUILDDISABLENODEREUSE", "1"],
        ["DOTNET_CLI_USE_MSBUILD_SERVER", "0"],
        ["E2E_DATABASE", chosen("E2E_DATABASE", isolated ? own.e2e : `${database.name}_e2e`)],
    ];
    if (isolated) {
        variables.push([
            "TEST_CONNECTION_STRING",
            chosen(
                "TEST_CONNECTION_STRING",
                `Host=127.0.0.1;Port=${settings.ports.database};Database=${own.test};Username=${database.user};Password=${database.password}`,
            ),
        ]);
    }
    variables.push(
        ["E2E_SERVER_PORT", chosen("E2E_SERVER_PORT", String(isolated ? base : settings.ports.e2eServer))],
        ["E2E_WEB_PORT", chosen("E2E_WEB_PORT", String(isolated ? base + 1 : settings.ports.e2eWeb))],
    );
    const value = (name: string) => variables.find(([key]) => key === name)?.[1] ?? "";
    const notice = isolated
        ? `checkout ${inputs.checkoutName}: test database ${own.test}, e2e database ${value("E2E_DATABASE")}, e2e ports ${value("E2E_SERVER_PORT")}/${value("E2E_WEB_PORT")}`
        : null;
    return { variables, notice, suffix: isolated ? suffix : null };
}

export function exportLines(variables: readonly (readonly [string, string])[]): string {
    return variables.map(([name, value]) => `export ${name}=${quoted(value)}`).join("\n");
}

function gitPath(root: string, args: readonly string[]): string | null {
    try {
        return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
        return null;
    }
}

export interface GitCheckout {
    repository: string;
    linked: boolean;
}

export function gitCheckout(root: string): GitCheckout {
    const gitDir = gitPath(root, ["rev-parse", "--absolute-git-dir"]);
    const commonDir = gitPath(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (gitDir === null || commonDir === null) {
        throw new Failure(
            `suwgate dev checkout-env: ${root} is not a git checkout, so a linked worktree cannot be told from the main one: run it in a cloned repository or worktree`,
        );
    }
    return { repository: commonDir, linked: gitDir !== commonDir };
}

const SUFFIX_RECORD = "suwgate-checkout-suffixes";

function recordedSuffixes(repository: string): string[] {
    const record = path.join(repository, SUFFIX_RECORD);
    return existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean) : [];
}

function recordSuffix(repository: string, suffix: string): void {
    if (!recordedSuffixes(repository).includes(suffix)) appendFileSync(path.join(repository, SUFFIX_RECORD), `${suffix}\n`);
}

function liveSuffixes(root: string, repository: string): Set<string> {
    const listed = gitPath(root, ["worktree", "list", "--porcelain"]);
    if (listed === null) throw new Failure(`suwgate dev db prune: git worktree list failed in ${root}, so no worktree can be called gone`);
    const linkedNames = listed
        .split("\n")
        .filter((line) => line.startsWith("worktree "))
        .slice(1)
        .map((line) => path.basename(line.slice("worktree ".length)));
    return new Set(linkedNames.map((name) => suffixOf(name, checkoutHash(repository, name))));
}

export function goneCheckoutSuffixes(root: string): string[] {
    const { repository } = gitCheckout(root);
    const live = liveSuffixes(root, repository);
    return recordedSuffixes(repository).filter((suffix) => !live.has(suffix));
}

export function forgetCheckoutSuffixes(root: string, gone: readonly string[]): void {
    if (gone.length === 0) return;
    const { repository } = gitCheckout(root);
    const kept = recordedSuffixes(repository).filter((suffix) => !gone.includes(suffix));
    writeFileSync(path.join(repository, SUFFIX_RECORD), kept.map((suffix) => `${suffix}\n`).join(""));
}

function checkoutEnvOf(settings: DevSettings, env: Readonly<Record<string, string | undefined>>): CheckoutEnv {
    const ci = (env["CI"] ?? "") !== "";
    const checkout = ci ? { repository: settings.root, linked: false } : gitCheckout(settings.root);
    const result = checkoutEnv({ checkoutName: path.basename(settings.root), ...checkout, ci, env, settings });
    if (result.suffix !== null) recordSuffix(checkout.repository, result.suffix);
    return result;
}

export function runCheckoutEnv(
    args: readonly string[],
    settings: DevSettings,
    env: Readonly<Record<string, string | undefined>>,
    io: Io,
): number {
    if (args.length > 0) {
        io.err(CHECKOUT_ENV_USAGE);
        return 2;
    }
    const result = checkoutEnvOf(settings, env);
    io.out(exportLines(result.variables));
    if (result.notice !== null) io.err(result.notice);
    return 0;
}
