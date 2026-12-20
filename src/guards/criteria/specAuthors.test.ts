import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { GuardContext } from "../../gate/contract.ts";
import { authorProblems, specAuthors } from "./specAuthors.ts";

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function spec(...notes: string[]): string {
    const leads = notes.map((note) => `<li><b>A rule.</b> Why.${note}</li>`).join("");
    return `<section data-role="goal"><h2>Cel i fakty</h2><p><b>Cel:</b> a.</p><ul class="leads">${leads}</ul></section>`;
}

const note = (text: string) => `<span class="note">${text}</span>`;

function git(root: string, ...args: string[]): void {
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd: root, stdio: "ignore" });
}

function write(root: string, files: Readonly<Record<string, string>>): void {
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
    }
}

function branchOf(onMaster: Readonly<Record<string, string>>, onBranch: Readonly<Record<string, string>>): string {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-spec-authors-"));
    roots.push(root);
    write(root, { "README.md": "x\n", ...onMaster });
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "start");
    git(root, "branch", "-M", "master");
    git(root, "switch", "-q", "-c", "feature/change");
    write(root, onBranch);
    return root;
}

function contextOf(root: string): GuardContext {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
        .split("\n")
        .filter((file) => file !== "");
    return {
        root,
        files,
        profiles: ["library"],
        directories: {},
        exceptions: [],
        settings: undefined,
        read: (file) => readFileSync(path.join(root, file), "utf8"),
    };
}

describe("the spec-authors guard", () => {
    it.each([
        "Fakt: pomiar, 2026-12-07",
        "Twoja decyzja z 10 grudnia",
        "Twoje decyzje, 2026-12-09",
        "Założenie: nikt tego nie zmierzył",
        'Fact: <a href="https://example.com">docs</a>',
        "Your decision: the reason",
        "Assumption: a vendor's limit",
    ])("lets through a fact whose note opens with its author: %s", (text) => {
        expect(authorProblems(spec(note(text)), true)).toEqual([]);
    });

    it("finds a fact without a note and a note without its author, and names the fact and the fix", () => {
        const problems = authorProblems(spec("", note("stała produktu"), note("Faktycznie tak jest")), false);

        expect(problems).toHaveLength(3);
        expect(problems[0]).toContain('"A rule."');
        expect(problems[0]).toContain("no grey note");
        expect(problems[1]).toContain("does not open with its author");
        expect(problems[2]).toContain("does not open with its author");
        expect(problems[1]).toContain("Propozycja agenta:");
    });

    it("lets an agent's proposal through in a draft and refuses it in a built spec", () => {
        for (const text of ["Propozycja agenta: limit 3", "Agent's proposal: limit 3"]) {
            expect(authorProblems(spec(note(text)), false)).toEqual([]);
            expect(authorProblems(spec(note(text)), true)).toEqual([expect.stringContaining("still an agent's proposal in a built spec")]);
        }
    });

    it("reads only the leads of the goal section", () => {
        const html = `${spec(note("Fakt: x, 2026-12-07"))}<section data-role="approach"><ul class="leads"><li><b>B.</b>${note("Czeka na test")}</li></ul></section>`;

        expect(authorProblems(html, true)).toEqual([]);
        expect(authorProblems('<section data-role="approach"></section>', true)).toEqual([]);
    });

    it("checks the specs changed on the branch, built and drafts, and leaves the unchanged ones alone", async () => {
        const root = branchOf(
            { "docs/visual/spec/old.html": spec(note("bez autora")) },
            {
                "docs/visual/spec/new.html": spec(note("Propozycja agenta: limit 3")),
                "docs/draft/spec/draft.html": spec(note("Propozycja agenta: limit 3"), note("bez autora")),
                "docs/notes/page.html": spec(note("bez autora")),
            },
        );

        const found = await specAuthors.check(contextOf(root));

        expect(found.map((finding) => finding.target)).toEqual(["docs/draft/spec/draft.html", "docs/visual/spec/new.html"]);
        expect(found[1]?.message).toContain("agent's proposal");
    });

    it("reads the built specs from the folder criteria.json names", async () => {
        const root = branchOf(
            { "criteria.json": '{ "specs": "specs" }' },
            { "specs/a.html": spec(note("Propozycja agenta: x")), "docs/visual/spec/b.html": spec(note("Propozycja agenta: x")) },
        );

        expect((await specAuthors.check(contextOf(root))).map((finding) => finding.target)).toEqual(["specs/a.html"]);
    });
});
