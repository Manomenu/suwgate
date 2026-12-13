import { execFileSync } from "node:child_process";
import path from "node:path";

import type { RunTool } from "./preCommit.ts";

export const PRETTIER_WRITE = ["exec", "prettier", "--write", "--ignore-unknown", "--log-level", "warn"] as const;

function names(root: string, args: readonly string[]): string[] {
    return execFileSync("git", [...args, "--name-only", "-z"], { cwd: root, encoding: "utf8" })
        .split("\0")
        .filter((name) => name !== "");
}

function inside(folder: string, file: string): boolean {
    return folder === "" || file.startsWith(`${folder}/`);
}

export async function formatStaged(root: string, folders: readonly string[], run: RunTool): Promise<string[]> {
    const partly = new Set(names(root, ["diff"]));
    const staged = names(root, ["diff", "--cached", "--diff-filter=ACMR"]).filter((file) => !partly.has(file));
    const formatted: string[] = [];
    for (const folder of folders) {
        const files = staged.filter((file) => inside(folder, file) && !formatted.includes(file));
        if (files.length === 0) continue;
        const cwd = path.join(root, folder);
        const result = await run("pnpm", [...PRETTIER_WRITE, ...files.map((file) => path.relative(cwd, path.join(root, file)))], cwd);
        if (result.missing || result.exitCode !== 0) continue;
        execFileSync("git", ["add", "--", ...files], { cwd: root });
        formatted.push(...files);
    }
    return formatted;
}
