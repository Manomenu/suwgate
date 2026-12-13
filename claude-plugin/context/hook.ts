import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

interface HookInput {
    cwd?: unknown;
    tool_input?: { file_path?: unknown; notebook_path?: unknown; command?: unknown };
}

const GATE_HOOKS = new Set(["stop", "guard-edit", "guard-pr"]);
const SUWGATE_PACKAGE = '"name": "@maniumek/suwgate"';
const DIRECTORY = String.raw`("[^"]+"|'[^']+'|[^\s;&|)]+)`;
const CD = new RegExp(String.raw`(?:^|[;&|(]\s*)cd\s+${DIRECTORY}`, "g");
const GIT_C = new RegExp(String.raw`(?<![\w-])git\s+-C\s+${DIRECTORY}`, "g");

function parse(text: string): HookInput {
    try {
        const value: unknown = JSON.parse(text);
        return typeof value === "object" && value !== null ? value : {};
    } catch {
        return {};
    }
}

function resolved(from: string, written: string | undefined): string {
    if (written === undefined) return from;
    return path.resolve(from, written.replace(/^(["'])(.*)\1$/, "$2").replace(/^~(?=\/|$)/, homedir()));
}

function startOf(input: HookInput): string {
    const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
    if (typeof target === "string" && path.isAbsolute(target)) return path.dirname(target);
    const cwd = typeof input.cwd === "string" ? input.cwd : process.cwd();
    const command = typeof input.tool_input?.command === "string" ? input.tool_input.command : "";
    const changed = resolved(cwd, [...command.matchAll(CD)].at(-1)?.[1]);
    return resolved(changed, [...command.matchAll(GIT_C)].at(-1)?.[1]);
}

function nearestExisting(directory: string): string {
    let current = directory;
    while (!existsSync(current) && path.dirname(current) !== current) current = path.dirname(current);
    return current;
}

function repositoryRoot(directory: string): string | null {
    try {
        return execFileSync("git", ["rev-parse", "--show-toplevel"], {
            cwd: nearestExisting(directory),
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        return null;
    }
}

function suwgateOf(root: string): string[] | null {
    const candidates = [path.join(root, "node_modules", ".bin", "suwgate")].concat(
        readdirSync(root).map((folder) => path.join(root, folder, "node_modules", ".bin", "suwgate")),
    );
    const installed = candidates.find((candidate) => existsSync(candidate));
    if (installed !== undefined) return [installed];
    const manifest = path.join(root, "package.json");
    const cli = path.join(root, "src", "cli.ts");
    const isSuwgate = existsSync(cli) && existsSync(manifest) && readFileSync(manifest, "utf8").includes(SUWGATE_PACKAGE);
    return isSuwgate ? [process.execPath, cli] : null;
}

function hasSuwgate(root: string | null): root is string {
    return root !== null && existsSync(path.join(root, "suwgate.yml"));
}

function checkoutsUnder(directory: string): string[] {
    if (!existsSync(directory)) return [];
    return readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(path.join(directory, entry.name, ".git")))
        .map((entry) => path.join(directory, entry.name))
        .filter((root) => hasSuwgate(root));
}

function rootsOf(args: readonly string[], input: HookInput): string[] {
    const start = startOf(input);
    const root = repositoryRoot(start);
    if (hasSuwgate(root)) return [root];
    return root === null && args[1] === "stop" ? checkoutsUnder(start) : [];
}

function isGateHook(args: readonly string[]): boolean {
    return args[0] === "hook" && GATE_HOOKS.has(args[1] ?? "");
}

function wiredByProject(root: string, args: readonly string[]): boolean {
    const project = process.env["CLAUDE_PROJECT_DIR"];
    if (!isGateHook(args) || project === undefined || path.resolve(project) !== root) return false;
    const settings = path.join(root, ".claude", "settings.json");
    return existsSync(settings) && readFileSync(settings, "utf8").includes(`hook ${args[1] ?? ""}`);
}

function runIn(root: string, args: readonly string[], text: string): number {
    if (wiredByProject(root, args)) return 0;
    const [program, ...prefix] = suwgateOf(root) ?? [];
    if (program === undefined) return 0;
    const gate = isGateHook(args);
    const result = spawnSync(program, [...prefix, ...args], {
        cwd: root,
        input: text,
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
        stdio: ["pipe", "inherit", gate ? "inherit" : "ignore"],
    });
    return gate ? (result.status ?? 0) : 0;
}

function run(args: readonly string[], text: string): number {
    const codes = rootsOf(args, parse(text)).map((root) => runIn(root, args, text));
    return Math.max(0, ...codes);
}

process.exitCode = run(process.argv.slice(2), readFileSync(0, "utf8"));
