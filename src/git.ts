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

export const MAIN_BRANCHES = ["master", "origin/master"] as const;

export function isAncestor(root: string, older: string, newer: string): boolean {
    return git(root, ["merge-base", "--is-ancestor", older, newer]) !== null;
}

export function branchPoint(root: string): string | null {
    const mains = MAIN_BRANCHES.filter((branch) => git(root, ["rev-parse", "--verify", "-q", branch]) !== null);
    if (mains.length === 0) return null;
    const tips = ["HEAD", "MERGE_HEAD"].filter((tip) => git(root, ["rev-parse", "--verify", "-q", tip]) !== null);
    const bases = tips.map((tip) => git(root, ["merge-base", tip, ...mains])?.trim() ?? "").filter((base) => base !== "");
    return bases.find((base) => bases.every((other) => isAncestor(root, other, base))) ?? bases[0] ?? null;
}

export function changedOnBranch(root: string): string[] {
    const base = branchPoint(root);
    if (base === null) return [];
    const changed = [git(root, ["diff", "--name-only", "--no-renames", base]), git(root, ["ls-files", "--others", "--exclude-standard"])];
    return [...new Set(changed.flatMap((output) => (output ?? "").split("\n").filter((line) => line !== "")))].sort();
}
