import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { playwrightTimes, readTimes, vitestTimes, xunitTimes } from "./reports.ts";

const folders: string[] = [];

function folder(): string {
    const made = mkdtempSync(path.join(tmpdir(), "suwgate-reports-"));
    folders.push(made);
    return made;
}

afterEach(() => {
    for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true });
});

const XUNIT = `<assemblies><assembly name="A"><collection>
<test name="Notes.Add &amp; remove" type="Notes" method="Add" time="0.042" result="Pass" />
<test name="Notes.Wait" type="Notes" method="Wait" result="Fail" time="62.5"><failure /></test>
<test name="Notes.Skipped" time="0" result="Skip" />
<test name="Notes.No time" result="Pass" />
</collection></assembly></assemblies>`;

const PLAYWRIGHT = {
    suites: [
        {
            title: "a.e2e.ts",
            file: "a.e2e.ts",
            specs: [{ title: "skipped", tests: [{ status: "skipped", results: [{ duration: 0 }] }] }],
            suites: [
                {
                    title: "notes",
                    specs: [
                        { title: "saves", tests: [{ status: "flaky", results: [{ duration: 1500 }, { duration: 500 }] }] },
                        { title: "lists", tests: [{ status: "expected", results: [{ duration: 250 }] }] },
                    ],
                },
            ],
        },
    ],
};

describe("the durations in the reports of the test tools", () => {
    it("reads xunit seconds and unescaped names of the tests that ran, with a time", () => {
        expect(xunitTimes(XUNIT)).toEqual([
            { seconds: 0.042, name: "Notes.Add & remove" },
            { seconds: 62.5, name: "Notes.Wait" },
        ]);
    });

    it("reads playwright milliseconds as seconds, a retried test summed, a skipped one left out", () => {
        expect(playwrightTimes(PLAYWRIGHT)).toEqual([
            { seconds: 2, name: "notes saves" },
            { seconds: 0.25, name: "notes lists" },
        ]);
    });

    it("reads vitest milliseconds as seconds for the tests that passed or failed", () => {
        expect(
            vitestTimes({
                testResults: [
                    {
                        assertionResults: [
                            { fullName: "a works", status: "passed", duration: 12.5 },
                            { fullName: "b fails", status: "failed", duration: null },
                            { fullName: "c later", status: "skipped", duration: 0 },
                        ],
                    },
                ],
            }),
        ).toEqual([
            { seconds: 0.0125, name: "a works" },
            { seconds: 0, name: "b fails" },
        ]);
    });

    it("reads a folder of xunit reports and a json file, and answers null when there is none", () => {
        const root = folder();
        mkdirSync(path.join(root, "results"));
        writeFileSync(path.join(root, "results", "a.xunit.xml"), XUNIT);
        writeFileSync(path.join(root, "playwright.json"), JSON.stringify(PLAYWRIGHT));

        expect(readTimes("xunit", path.join(root, "results"))).toHaveLength(2);
        expect(readTimes("playwright", path.join(root, "playwright.json"))).toHaveLength(2);
        expect(readTimes("xunit", path.join(root, "none"))).toBeNull();
        expect(readTimes("vitest", path.join(root, "none.json"))).toBeNull();
    });
});
