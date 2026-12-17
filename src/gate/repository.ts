import { existsSync } from "node:fs";
import path from "node:path";

import { git } from "../git.ts";

function lines(output: string | null): string[] {
    return (output ?? "")
        .split("\n")
        .map((line) => line.trimEnd())
        .filter((line) => line.length > 0);
}

export const MAIN_BRANCHES = ["master", "origin/master"];

export function repositoryRoot(cwd: string): string | null {
    return git(cwd, ["rev-parse", "--show-toplevel"])?.trim() ?? null;
}

export function repositoryFiles(root: string): string[] {
    return lines(git(root, ["ls-files", "--cached", "--others", "--exclude-standard"])).filter((file) => existsSync(path.join(root, file)));
}

export function branchPoint(root: string): string | null {
    for (const branch of MAIN_BRANCHES) {
        const base = git(root, ["merge-base", "HEAD", branch])?.trim();
        if (base !== undefined && base.length > 0) return base;
    }
    return null;
}

function changeBase(root: string): string | null {
    return branchPoint(root) ?? git(root, ["rev-parse", "--verify", "-q", "HEAD"])?.trim() ?? null;
}

export function changedFiles(root: string): string[] {
    const base = changeBase(root);
    const committedOrStaged =
        base === null ? git(root, ["ls-files", "--cached"]) : git(root, ["diff", "--name-only", "--diff-filter=d", base]);
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard"]);
    return [...new Set([...lines(committedOrStaged), ...lines(untracked)])].sort();
}

export function fileOnMaster(root: string, file: string): string | null {
    const base = branchPoint(root);
    if (base !== null) return git(root, ["show", `${base}:${file}`]);
    return null;
}
