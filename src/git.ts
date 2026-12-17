import { execFileSync } from "node:child_process";

export function git(root: string, args: readonly string[], timeout?: number): string | null {
    try {
        return execFileSync("git", args, {
            cwd: root,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            maxBuffer: 64 * 1024 * 1024,
            env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
            timeout,
        });
    } catch {
        return null;
    }
}
