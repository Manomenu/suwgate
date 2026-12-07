import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export type QuickCheck = () => Promise<{ exitCode: number; text: string }>;

function git(root: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): string {
    try {
        return execFileSync("git", args, { cwd: root, env, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim();
    } catch {
        return "";
    }
}

function workingTree(root: string): string {
    const folder = mkdtempSync(path.join(tmpdir(), "suwgate-tree-"));
    const index = path.join(folder, "index");
    try {
        const own = path.resolve(root, git(root, ["rev-parse", "--git-path", "index"]));
        if (existsSync(own)) {
            copyFileSync(own, index);
            const { atime, mtime } = statSync(own);
            utimesSync(index, atime, mtime);
        }
        const env = { ...process.env, GIT_INDEX_FILE: index };
        git(root, ["add", "--all"], env);
        return git(root, ["write-tree"], env);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

export async function quickGreen(root: string, quickCheck: QuickCheck): ReturnType<QuickCheck> {
    const marker = path.resolve(root, git(root, ["rev-parse", "--git-path", "suwgate-quick-green"]));
    const tree = workingTree(root);
    if (tree !== "" && existsSync(marker) && readFileSync(marker, "utf8").trim() === tree) return { exitCode: 0, text: "" };
    const result = await quickCheck();
    if (result.exitCode === 0 && tree !== "") writeFileSync(marker, `${tree}\n`);
    return result;
}
