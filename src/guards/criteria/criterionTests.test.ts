import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { criteriaOf, type Finding } from "../../gate/contract.ts";
import { REWORDED_FILE } from "../../gate/contract.ts";
import { confirmReworded, criterionTests, testLines } from "./criterionTests.ts";

const id = (feature: string, number: number): string => ["AC", feature, String(number)].join("-");
const NOTES_1 = id("notes", 1);
const NOTES_2 = id("notes", 2);
const NOTES_9 = id("notes", 9);
const A_1 = id("a", 1);
const A_2 = id("a", 2);
const SPEC = "docs/visual/spec/2026-01-01-notes.html";
const TEST = "src/notes.test.ts";

let root = "";

function git(...args: string[]): string {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function write(file: string, text: string): void {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
}

function commit(message: string): void {
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", message);
}

function spec(first: string, second = "A note keeps its title."): string {
    return [
        "<main>",
        '<section data-role="acceptance">',
        "<h2>Co obiecujemy</h2>",
        "<ul>",
        `    <li><code>${NOTES_1}</code> <b>Limit.</b> ${first}</li>`,
        `    <li><code>${NOTES_2}</code> ${second}</li>`,
        "</ul>",
        "</section>",
        "</main>",
    ].join("\n");
}

function tests(limit: number, title = "keeps"): string {
    return [
        'describe("notes", () => {',
        `    it("${NOTES_1}: refuses a note above the limit", () => {`,
        `        expect(limit()).toBe(${limit});`,
        "    });",
        "",
        `    it("${NOTES_2}: ${title} the title", () => {`,
        '        expect(title()).toBe("a");',
        "    });",
        "});",
        "",
    ].join("\n");
}

async function findings(): Promise<readonly Finding[]> {
    const files = git("ls-files", "--cached", "--others", "--exclude-standard")
        .split("\n")
        .filter((file) => file !== "" && existsSync(path.join(root, file)));
    return await criterionTests.check({
        root,
        files,
        profiles: ["library"],
        directories: {},
        exceptions: [],
        settings: undefined,
        read: (file) => readFileSync(path.join(root, file), "utf8"),
    });
}

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "suwgate-criterion-tests-"));
    git("init", "-q", "-b", "master");
    write(SPEC, spec("A note has at most 50 characters."));
    write(TEST, tests(50));
    commit("notes");
    git("checkout", "-qb", "feature/limit");
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe("criterion-tests", () => {
    it("AC-test-bindings-1: a criterion whose text changed while no test naming its id changed is red, with the id, both texts and the two ways out", async () => {
        write(SPEC, spec("A note has at most 30 characters."));
        write(TEST, tests(50, "still keeps"));

        const [finding, ...more] = await findings();

        expect(more).toEqual([]);
        expect(finding?.target).toBe(NOTES_1);
        expect(finding?.message).toContain('"Limit. A note has at most 50 characters."');
        expect(finding?.message).toContain('"Limit. A note has at most 30 characters."');
        expect(finding?.message).toContain(`make the test of ${NOTES_1} check the new text`);
        expect(finding?.message).toContain(`run suwgate reworded ${NOTES_1} and commit ${REWORDED_FILE}`);
    });

    it("AC-test-bindings-1: a changed test that names the id lets the criterion's new text through, also when committed", async () => {
        write(SPEC, spec("A note has at most 30 characters."));
        write(TEST, tests(30));
        commit("limit 30");

        expect(await findings()).toEqual([]);
    });

    it("AC-test-bindings-1: a new test file that names the id lets the criterion's new text through before it is ever staged", async () => {
        write(SPEC, spec("A note has at most 30 characters."));
        write("src/limit.test.ts", tests(30));

        expect(await findings()).toEqual([]);
    });

    it("AC-test-bindings-1: a confirmation in the repository covers exactly the confirmed text, so a later change of it is red again", async () => {
        write(SPEC, spec("A note has at most fifty characters."));

        expect(confirmReworded(root, NOTES_1).exitCode).toBe(0);
        expect(await findings()).toEqual([]);
        expect(git("status", "--porcelain")).toContain(REWORDED_FILE);

        write(SPEC, spec("A note has at most 30 characters."));

        expect((await findings()).map((finding) => finding.target)).toEqual([NOTES_1]);
    });

    it("asks nothing for a new criterion, a removed one, or a text left as it was", async () => {
        write(SPEC, spec("A note has at most 50 characters.").replace(new RegExp(`\\s*<li><code>${NOTES_2}</code>.*</li>`), ""));
        commit("drop 2");

        expect(await findings()).toEqual([]);
    });

    it("refuses to confirm an id that no living spec has", () => {
        expect(confirmReworded(root, NOTES_9)).toEqual({
            exitCode: 2,
            message: `suwgate reworded: no living spec in docs/visual/spec has the criterion ${NOTES_9}: name one of its ids`,
        });
    });
});

describe("criteriaOf", () => {
    it("reads the plain text of each criterion of the acceptance section, without its id", () => {
        const html = `<section data-role="acceptance"><ul><li><code>${A_1}</code> <b>Fast &amp; safe.</b>\n  Says   so.</li><li>No id</li></ul></section><ul><li><code>${A_2}</code> outside</li></ul>`;

        expect([...criteriaOf(html)]).toEqual([[A_1, "Fast & safe. Says so."]]);
    });
});

describe("testLines", () => {
    it("takes a test's table above its name and its body below, up to the next test that names a criterion", () => {
        const text = [
            "",
            "it.each([",
            "    [1, 2],",
            `])("${A_1}: adds %d", () => {`,
            "    expect(1).toBe(1);",
            "});",
            `it("${A_2}: other", () => {});`,
        ].join("\n");

        expect([...testLines(text, A_1)]).toEqual([2, 3, 4, 5, 6]);
    });

    it("gives every criterion of a test with several the whole test", () => {
        const text = [`[Trait("criterion", "${A_1}")]`, `[Trait("criterion", "${A_2}")]`, "[Fact]", "public void Adds()", "{", "}"].join(
            "\n",
        );

        expect([...testLines(text, A_1)].sort()).toEqual([1, 2, 3, 4, 5, 6]);
        expect([...testLines(text, A_2)].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    });
});
