import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { changeOf } from "./changeKind.ts";
import { isProductCode, type CodeLayout } from "./contract.ts";
import { run } from "./dashboardTesting.ts";

const folders: string[] = [];

const LAYOUT: CodeLayout = { profiles: ["web", "dotnet"], directories: { web: "App.Web" } };

const SPEC = "docs/visual/spec/thing.html";

const id = (name: string, number: number): string => ["AC", name, String(number)].join("-");
const [THING_1, THING_2] = [id("thing", 1), id("thing", 2)];

function git(root: string, ...args: string[]): string {
    return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" }).trim();
}

function commit(root: string, files: Record<string, string>): string {
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
    }
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", "change");
    return git(root, "rev-parse", "HEAD");
}

function spec(...criteria: string[]): string {
    return `<section data-role="acceptance">\n<ul class="checks">\n${criteria.map((criterion) => `  <li>${criterion}</li>`).join("\n")}\n</ul>\n</section>\n`;
}

function repository(): { root: string; base: string } {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-kind-"));
    folders.push(root);
    git(root, "init", "-q", "-b", "master");
    const base = commit(root, {
        [SPEC]: spec(`<code>${THING_1}</code> <b>One.</b> It works.`),
        "App.Web/src/one.ts": "export const one = 1;\n",
    });
    git(root, "checkout", "-q", "-b", "feature/x");
    return { root, base };
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the kind of a change", () => {
    it("AC-dashboard-51: is a feature when a living spec gains a criterion id, whatever else changed", () => {
        const { root } = repository();
        commit(root, {
            [SPEC]: spec(`<code>${THING_1}</code> <b>One.</b> It works.`, `<code>${THING_2}</code> Two.`),
            "App.Web/src/one.ts": "export const one = 1;\nexport const two = 2;\n",
        });

        expect(changeOf(root, LAYOUT, [])).toEqual({ kind: "feature", productLines: 1 });
    });

    it("AC-dashboard-51: is no feature when an id appears in a list outside the acceptance criteria", () => {
        const { root } = repository();
        commit(root, {
            [SPEC]: `${spec(`<code>${THING_1}</code> <b>One.</b> It works.`)}<ul>\n  <li><code>${THING_2}</code> dropped: a speed promise.</li>\n</ul>\n`,
        });

        expect(changeOf(root, LAYOUT, [])).toEqual({ kind: "no code", productLines: 0 });
    });

    it("AC-dashboard-51: is a behaviour change when a criterion's text changed, not when only its markup or spacing did", () => {
        const { root } = repository();
        commit(root, { [SPEC]: spec(`<code>${THING_1}</code>\n    One. It   works.`) });

        expect(changeOf(root, LAYOUT, [])).toEqual({ kind: "no code", productLines: 0 });

        commit(root, { [SPEC]: spec(`<code>${THING_1}</code> <b>One.</b> It works twice.`) });

        expect(changeOf(root, LAYOUT, [])).toEqual({ kind: "behaviour change", productLines: 0 });
    });

    it("AC-dashboard-51: is a behaviour change when a criterion was removed", () => {
        const { root } = repository();
        commit(root, { [SPEC]: spec("Nothing is promised any more.") });

        expect(changeOf(root, LAYOUT, [])).toEqual({ kind: "behaviour change", productLines: 0 });
    });

    it("AC-dashboard-51: is a bug fix when a test step was red at the merge base with the branch's test put in", () => {
        const { root, base } = repository();
        commit(root, { "App.Web/src/one.ts": "export const one = 2;\n", "App.Web/src/one.test.ts": "test" });
        const later = new Date(Date.now() + 60_000).toISOString();
        const before = run({ at: later, mode: "step", verdict: "red", branch: "HEAD", commit: base, clean: false });

        expect(changeOf(root, LAYOUT, [before])).toEqual({ kind: "bug fix", productLines: 2 });
        expect(changeOf(root, LAYOUT, [{ ...before, verdict: "green" }])?.kind).toBe("refactor");
        expect(changeOf(root, LAYOUT, [{ ...before, branch: "feature/x" }])?.kind).toBe("refactor");
        expect(changeOf(root, LAYOUT, [{ ...before, at: "2020-01-01T00:00:00.000Z" }])?.kind).toBe("refactor");
    });

    it("AC-dashboard-51: is no code when only tests, docs and config changed, and a refactor otherwise", () => {
        const { root } = repository();
        commit(root, {
            "App.Web/src/one.test.ts": "test",
            "App.Web/e2e/flow.ts": "flow",
            "App.Web/vite.config.ts": "config",
            "README.md": "docs",
        });

        expect(changeOf(root, LAYOUT, [])).toEqual({ kind: "no code", productLines: 0 });

        commit(root, { "App.Web/src/one.ts": "export const one = 3;\nexport const four = 4;\n" });

        expect(changeOf(root, LAYOUT, [])).toEqual({ kind: "refactor", productLines: 3 });
    });

    it("has no kind without a main branch to compare with", () => {
        const { root } = repository();
        git(root, "branch", "-q", "-m", "master", "trunk");

        expect(changeOf(root, LAYOUT, [])).toBeNull();
    });
});

describe("product code", () => {
    it("is the code of a profile inside its folder, never a test, a story, a config or a test project", () => {
        expect(
            [
                "App.Web/src/a.ts",
                "App.Web/src/a.tsx",
                "src/a.ts",
                "App.Web/src/a.test.ts",
                "App.Web/src/a.stories.tsx",
                "App.Web/e2e/a.ts",
                "App.Web/eslint.config.js",
                "Server/Api.cs",
                "Server.Tests/ApiTests.cs",
                "tests/Api.cs",
                "db/001.sql",
                "docs/a.md",
            ].filter((file) => isProductCode(file, LAYOUT)),
        ).toEqual(["App.Web/src/a.ts", "App.Web/src/a.tsx", "Server/Api.cs"]);
    });
});
