import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { hasShipRecord, treeOf } from "./shipRecord.ts";

const BUILT_IN = ["gh pr create"];

const SKIPPED_HOOKS = /(?<![\w-])git\s+(?:\S+\s+)*?(?:push|commit)\b[^;&|]*\s--no-verify(?![\w-])/;

export interface GuardPrVerdict {
    exitCode: 0 | 2;
    message: string;
}

const NO_RECORD =
    "No ship record for this commit: run /suwgate:ship first; it simplifies, checks the changed tests, then pushes and opens the pull request.";

interface BashCall {
    command: string;
    cwd: string;
}

function callOf(input: string, root: string): BashCall {
    try {
        const parsed = JSON.parse(input) as { cwd?: unknown; tool_input?: { command?: unknown } };
        const command = parsed.tool_input?.command;
        return { command: typeof command === "string" ? command : "", cwd: typeof parsed.cwd === "string" ? parsed.cwd : root };
    } catch {
        return { command: "", cwd: root };
    }
}

const CD = /(?:^|[;&|(]\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&|)]+)/g;

function directoryOf(call: BashCall): string {
    const last = [...call.command.matchAll(CD)].at(-1)?.[1];
    if (last === undefined) return call.cwd;
    const unquoted = last.replace(/^(["'])(.*)\1$/, "$2").replace(/^~(?=\/|$)/, homedir());
    return path.resolve(call.cwd, unquoted);
}

function pattern(words: string): RegExp {
    const escaped = words
        .trim()
        .split(/\s+/)
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`(?<![\\w-])${escaped.join("\\s+")}(?![\\w-])`);
}

function withoutSuwgate(directory: string): boolean {
    try {
        const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
            cwd: directory,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        return !existsSync(path.join(top, "suwgate.yml"));
    } catch {
        return false;
    }
}

const SKIPPING = "An agent never skips git hooks: drop --no-verify. A push needs a ship record: run /suwgate:ship, which pushes for you.";

export function guardPr(input: string, root: string, prCommands: readonly string[]): GuardPrVerdict {
    const call = callOf(input, root);
    const skipping = SKIPPED_HOOKS.test(call.command);
    const guarded = [...BUILT_IN, ...prCommands].filter((words) => words.trim() !== "").some((words) => pattern(words).test(call.command));
    if (!skipping && !guarded) return { exitCode: 0, message: "" };
    const directory = directoryOf(call);
    if (withoutSuwgate(directory)) return { exitCode: 0, message: "" };
    if (skipping) return { exitCode: 2, message: SKIPPING };
    if (hasShipRecord(directory, treeOf(directory, "HEAD"))) return { exitCode: 0, message: "" };
    return { exitCode: 2, message: NO_RECORD };
}
