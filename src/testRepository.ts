import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach } from "vitest";

type Files = Readonly<Record<string, string>>;

const folders: string[] = [];

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

export function temporaryFolder(): string {
    const folder = mkdtempSync(path.join(tmpdir(), "suwgate-test-"));
    folders.push(folder);
    return folder;
}

function gitAt(root: string, env: NodeJS.ProcessEnv, args: readonly string[]): string {
    return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: root,
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
    }).trim();
}

export function git(root: string, ...args: readonly string[]): string {
    return gitAt(root, process.env, args);
}

export function write(root: string, files: Files): void {
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
    }
}

export function commit(root: string, files: Files, { message = "change", at }: { message?: string; at?: string } = {}): string {
    write(root, files);
    git(root, "add", "-A");
    const env = at === undefined ? process.env : { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at };
    const empty = Object.keys(files).length === 0 ? ["--allow-empty"] : [];
    gitAt(root, env, ["commit", "-q", ...empty, "-m", message]);
    return git(root, "rev-parse", "HEAD");
}

export function repository(files: Files = {}): string {
    const root = temporaryFolder();
    git(root, "init", "-q", "-b", "master");
    write(root, files);
    return root;
}
