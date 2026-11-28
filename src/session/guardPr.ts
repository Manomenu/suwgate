import { hasShipRecord, treeOf } from "./shipRecord.ts";

const BUILT_IN = ["gh pr create"];

const SKIPPED_HOOKS = /(?<![\w-])git\s+(?:\S+\s+)*?(?:push|commit)\b[^;&|]*\s--no-verify(?![\w-])/;

export interface GuardPrVerdict {
    exitCode: 0 | 2;
    message: string;
}

const NO_RECORD =
    "No ship record for this commit: run /suwagent:ship first; it simplifies, checks the changed tests, then pushes and opens the pull request.";

function commandOf(input: string): string {
    try {
        const parsed = JSON.parse(input) as { tool_input?: { command?: unknown } };
        const command = parsed.tool_input?.command;
        return typeof command === "string" ? command : "";
    } catch {
        return "";
    }
}

function pattern(words: string): RegExp {
    const escaped = words
        .trim()
        .split(/\s+/)
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`(?<![\\w-])${escaped.join("\\s+")}(?![\\w-])`);
}

const SKIPPING = "An agent never skips git hooks: drop --no-verify. A push needs a ship record: run /suwagent:ship, which pushes for you.";

export function guardPr(input: string, root: string, prCommands: readonly string[]): GuardPrVerdict {
    const command = commandOf(input);
    if (SKIPPED_HOOKS.test(command)) return { exitCode: 2, message: SKIPPING };
    const guarded = [...BUILT_IN, ...prCommands].filter((words) => words.trim() !== "").some((words) => pattern(words).test(command));
    if (!guarded || hasShipRecord(root, treeOf(root, "HEAD"))) return { exitCode: 0, message: "" };
    return { exitCode: 2, message: NO_RECORD };
}
