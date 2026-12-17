import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { guardEdit, type EditHookSettings } from "./guardEdit.ts";

const PROJECT = "/work/app";
const EVERY_PROFILE = ["web", "library", "dotnet", "database"];

function project(root: string, profiles: string[] = EVERY_PROFILE, settings: EditHookSettings = {}, notice: string | null = null) {
    return { root, profiles, settings, notice: () => notice };
}

function edit(file: string, options: { profiles?: string[]; settings?: EditHookSettings; root?: string; notice?: string } = {}) {
    const root = options.root ?? PROJECT;
    return guardEdit(
        JSON.stringify({ tool_name: "Edit", tool_input: { file_path: file.startsWith("/") ? file : `${root}/${file}` } }),
        project(root, options.profiles, options.settings, options.notice ?? null),
    );
}

const temporary: string[] = [];

afterEach(() => {
    for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repositoryWith(files: string[]): string {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-hook-"));
    temporary.push(root);
    for (const file of files) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), "");
    }
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
    return root;
}

describe("the edit hook", () => {
    it("passes the notice about the branch on to the agent without refusing the edit", () => {
        const verdict = edit("suwgate.yml", { notice: "this branch also changes product code" });

        expect(verdict).toEqual({ exitCode: 0, message: "", context: "this branch also changes product code" });
    });

    it.each([
        ["pnpm-lock.yaml", "pnpm install"],
        ["Myapp.Web/pnpm-lock.yaml", "pnpm install"],
        ["dotnet/Suwgate.Tests/packages.lock.json", "dotnet restore"],
        ["Myapp.Web/src/api/openapi.d.ts", "API types"],
        ["contract/openapi.json", "API contract"],
    ])("refuses the generated %s with the command that regenerates it", (file, command) => {
        const verdict = edit(file);

        expect(verdict.exitCode).toBe(2);
        expect(verdict.message).toContain(command);
    });

    it("takes the repository's own generated files from its settings", () => {
        const settings = {
            generated: [
                { path: "src/theme/palette.css", command: "just palette" },
                { path: "visual/snapshots/**", command: "gate/scripts/visual.sh --update" },
            ],
        };

        expect(edit("src/theme/palette.css", { settings }).message).toContain("just palette");
        expect(edit("visual/snapshots/1920x1080/button--variants.png", { settings }).message).toContain("visual.sh --update");
        expect(edit("src/theme/theme.css", { settings }).exitCode).toBe(0);
    });

    it("refuses a recorded characterization test git tracks, and lets a new one be written", () => {
        const root = repositoryWith(["Myapp.Server.Tests/Characterization/NotesRecorded.cs"]);

        const verdict = edit("Myapp.Server.Tests/Characterization/NotesRecorded.cs", { root, profiles: ["dotnet"] });
        expect(verdict.exitCode).toBe(2);
        expect(verdict.message).toContain("not the recording");
        expect(edit("Myapp.Server.Tests/Characterization/New.cs", { root, profiles: ["dotnet"] }).exitCode).toBe(0);
        expect(
            edit("Myapp.Server.Tests/Golden/Report.txt", { root, profiles: ["dotnet"], settings: { recordings: ["**/Golden/**"] } })
                .exitCode,
        ).toBe(0);
    });

    it("refuses an existing migration, and lets the next one be added", () => {
        const root = repositoryWith(["Myapp.Server/Database/Migrations/up/0001_notes.sql", "db/0001_first.sql"]);

        const verdict = edit("Myapp.Server/Database/Migrations/up/0001_notes.sql", { root, profiles: ["database"] });
        expect(verdict.exitCode).toBe(2);
        expect(verdict.message).toContain("next free number");
        expect(edit("Myapp.Server/Database/Migrations/up/0002_tags.sql", { root, profiles: ["database"] }).exitCode).toBe(0);
        expect(edit("db/0001_first.sql", { root, profiles: ["database"], settings: { migrations: ["db/*.sql"] } }).exitCode).toBe(2);
    });

    it.each([
        "suwgate.yml",
        ".github/workflows/ci.yml",
        "Directory.Build.props",
        "src/gate/config.ts",
        "README.md",
        "AGENTS.md",
        "docs/suwgate.yml.md",
        "package.json",
        "Myapp.Server/Notes/NoteStore.cs",
    ])("leaves %s editable", (file) => {
        expect(edit(file).exitCode).toBe(0);
    });

    it.each([
        "/elsewhere/other-repo/pnpm-lock.yaml",
        "/elsewhere/other-repo/Web/pnpm-lock.yaml",
        "/work/app-two/pnpm-lock.yaml",
        "/work/app/../app-two/pnpm-lock.yaml",
    ])("guards only its own project: %s belongs to another one and stays editable", (file) => {
        expect(edit(file).exitCode).toBe(0);
    });

    it("reads Windows paths and ignores input it cannot read", () => {
        const windows = JSON.stringify({ tool_input: { file_path: "C:\\work\\app\\pnpm-lock.yaml" } });

        expect(guardEdit(windows, project("C:\\work\\app", [])).exitCode).toBe(2);
        expect(guardEdit(windows, project("C:\\work\\other", [])).exitCode).toBe(0);
        expect(guardEdit("not json", project(PROJECT, [], {}, "never read")).exitCode).toBe(0);
    });
});
