import { execFileSync } from "node:child_process";

import { quickGreen, type QuickCheck } from "./quickGreen.ts";

const SHOWN_LINES = 60;

export interface StopVerdict {
    exitCode: 0 | 2;
    message: string;
}

function leftUncommitted(root: string): boolean {
    try {
        return (
            execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() !==
            ""
        );
    } catch {
        return true;
    }
}

export async function stop(input: string, root: string, quickCheck: QuickCheck): Promise<StopVerdict> {
    if (/"stop_hook_active"\s*:\s*true/.test(input)) return { exitCode: 0, message: "" };
    if (!leftUncommitted(root)) return { exitCode: 0, message: "" };
    const result = await quickGreen(root, quickCheck);
    if (result.exitCode === 0) return { exitCode: 0, message: "" };
    const shown = result.text.split("\n").slice(-SHOWN_LINES).join("\n");
    return { exitCode: 2, message: `The quick gate (suwgate check --quick) is red. Fix it before finishing:\n${shown}` };
}
