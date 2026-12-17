import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { findOwnInstall } from "./ownInstall.ts";

const CLI = path.resolve(import.meta.dirname, "..", "cli.ts");
const folders: string[] = [];

function repository(files: Record<string, string>): string {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-own-"));
    folders.push(root);
    execFileSync("git", ["init", "-q", "-b", "master"], { cwd: root });
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
    }
    return root;
}

const DECLARING = JSON.stringify({ devDependencies: { "@maniumek/suwgate": "0.20.0" } });
const INSTALLED = "node_modules/@maniumek/suwgate";
const installed = (folder: string) => ({
    [`${folder}${INSTALLED}/package.json`]: JSON.stringify({ bin: { suwgate: "dist/cli.js" } }),
    [`${folder}${INSTALLED}/dist/cli.js`]: 'console.log("own " + process.argv.slice(2).join(" ")); process.exit(7);',
});

afterEach(() => {
    for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true });
});

describe("the repository's own suwgate", () => {
    it("is found in the folder whose package.json declares it, the root or one folder below", () => {
        const inWeb = repository({ "Myapp.Web/package.json": DECLARING, ...installed("Myapp.Web/") });
        const inRoot = repository({ "package.json": DECLARING, ...installed("") });

        expect(findOwnInstall(inWeb)).toEqual({
            cli: path.join(inWeb, "Myapp.Web", INSTALLED, "dist/cli.js"),
            declaredIn: path.join(inWeb, "Myapp.Web"),
        });
        expect(findOwnInstall(inRoot).cli).toBe(path.join(inRoot, INSTALLED, "dist/cli.js"));
    });

    it("is missing when declared and not installed, and absent when no package.json declares it", () => {
        const notInstalled = repository({ "Myapp.Web/package.json": DECLARING });
        const none = repository({ "package.json": JSON.stringify({ devDependencies: { vitest: "5.0.0" } }), ...installed("") });

        expect(findOwnInstall(notInstalled)).toEqual({ cli: null, declaredIn: path.join(notInstalled, "Myapp.Web") });
        expect(findOwnInstall(none)).toEqual({ cli: null, declaredIn: null });
    });
});

describe("suwgate started anywhere", () => {
    const start = (cwd: string, ...args: string[]) =>
        spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", env: { PATH: process.env["PATH"] } });

    it("hands the command, its arguments and the exit code to the repository's own version", () => {
        const root = repository({ "Myapp.Web/package.json": DECLARING, ...installed("Myapp.Web/") });
        mkdirSync(path.join(root, "docs"));

        const result = start(path.join(root, "docs"), "check", "--quick");

        expect(result.stdout.trim()).toBe("own check --quick");
        expect(result.status).toBe(7);
    });

    it("refuses to judge a repository whose own version is declared and not installed, and says where to install it", () => {
        const root = repository({ "Myapp.Web/package.json": DECLARING });

        const result = start(root, "check", "--quick");

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("pins its own suwgate in Myapp.Web/package.json");
        expect(result.stderr).toContain("run pnpm install there");
    });

    it("still guards a tool call where its own version is not installed yet, so the install itself can run", () => {
        const root = repository({ "Myapp.Web/package.json": DECLARING, "suwgate.yml": "profiles: [web]\n" });
        const hook = (name: string, input: object) =>
            spawnSync(process.execPath, [CLI, "hook", name], {
                cwd: root,
                encoding: "utf8",
                env: { PATH: process.env["PATH"], CLAUDE_PROJECT_DIR: root },
                input: JSON.stringify(input),
            }).status;

        expect(hook("guard-pr", { cwd: root, tool_name: "Bash", tool_input: { command: "cd Myapp.Web && pnpm install" } })).toBe(0);
        expect(hook("guard-pr", { cwd: root, tool_name: "Bash", tool_input: { command: "gh pr create --fill" } })).toBe(2);
        expect(hook("guard-edit", { tool_name: "Edit", tool_input: { file_path: path.join(root, "Myapp.Web/pnpm-lock.yaml") } })).toBe(2);
        expect(start(root, "hook", "stop").status).toBe(2);
    });

    it("runs itself outside a repository and in a repository that declares no suwgate", () => {
        const outside = mkdtempSync(path.join(tmpdir(), "suwgate-outside-"));
        folders.push(outside);
        const undeclared = repository({ "README.md": "x" });

        expect(start(outside, "--version").stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
        expect(start(undeclared, "--version").stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    });
});
