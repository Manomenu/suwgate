import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { git } from "../git.ts";

function output(root: string, args: readonly string[]): string {
    return git(root, args)?.trim() ?? "";
}

function recordFile(root: string): string {
    return path.resolve(root, output(root, ["rev-parse", "--git-path", "suwgate-ship"]));
}

export function treeOf(root: string, revision: string): string {
    return output(root, ["rev-parse", `${revision}^{tree}`]);
}

export function hasShipRecord(root: string, tree: string): boolean {
    const file = recordFile(root);
    return tree !== "" && existsSync(file) && readFileSync(file, "utf8").trim() === tree;
}

export function writeShipRecord(root: string, tree: string): void {
    writeFileSync(recordFile(root), `${tree}\n`);
}

export function isClean(root: string): boolean {
    return output(root, ["status", "--porcelain"]) === "";
}
