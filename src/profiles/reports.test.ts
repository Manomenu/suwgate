import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { clearReports, failedTests, passedTests, playwrightTimes, rerunArguments, readTimes, vitestTimes, xunitTimes } from "./reports.ts";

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
<test name="Notes.Wait" type="Notes" method="Wait" result="Fail" time="62.5"><failure><message><![CDATA[Assert.True() Failure
Expected: True]]></message></failure></test>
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

describe("the names of the tests that failed", () => {
    it("reads them with their error message from the report of each tool in the folder of a step, and nothing when the step wrote none", () => {
        const run = folder();
        mkdirSync(path.join(run, "dotnet-test", "results"), { recursive: true });
        writeFileSync(path.join(run, "dotnet-test", "results", "a.xunit.xml"), XUNIT);
        mkdirSync(path.join(run, "e2e"));
        writeFileSync(
            path.join(run, "e2e", "playwright.json"),
            JSON.stringify({
                suites: [
                    {
                        title: "a.e2e.ts",
                        file: "a.e2e.ts",
                        specs: [
                            {
                                title: "notes: saves a note",
                                tests: [{ status: "unexpected", results: [{ error: { message: "Timed out 5000ms" } }] }],
                            },
                            { title: "lists notes", tests: [{ status: "expected" }] },
                            { title: "retried and passed", tests: [{ status: "flaky" }] },
                        ],
                    },
                ],
            }),
        );
        mkdirSync(path.join(run, "unit-tests"));
        writeFileSync(
            path.join(run, "unit-tests", "vitest.json"),
            JSON.stringify({
                testResults: [
                    {
                        assertionResults: [
                            { fullName: "notes > trims", status: "failed", failureMessages: ["AssertionError: expected 1 to be 2"] },
                            { fullName: "ok", status: "passed" },
                        ],
                    },
                ],
            }),
        );
        mkdirSync(path.join(run, "broken"));
        writeFileSync(path.join(run, "broken", "vitest.json"), "{ not json");

        expect(failedTests(run, "dotnet-test")).toEqual([{ name: "Notes.Wait", message: "Assert.True() Failure\nExpected: True" }]);
        expect(failedTests(run, "e2e")).toEqual([{ name: "notes: saves a note", message: "Timed out 5000ms" }]);
        expect(failedTests(run, "unit-tests")).toEqual([{ name: "notes > trims", message: "AssertionError: expected 1 to be 2" }]);
        expect(failedTests(run, "broken")).toEqual([]);
        expect(failedTests(run, "lint")).toEqual([]);
    });

    it("keeps at most 20 names, each at most 200 characters", () => {
        const run = folder();
        mkdirSync(path.join(run, "unit-tests"));
        const many = Array.from({ length: 25 }, (_, index) => ({ fullName: `${String(index)} ${"x".repeat(300)}`, status: "failed" }));
        writeFileSync(path.join(run, "unit-tests", "vitest.json"), JSON.stringify({ testResults: [{ assertionResults: many }] }));

        const names = failedTests(run, "unit-tests").map((test) => test.name);

        expect(names).toHaveLength(20);
        expect(names.every((name) => name.length === 200)).toBe(true);
    });

    it("names the failed tests as the arguments of the tool that reruns them, and reads which passed afterwards", () => {
        const run = folder();
        mkdirSync(path.join(run, "unit-tests"));
        writeFileSync(
            path.join(run, "unit-tests", "vitest.json"),
            JSON.stringify({
                testResults: [
                    {
                        assertionResults: [
                            { fullName: "notes > trims (a|b)", status: "failed" },
                            { fullName: "ok", status: "passed" },
                        ],
                    },
                ],
            }),
        );
        mkdirSync(path.join(run, "dotnet-test", "results"), { recursive: true });
        writeFileSync(
            path.join(run, "dotnet-test", "results", "r.xml"),
            '<assemblies><test name="Notes.Wait(x: 1)" result="Fail" /><test name="Notes.Ok" result="Pass" /></assemblies>',
        );

        expect(rerunArguments(run, "unit-tests")).toEqual(["-t", "(notes > trims \\(a\\|b\\))"]);
        expect(rerunArguments(run, "dotnet-test")).toEqual(["--filter-method", "Notes.Wait"]);
        expect(rerunArguments(run, "lint")).toEqual([]);
        expect(passedTests(run, "unit-tests")).toEqual(["ok"]);
        expect(passedTests(run, "dotnet-test")).toEqual(["Notes.Ok"]);

        clearReports(run, "unit-tests");
        expect(passedTests(run, "unit-tests")).toEqual([]);
    });

    it("reruns the browser tests with a folder of their own for traces, because Playwright empties the one of the failed run", () => {
        const run = folder();
        mkdirSync(path.join(run, "e2e"));
        const spec = { title: "saves a note", tests: [{ status: "unexpected", results: [] }] };
        const report = { suites: [{ title: "a.e2e.ts", file: "a.e2e.ts", specs: [spec] }] };
        writeFileSync(path.join(run, "e2e", "playwright.json"), JSON.stringify(report));

        expect(rerunArguments(run, "e2e")).toEqual(["--grep", "(saves a note)", `--output=${path.join(run, "rerun-files")}`]);
    });
});
