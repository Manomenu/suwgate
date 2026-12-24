import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { check, step } from "../gate/check.ts";
import type { Catalog } from "../gate/config.ts";
import { repository, temporaryFolder } from "../testRepository.ts";
import { holdoutStep } from "./holdout.ts";
import { junitCases } from "./reports.ts";

const repositoryWith = (holdout: string): string =>
    repository({
        "suwgate.yml": `profiles: [library]
${holdout}`,
    });

afterEach(() => {
    vi.unstubAllEnvs();
});

const catalog: Catalog = {
    guards: [],
    dotnetGuards: [],
    stepsFor: () => [{ id: "build", title: "build", run: "true", quick: true }],
    holdoutStep,
};

const SECRET = "SECRET-SCENARIO-STEPS";

function suite(cases: string): string {
    return `<?xml version="1.0"?><testsuites><testsuite name="s">${cases}</testsuite></testsuites>`;
}

const PASSING = suite('<testcase name="a visitor signs up" classname="signup"/><testcase name="a visitor logs out"/>');

const FAILING = suite(
    `<testcase name="a visitor signs up"/><testcase name="an admin &amp; a guest share a note"><failure message="${SECRET}">${SECRET}</failure></testcase><testcase name="a visitor pays"><error>${SECRET}</error></testcase>`,
);

function scenarios(report: string | null, exitCode = 0): string {
    const directory = temporaryFolder();
    mkdirSync(path.join(directory, "scenarios"));
    writeFileSync(path.join(directory, "report.xml"), report ?? "");
    const write = report === null ? "" : `cp "$SUWGATE_HOLDOUT/report.xml" "$SUWGATE_HOLDOUT_REPORT"; `;
    writeFileSync(path.join(directory, "run.sh"), `echo ${SECRET}; echo ${SECRET} >&2; ${write}exit ${exitCode}\n`);
    return directory;
}

function gate(root: string, holdout: string | null, env: NodeJS.ProcessEnv = {}, quick = false) {
    if (holdout !== null) vi.stubEnv("SUWGATE_HOLDOUT", holdout);
    else vi.stubEnv("SUWGATE_HOLDOUT", "");
    return check({
        cwd: root,
        quick,
        verbose: false,
        env: { PATH: process.env["PATH"], ...(holdout === null ? {} : { SUWGATE_HOLDOUT: holdout }), ...env },
        catalog,
    });
}

const RUN = 'run: bash "$SUWGATE_HOLDOUT/run.sh"';

const CONFIG = `holdout:\n  ${RUN}\n`;

describe("the holdout step", () => {
    it("is absent without the holdout key and present with it, after the steps the key names", async () => {
        const without = await step({ cwd: repositoryWith(""), id: undefined, only: false, args: [], verbose: false, env: {}, catalog });
        const withKey = await step({
            cwd: repositoryWith(`holdout:\n  run: "true"\n  after: [build]\n`),
            id: undefined,
            only: false,
            args: [],
            verbose: false,
            env: {},
            catalog,
        });

        expect(without.text).not.toContain("holdout");
        expect(withKey.text).toContain("holdout");
    });

    it("is not in the quick gate", async () => {
        const result = await gate(repositoryWith(CONFIG), null, {}, true);

        expect(result.text).not.toContain("holdout");
    });

    it("is skipped without the directory: not verified here, a failure in CI, with the fix", async () => {
        const root = repositoryWith(CONFIG);

        const local = await gate(root, null);
        const ci = await gate(root, path.join(temporaryFolder(), "missing"), { CI: "true" });

        expect(local.exitCode).toBe(0);
        expect(local.text).toContain("NOT VERIFIED: holdout");
        expect(local.text).toContain("CI provides the holdout scenarios");
        expect(ci.exitCode).toBe(1);
        expect(ci.text).toContain("holdout-repository");
    });

    it("is green when the report shows scenarios that passed, and prints nothing of the command", async () => {
        const result = await gate(repositoryWith(CONFIG), scenarios(PASSING));

        expect(result.exitCode).toBe(0);
        expect(result.text).not.toContain(SECRET);
    });

    it("is red with the count and the names of the failed scenarios, never the output of the command", async () => {
        const result = await gate(repositoryWith(CONFIG), scenarios(FAILING, 1));

        expect(result.exitCode).toBe(1);
        expect(result.text).toContain("2 of 3 holdout scenarios failed:");
        expect(result.text).toContain("  - an admin & a guest share a note");
        expect(result.text).toContain("  - a visitor pays");
        expect(result.text).toContain("fix the behaviour; the scenarios are not in this repository and are never changed to pass");
        expect(result.text).not.toContain(SECRET);
        expect(result.text).not.toContain("a visitor signs up");
    });

    it("fails when no scenario ran", async () => {
        const none = await gate(repositoryWith(CONFIG), scenarios(suite("")));
        const skipped = await gate(repositoryWith(CONFIG), scenarios(suite('<testcase name="x"><skipped/></testcase>')));

        expect(none.exitCode).toBe(1);
        expect(none.text).toContain("ran 0 scenarios");
        expect(skipped.exitCode).toBe(1);
        expect(skipped.text).toContain("ran 0 scenarios");
        expect(none.text).not.toContain(SECRET);
    });

    it("fails with the fix when the command wrote no report or an unreadable one", async () => {
        const missing = await gate(repositoryWith(CONFIG), scenarios(null));
        const garbage = await gate(repositoryWith(CONFIG), scenarios("not xml"));

        for (const result of [missing, garbage]) {
            expect(result.exitCode).toBe(1);
            expect(result.text).toContain("the command must write a JUnit XML report to the path in $SUWGATE_HOLDOUT_REPORT");
            expect(result.text).not.toContain(SECRET);
        }
    });

    it("fails when the command exits with an error although no scenario failed in the report", async () => {
        const result = await gate(repositoryWith(CONFIG), scenarios(PASSING, 3));

        expect(result.exitCode).toBe(1);
        expect(result.text).toContain("exited with status 3");
        expect(result.text).not.toContain(SECRET);
    });

    it("is part of the plan only through the key: an added step cannot take its id", async () => {
        const result = await gate(repositoryWith(`${CONFIG}steps:\n  add:\n    - { name: holdout, run: "true" }\n`), null);

        expect(result.exitCode).toBe(2);
        expect(result.text).toContain("pick another name, or delete the holdout key");
    });
});

describe("the JUnit reader", () => {
    it("reads names, failures, errors and skips, and answers null for what is not a report", () => {
        expect(junitCases(FAILING)?.map((scenario) => [scenario.name, scenario.failed])).toEqual([
            ["a visitor signs up", false],
            ["an admin & a guest share a note", true],
            ["a visitor pays", true],
        ]);
        expect(junitCases(suite('<testcase name="x"><skipped/></testcase>'))).toEqual([{ name: "x", skipped: true, failed: false }]);
        expect(junitCases("not xml")).toBeNull();
    });
});
