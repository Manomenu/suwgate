import { execFileSync } from "node:child_process";

export const MAIN_BRANCHES = ["master", "origin/master"];

export function git(root: string, args: readonly string[]): string | null {
    try {
        return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
        return null;
    }
}

export function branchPoint(root: string): string | null {
    for (const branch of MAIN_BRANCHES) {
        const base = git(root, ["merge-base", "HEAD", branch])?.trim();
        if (base !== undefined && base.length > 0) return base;
    }
    return null;
}
