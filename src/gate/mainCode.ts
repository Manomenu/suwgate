import { execFileSync } from "node:child_process";

import { git, isAncestor } from "../git.ts";

export const MAIN_BRANCH = "master";
const FETCHED = "refs/suwgate/master";
const ORIGIN = `refs/remotes/origin/${MAIN_BRANCH}`;
const NETWORK_TIMEOUT_MS = 30_000;
const READ_BUFFER_BYTES = 1024 * 1024 * 1024;

const exists = (root: string, ref: string): boolean => git(root, ["rev-parse", "--verify", "--quiet", ref]) !== null;

export function fetchMain(root: string): void {
    git(
        root,
        ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--refmap=", "origin", `+refs/heads/${MAIN_BRANCH}:${FETCHED}`],
        NETWORK_TIMEOUT_MS,
    );
}

export function mainRef(root: string): string {
    const [fetched, origin] = [exists(root, FETCHED), exists(root, ORIGIN)];
    if (fetched && !(origin && isAncestor(root, FETCHED, ORIGIN))) return FETCHED;
    if (origin) return ORIGIN;
    return exists(root, MAIN_BRANCH) ? MAIN_BRANCH : "HEAD";
}

export function filesAt(root: string, commit: string): string[] {
    return (git(root, ["ls-tree", "-r", "-z", "--name-only", commit]) ?? "").split("\0").filter((file) => file !== "");
}

export function textsAt(root: string, commit: string, files: readonly string[]): Map<string, string> {
    const output = execFileSync("git", ["cat-file", "--batch"], {
        cwd: root,
        input: files.map((file) => `${commit}:${file}\n`).join(""),
        maxBuffer: READ_BUFFER_BYTES,
        stdio: ["pipe", "pipe", "ignore"],
    });
    const found = new Map<string, string>();
    let offset = 0;
    for (const file of files) {
        const end = output.indexOf(10, offset);
        const size = Number(/^\S+ blob (\d+)$/.exec(output.toString("utf8", offset, end))?.[1] ?? -1);
        offset = end + 1;
        if (size < 0) continue;
        found.set(file, output.toString("utf8", offset, offset + size));
        offset += size + 1;
    }
    return found;
}
