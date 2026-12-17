import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const CLI = path.resolve(import.meta.dirname, "../cli.ts");
let parent = "";
let project = "";
let other = "";

function git(root: string, ...args: string[]): void {
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd: root, stdio: "ignore" });
}

function checkout(name: string, profiles: string): string {
    const root = path.join(parent, name);
    mkdirSync(path.join(root, "web"), { recursive: true });
    writeFileSync(path.join(root, "suwgate.yml"), `profiles: [${profiles}]\n`);
    git(root, "init", "-q", "-b", "master");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "start");
    return root;
}

function hook(file: string, options: { cwd: string; projectDir?: string }): { status: number | null; stdout: string } {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env["CLAUDE_PROJECT_DIR"];
    if (options.projectDir !== undefined) env["CLAUDE_PROJECT_DIR"] = options.projectDir;
    const result = spawnSync(process.execPath, [CLI, "hook", "guard-edit"], {
        cwd: options.cwd,
        env,
        encoding: "utf8",
        input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: file } }),
    });
    return { status: result.status, stdout: result.stdout };
}

function told(stdout: string): string {
    if (stdout.trim() === "") return "";
    const parsed = JSON.parse(stdout) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
    expect(parsed.hookSpecificOutput.hookEventName).toBe("PreToolUse");
    return parsed.hookSpecificOutput.additionalContext;
}

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-hook-command-"));
    project = checkout("app", "web");
    other = checkout("app-two", "web, dotnet");
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

describe("suwgate hook guard-edit", () => {
    it("guards the files of the project Claude Code names, with that project's profiles", () => {
        expect(hook(path.join(project, "web/src/api/openapi.d.ts"), { cwd: project, projectDir: project }).status).toBe(2);
        expect(hook(path.join(project, "pnpm-lock.yaml"), { cwd: project, projectDir: project }).status).toBe(2);
        expect(hook(path.join(project, "packages.lock.json"), { cwd: project, projectDir: project }).status).toBe(0);
    });

    it("leaves another project's generated files editable", () => {
        for (const file of ["pnpm-lock.yaml", "web/src/api/openapi.d.ts", "packages.lock.json"]) {
            expect(hook(path.join(other, file), { cwd: project, projectDir: project }).status).toBe(0);
        }
    });

    it("takes the checkout it runs in when Claude Code names no project", () => {
        expect(hook(path.join(project, "pnpm-lock.yaml"), { cwd: path.join(project, "web") }).status).toBe(2);
        expect(hook(path.join(other, "pnpm-lock.yaml"), { cwd: project }).status).toBe(0);
    });

    it.each(["suwgate.yml", ".github/workflows/ci.yml", ".claude/settings.json", "web/eslint.config.js", "web/tsconfig.json"])(
        "AC-gate-changes-1: lets an agent edit the gate file %s without a special session, and says nothing on a branch without product code",
        (file) => {
            const result = hook(path.join(project, file), { cwd: project, projectDir: project });

            expect(result.status).toBe(0);
            expect(result.stdout).toBe("");
        },
    );

    it("AC-gate-changes-2: tells the agent, without refusing, when an edit puts the gate and product code on one branch", () => {
        const root = checkout("mixed", "web");
        git(root, "switch", "-q", "-c", "feature/notes");
        mkdirSync(path.join(root, "web/src"), { recursive: true });
        writeFileSync(path.join(root, "web/src/notes.ts"), "export const notes = 1;\n");

        const gateEdit = hook(path.join(root, "suwgate.yml"), { cwd: root, projectDir: root });
        expect(gateEdit.status).toBe(0);
        expect(told(gateEdit.stdout)).toContain("web/src/notes.ts");
        expect(told(gateEdit.stdout)).toContain("move the gate change to a branch and pull request of its own");

        rmSync(path.join(root, "web/src/notes.ts"));
        writeFileSync(path.join(root, "suwgate.yml"), "profiles: [web]\nguards:\n  skip: []\n");
        const productEdit = hook(path.join(root, "web/src/notes.ts"), { cwd: root, projectDir: root });
        expect(productEdit.status).toBe(0);
        expect(told(productEdit.stdout)).toContain("this branch changes the gate (suwgate.yml)");
        expect(told(hook(path.join(root, "README.md"), { cwd: root, projectDir: root }).stdout)).toBe("");
    });
});
