import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function git(root: string, args: readonly string[]): string {
    try {
        return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
        return "";
    }
}

function recordFile(root: string): string {
    return path.resolve(root, git(root, ["rev-parse", "--git-path", "suwgate-ship"]));
}

export function treeOf(root: string, revision: string): string {
    return git(root, ["rev-parse", `${revision}^{tree}`]);
}

export function hasShipRecord(root: string, tree: string): boolean {
    const file = recordFile(root);
    return tree !== "" && existsSync(file) && readFileSync(file, "utf8").trim() === tree;
}

export function writeShipRecord(root: string, tree: string): void {
    writeFileSync(recordFile(root), `${tree}\n`);
}

export function isClean(root: string): boolean {
    return git(root, ["status", "--porcelain"]) === "";
}
