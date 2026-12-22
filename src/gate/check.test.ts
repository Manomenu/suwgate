import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { check, step } from "./check.ts";
import { readRuns } from "./history.ts";
import type { Catalog } from "./config.ts";
import type { Guard, Step } from "./contract.ts";

const folders: string[] = [];

function repository(files: Record<string, string>): string {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-check-"));
    folders.push(root);
    execFileSync("git", ["init", "-q", "-b", "master"], { cwd: root });
    for (const [file, text] of Object.entries(files)) writeFileSync(path.join(root, file), text);
    return root;
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const readme: Guard = {
    id: "has-readme",
    description: "",
    profiles: "every",
    check: (context) => (context.files.includes("README.md") ? [] : [{ target: "README.md", message: "missing: add it" }]),
};
const slowGuard: Guard = {
    id: "slow",
    description: "",
    profiles: ["dotnet"],
    quick: false,
    check: () => [{ target: "x", message: "slow finding" }],
};

const styleGuard: Guard = {
    id: "style",
    description: "",
    profiles: "every",
    set: "stack",
    check: () => [{ target: "x", message: "style finding" }],
};

const steps: readonly Step[] = [
    { id: "build", title: "build", run: "echo building", quick: true },
    { id: "test", title: "test", run: "echo testing", after: ["build"] },
    {
        id: "lint",
        title: "lint changed",
        run: "echo all",
        quick: (context) => (context.changed().length === 0 ? null : `echo ${context.changed().join(" ")}`),
    },
    { id: "absent", title: "needs a missing tool", run: "true", needs: ["suwgate-no-such-tool"] },
];
const catalog: Catalog = {
    guards: [readme, slowGuard],
    dotnetGuards: [],
    stepsFor: (profiles) => (profiles.includes("web") ? [...steps] : []),
};

const run = (root: string, quick = false, env: NodeJS.ProcessEnv = {}) =>
    check({ cwd: root, quick, verbose: false, env: { PATH: process.env["PATH"], ...env }, catalog });

describe("suwgate check", () => {
    it("passes, counting the exceptions and listing the steps suwgate.yml skips with their reasons", async () => {
        const root = repository({
            "suwgate.yml": [
                "profiles: [web]",
                "steps:",
                "  skip:",
                "    - { step: absent, reason: the repository has no such tool }",
                "  add:",
                "    - { name: extra, run: echo extra, after: [test] }",
                "exceptions:",
                "  - { guard: has-readme, target: README.md, reason: the README lives in the wiki }",
            ].join("\n"),
        });

        const result = await run(root);

        expect(result.exitCode).toBe(0);
        expect(result.text).toContain("  SKIP        needs a missing tool — skipped in suwgate.yml: the repository has no such tool");
        expect(result.text).toMatch(
            /PASS suwgate check: 5 passed, total \d+s \(1 exception in suwgate\.yml; skipped in suwgate\.yml: absent\)$/,
        );
    });

    it("fails on a finding, shows it with the fix, and marks a step whose tool is missing NOT VERIFIED", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n" });

        const result = await run(root);

        expect(result.exitCode).toBe(1);
        expect(result.text).toContain("has-readme: README.md: missing: add it");
        expect(result.text).toContain("  FAIL ");
        expect(result.text).toContain("needs a missing tool — suwgate-no-such-tool not installed");
        expect(result.text).toContain("NOT VERIFIED: absent");
    });

    it("fails a skipped step on CI", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });

        const result = await run(root, false, { CI: "1" });

        expect(result.exitCode).toBe(1);
        expect(result.text).toContain("(CI: a skipped step fails)");
    });

    it("in --quick runs only the quick steps and guards, the changed-file steps with what changed", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });

        const result = await check({ cwd: root, quick: true, verbose: true, env: { PATH: process.env["PATH"] }, catalog });

        expect(result.exitCode).toBe(0);
        expect(result.text.split("\n").map((line) => line.replace(/\s+\d+s/, "").trim())).toEqual([
            "PASS  repository guards (1)",
            "PASS  build",
            "PASS  lint changed",
            "PASS suwgate check --quick: 3 passed, total (0 exceptions in suwgate.yml)",
        ]);
    });

    it("passes a step with nothing to check without its tool, skips a step whose run says why, and tells runs the profiles", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\ndirectories:\n  web: app\n", "README.md": "x" });
        const seen: string[] = [];
        const contextSteps: readonly Step[] = [
            { id: "nothing", title: "nothing to check", run: () => null, needs: ["suwgate-no-such-tool"] },
            { id: "offline", title: "cannot fetch its tool", run: () => ({ skip: "no network" }) },
            {
                id: "where",
                title: "where",
                profile: "web",
                run: (context) => {
                    seen.push(`${context.profiles.join(",")} ${context.directories.web ?? ""} ${path.relative(root, context.cwd)}`);
                    return null;
                },
            },
        ];

        const result = await check({
            cwd: root,
            quick: false,
            verbose: true,
            env: { PATH: process.env["PATH"] },
            catalog: { guards: [], dotnetGuards: [], stepsFor: () => contextSteps },
        });

        expect(result.text).toMatch(/PASS +0s {2}nothing to check/);
        expect(result.text).toContain("SKIP        cannot fetch its tool — no network");
        expect(result.text).toContain("NOT VERIFIED: offline");
        expect(seen).toEqual(["web app app"]);
    });

    it("warns, without failing, when --quick goes over the budget suwgate.yml sets, and SUWGATE_QUICK_LIMIT on a machine overrides it", async () => {
        const root = repository({
            "README.md": "",
            "suwgate.yml": [
                "profiles: [web]",
                "quick:",
                "  limitSeconds: 1",
                "steps:",
                "  add:",
                "    - name: slow",
                "      run: sleep 2",
                "      quick: true",
            ].join("\n"),
        });

        const over = await run(root, true);
        expect(over.exitCode).toBe(0);
        expect(over.text).toContain("WARN the quick gate took");
        expect(over.text).toContain("over its budget of 1s");
        expect((await run(root, true, { SUWGATE_QUICK_LIMIT: "30" })).text).not.toContain("WARN");
    });

    it("exits 2 with every problem of an invalid suwgate.yml", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\nexceptions:\n  - guard: has-readme\n    target: README.md\n" });

        const result = await run(root);

        expect(result).toEqual({
            exitCode: 2,
            text: 'suwgate check: suwgate.yml is not valid:\n  suwgate.yml:3:5: exceptions[0] has no "reason": every exception says why (reason: <why>)',
        });
    });

    it("runs a guard of a set when guardSets is absent or names it, and not when the set is not taken", async () => {
        const setCatalog: Catalog = { guards: [readme, styleGuard], dotnetGuards: [], stepsFor: () => [] };
        const ran = async (guardSets: string) =>
            check({
                cwd: repository({ "suwgate.yml": `profiles: [web]\n${guardSets}`, "README.md": "x" }),
                quick: false,
                verbose: false,
                env: { PATH: process.env["PATH"] },
                catalog: setCatalog,
            });

        expect((await ran("")).text).toContain("style: x: style finding");
        expect((await ran("guardSets: [stack]\n")).text).toContain("style: x: style finding");
        const mechanism = await ran("guardSets: []\n");
        expect(mechanism.exitCode).toBe(0);
        expect(mechanism.text).not.toContain("style finding");
    });

    it("exits 2 outside a repository with suwgate.yml", async () => {
        const root = repository({});

        expect((await run(root)).text).toContain("no suwgate.yml in");
    });
});

const toolSteps: readonly Step[] = [
    { id: "install", title: "install", run: "echo installing" },
    { id: "build", title: "build", run: "echo building", after: ["install"] },
    { id: "full-test", title: "the whole suite", run: "echo every test" },
    {
        id: "e2e",
        title: "browser tests",
        run: 'echo "browser tests with: $*"; echo "SECRET=${MODELS__KEY:-cleared} E2E=${E2E_X:-unset} TOP=${TOP_X:-unset}"',
        after: ["build"],
        orderAfter: ["full-test"],
        args: "playwright test",
    },
    { id: "lint", title: "lint", run: "echo linting" },
];
const toolCatalog: Catalog = { guards: [readme], dotnetGuards: [], stepsFor: () => [...toolSteps] };

const runStep = (root: string, id: string | undefined, only = false, args: string[] = [], env: NodeJS.ProcessEnv = {}) =>
    step({ cwd: root, id, only, args, verbose: true, env: { PATH: process.env["PATH"], ...env }, catalog: toolCatalog });

describe("the gate as ship runs it", () => {
    const redSuite: Catalog = {
        guards: [readme],
        dotnetGuards: [],
        stepsFor: () => toolSteps.map((step) => (step.id === "full-test" ? { ...step, run: "echo suite is red; exit 1" } : step)),
    };
    const runGate = (root: string, catalog: Catalog, without?: readonly string[]) =>
        check({
            cwd: root,
            quick: false,
            verbose: true,
            env: { PATH: process.env["PATH"] },
            catalog,
            ...(without === undefined ? {} : { without }),
        });

    it("runs a step that only waits for a failed step, so one run shows every failure", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });

        const result = await runGate(root, redSuite);

        expect(result.exitCode).toBe(1);
        expect(result.text).toMatch(/PASS\s+\d+s\s+browser tests/);
        expect(result.text).toMatch(/FAIL\s+\d+s\s+the whole suite/);
    });

    it("records the names of the tests that failed in a red step, as the catalog reads them from the run folder", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });
        const asked: string[] = [];
        const naming: Catalog = {
            ...redSuite,
            failedTests: (_run, step) => {
                asked.push(step);
                return step === "full-test" ? [{ name: "notes > trims", message: "" }] : [];
            },
        };

        await check({ cwd: root, quick: false, verbose: false, env: { PATH: process.env["PATH"] }, catalog: naming, mode: "full" });

        const recorded = readRuns(root).at(-1);
        expect(asked).toEqual(["full-test"]);
        expect(recorded?.steps.find((step) => step.id === "full-test")).toMatchObject({ verdict: "fail", failed: ["notes > trims"] });
        expect(recorded?.steps.find((step) => step.id === "lint")).not.toHaveProperty("failed");
    });

    it("AC-dashboard-66: records the first line of each failed test's error, at most 200 characters, with connection strings, passwords and tokens hidden", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });
        const failing = [
            { name: "saves", message: "\n  Host=db;Port=5432;Username=app;Password=hunter2 refused\n    at Npgsql.Connect()" },
            { name: "calls", message: "401 for https://user:hunter2@api.example.com with Bearer abc.def and api_key=hunter2" },
            { name: "signs", message: "bad token ghp_1234567890abcdefghijklmnopqrstuvwxyz" },
            { name: "waits", message: `\u001b[31m${"x".repeat(300)}\u001b[39m` },
            { name: "breaks", message: "" },
        ];
        const naming: Catalog = { ...redSuite, failedTests: (_run, step) => (step === "full-test" ? failing : []) };

        await check({ cwd: root, quick: false, verbose: false, env: { PATH: process.env["PATH"] }, catalog: naming, mode: "full" });

        const step = readRuns(root)
            .at(-1)
            ?.steps.find((one) => one.id === "full-test");
        expect(step?.failed).toEqual(["saves", "calls", "signs", "waits", "breaks"]);
        expect(step?.errors).toEqual({
            saves: "*** refused",
            calls: "401 for https://***@api.example.com with Bearer *** and api_key=***",
            signs: "bad token ***",
            waits: "x".repeat(200),
        });
        expect(JSON.stringify(step)).not.toContain("hunter2");
    });

    const flaky = (rerunAsked: string[][]): Catalog => ({
        ...redSuite,
        stepsFor: () =>
            toolSteps.map((step) =>
                step.id === "full-test" ? { ...step, run: 'echo "ran with: $*"; [ $# -gt 0 ] && exit 0; exit 1' } : step,
            ),
        failedTests: (_run, step) =>
            step === "full-test"
                ? [
                      { name: "notes > trims", message: "" },
                      { name: "notes > splits", message: "" },
                  ]
                : [],
        rerunArguments: (_run, step) => (step === "full-test" ? ["-t", "(notes > trims|notes > splits)"] : []),
        clearReports: () => {
            rerunAsked.push(["cleared"]);
        },
        passedTests: () => ["notes > trims"],
    });

    it("AC-dashboard-44: in CI reruns the failed tests of a red step once, records which passed, and the run stays red", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });
        const events: string[][] = [];

        const result = await check({
            cwd: root,
            quick: false,
            verbose: false,
            env: { PATH: process.env["PATH"], CI: "true" },
            catalog: flaky(events),
            mode: "full",
        });

        expect(result.exitCode).toBe(1);
        expect(events).toEqual([["cleared"]]);
        expect(
            readRuns(root)
                .at(-1)
                ?.steps.find((step) => step.id === "full-test"),
        ).toMatchObject({
            verdict: "fail",
            failed: ["notes > trims", "notes > splits"],
            passedOnRerun: ["notes > trims"],
        });
    });

    it("AC-dashboard-71: records how many tests a step ran, read from its report before the rerun", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });
        const events: string[][] = [];
        const catalog = flaky(events);

        await check({
            cwd: root,
            quick: false,
            verbose: false,
            env: { PATH: process.env["PATH"], CI: "true" },
            catalog: { ...catalog, executedTests: (_run, step) => (step !== "full-test" ? null : events.length === 0 ? 150 : 2) },
            mode: "full",
        });

        const steps = readRuns(root).at(-1)?.steps ?? [];
        expect(steps.find((step) => step.id === "full-test")?.tests).toBe(150);
        expect(steps.filter((step) => step.id !== "full-test").every((step) => step.tests === undefined)).toBe(true);
    });

    it("AC-dashboard-44: does not rerun outside CI", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });
        const events: string[][] = [];

        await check({ cwd: root, quick: false, verbose: false, env: { PATH: process.env["PATH"] }, catalog: flaky(events), mode: "full" });

        expect(events).toEqual([]);
        expect(
            readRuns(root)
                .at(-1)
                ?.steps.find((step) => step.id === "full-test"),
        ).not.toHaveProperty("passedOnRerun");
    });

    it("AC-dashboard-46: a full gate records the reach of a change and the largest tangle of each part with dependencies between files", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web, dotnet, database]\ndirectories:\n  web: app\n", "README.md": "x" });
        mkdirSync(path.join(root, "app"));
        writeFileSync(path.join(root, "app", "a.ts"), 'import { b } from "./b.ts";\nexport const a = 1;');
        writeFileSync(path.join(root, "app", "b.ts"), 'import { a } from "./a.ts";\nexport const b = a;');
        writeFileSync(path.join(root, "app", "c.ts"), 'import { a } from "./a.ts";');
        writeFileSync(path.join(root, "Thing.cs"), "namespace App;\npublic sealed class Thing { }");

        await run(root);
        await run(root, true);
        await check({ cwd: root, quick: false, verbose: false, env: { PATH: process.env["PATH"] }, catalog, mode: "ship" });

        const [full, quick, ship] = readRuns(root);
        expect(full?.structure).toEqual([
            {
                profile: "web",
                files: 3,
                reach: 0.7778,
                tangle: ["app/a.ts", "app/b.ts"],
                worst: [
                    { file: "app/a.ts", dependencies: 1, tangledWith: ["app/b.ts"] },
                    { file: "app/b.ts", dependencies: 1, tangledWith: ["app/a.ts"] },
                    { file: "app/c.ts", dependencies: 1, tangledWith: [] },
                ],
            },
            { profile: "dotnet", files: 1, reach: 1, tangle: [], worst: [] },
        ]);
        expect(quick).not.toHaveProperty("structure");
        expect(ship).not.toHaveProperty("structure");
    });

    it("leaves out the steps it is told to, and runs the rest of the full gate", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });

        const result = await runGate(root, toolCatalog, ["e2e"]);

        expect(result.exitCode).toBe(0);
        expect(result.text).toMatch(/PASS\s+\d+s\s+the whole suite/);
        expect(result.text).not.toContain("browser tests");
    });
});

describe("suwgate step", () => {
    it("lists the steps of the plan with their titles, the tool that takes arguments and the skips", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\nsteps:\n  skip:\n    - { step: lint, reason: no sources yet }\n" });

        const result = await runStep(root, undefined);

        expect(result.exitCode).toBe(0);
        expect(result.text.split("\n")).toEqual([
            "usage: suwgate step <id> [--only] [--verbose] [-- <arguments for the step's tool>]; the steps of this repository:",
            "  guards     repository guards (1)",
            "  install    install",
            "  build      build",
            "  full-test  the whole suite",
            "  e2e        browser tests [-- args: playwright test]",
            "  lint       lint [skipped in suwgate.yml: no sources yet]",
        ]);
    });

    it("AC-dashboard-26: records a run of one step under its own mode, and the e2e tests of ship as a ship run, red when they fail", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "" });
        const failing: Catalog = {
            ...toolCatalog,
            stepsFor: () => [{ id: "e2e", title: "browser tests", run: "exit 1", args: "playwright test" }],
        };
        const base = { cwd: root, id: "e2e", only: false, args: [], verbose: false, env: { PATH: process.env["PATH"] } };

        await step({ ...base, catalog: toolCatalog });
        await step({ ...base, recordedAs: "step", catalog: toolCatalog });
        await step({ ...base, recordedAs: "ship", catalog: failing });

        expect(readRuns(root).map((run) => [run.mode, run.verdict, run.steps.at(-1)?.id])).toEqual([
            ["step", "green", "e2e"],
            ["ship", "red", "e2e"],
        ]);
    });

    it("AC-dashboard-29: records the commit, whether the tree was clean and the version of suwgate with every run", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "" });
        execFileSync("git", ["add", "."], { cwd: root });
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first"], { cwd: root });
        const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
        const base = {
            cwd: root,
            id: "e2e",
            only: true,
            args: [],
            verbose: false,
            env: { PATH: process.env["PATH"] },
            recordedAs: "step" as const,
        };
        const version = (JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../package.json"), "utf8")) as { version: string })
            .version;

        await step({ ...base, catalog: toolCatalog });
        writeFileSync(path.join(root, "README.md"), "changed");
        await step({ ...base, catalog: toolCatalog });

        expect(readRuns(root).map((run) => [run.commit, run.clean, run.version])).toEqual([
            [head, true, version],
            [head, false, version],
        ]);
    });

    it("AC-dashboard-30: records with a ship run why its round runs, the kind of the change and its product lines", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "" });

        await check({
            cwd: root,
            quick: false,
            verbose: false,
            env: { PATH: process.env["PATH"] },
            catalog: toolCatalog,
            mode: "ship",
            ship: { reason: "review", kind: "refactor", productLines: 12 },
        });

        expect(readRuns(root).map((run) => [run.mode, run.reason, run.kind, run.productLines])).toEqual([
            ["ship", "review", "refactor", 12],
        ]);
    });

    it("runs a step with the steps it needs, not those it only waits for, and hands it the arguments after --", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "" });

        const result = await runStep(root, "e2e", false, ["--headed", "-g", "two words"]);

        expect(result.exitCode).toBe(0);
        expect(result.text).toContain("PASS");
        expect(result.text.split("\n").filter((line) => /^\s+PASS\s+\d+s/.test(line))).toEqual([
            expect.stringContaining("install"),
            expect.stringContaining("build"),
            expect.stringContaining("browser tests"),
        ]);
        expect(result.text).toMatch(/PASS suwgate step e2e: 3 passed/);
    });

    it("runs the step alone with --only, and a step suwgate.yml skips when it is asked for by name", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\nsteps:\n  skip:\n    - { step: lint, reason: no sources yet }\n" });

        expect((await runStep(root, "e2e", true)).text).toMatch(/PASS suwgate step e2e --only: 1 passed/);
        expect((await runStep(root, "lint", true)).text).toMatch(/PASS\s+\d+s\s+lint/);
    });

    it("shows the output of a failed step with its arguments, and refuses arguments for a step that takes none", async () => {
        const root = repository({
            "suwgate.yml": "profiles: [web]\nsteps:\n  add:\n    - { name: fails, run: 'echo \"got $*\"; exit 1' }\n",
        });

        const refused = await runStep(root, "lint", true, ["--fix"]);
        const unknown = await runStep(root, "nope");

        expect(refused).toEqual({
            exitCode: 2,
            text: 'suwgate step lint: the step lint passes no arguments to a tool, so it refuses "-- --fix"; the steps that take them: e2e (playwright test)',
        });
        expect(unknown.exitCode).toBe(2);
        expect(unknown.text).toContain('suwgate step nope: this repository has no step "nope"');
        expect((await runStep(root, "fails", true)).exitCode).toBe(1);
    });

    it("clears the variables unset names, without regard to case, and sets env, the step's own over the top-level", async () => {
        const root = repository({
            "suwgate.yml": [
                "profiles: [web]",
                "env: { TOP_X: top, E2E_X: top }",
                "unset: [models__*]",
                "steps:",
                "  configure:",
                "    e2e:",
                "      env: { E2E_X: own }",
                "      limitSeconds: 5",
            ].join("\n"),
        });

        const result = await step({
            cwd: root,
            id: "e2e",
            only: true,
            args: [],
            verbose: true,
            env: { PATH: process.env["PATH"], MODELS__KEY: "real" },
            catalog: {
                ...toolCatalog,
                stepsFor: () => toolSteps.map((each) => (each.id === "e2e" ? { ...each, run: `${String(each.run)}; exit 1` } : each)),
            },
        });

        expect(result.text).toContain("SECRET=cleared E2E=own TOP=top");
    });
});

describe("one-time exceptions", () => {
    it("hold on the branch that adds them, and after the merge except nothing, never go stale and ask to be deleted", async () => {
        const config = [
            "profiles: [web]",
            "exceptions:",
            "  - { guard: has-readme, target: README.md, once: true, reason: the owner approved it }",
        ].join("\n");
        const root = repository({ "suwgate.yml": "profiles: [web]\n" });
        const git = (...args: string[]) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdio: "ignore" });
        git("add", ".");
        git("commit", "-q", "-m", "base");
        git("checkout", "-q", "-b", "feature/x");
        writeFileSync(path.join(root, "suwgate.yml"), config);

        const onTheBranch = await run(root);
        git("add", ".");
        git("commit", "-q", "-m", "approved");
        git("checkout", "-q", "master");
        git("merge", "-q", "--no-ff", "feature/x");
        const afterTheMerge = await run(root);
        writeFileSync(path.join(root, "README.md"), "");
        const readmeAdded = await run(root);

        expect(onTheBranch.exitCode).toBe(0);
        expect(afterTheMerge.exitCode).toBe(1);
        expect(afterTheMerge.text).toContain("has-readme: README.md: missing: add it");
        expect(readmeAdded.exitCode).toBe(0);
        expect(readmeAdded.text).toContain("1 one-time exception is on master now: delete it");
    });
});

describe("the run history", () => {
    const history = (root: string) =>
        readFileSync(path.join(root, ".git", "suwgate-runs.jsonl"), "utf8")
            .split("\n")
            .filter((line) => line !== "")
            .map((line) => JSON.parse(line) as Record<string, unknown>);

    it("appends one line for a green run with its steps, the guards that ran and the mode", async () => {
        const root = repository({
            "suwgate.yml": "profiles: [web]\nsteps:\n  skip:\n    - { step: absent, reason: none here }\n",
            "README.md": "x",
        });

        const result = await run(root, true);

        expect(result.exitCode).toBe(0);
        const [line, ...others] = history(root);
        expect(others).toEqual([]);
        expect(line).toMatchObject({
            mode: "quick",
            source: "cli",
            verdict: "green",
            overBudget: false,
            ran: ["has-readme"],
            guards: {},
            excepted: {},
            ci: false,
            steps: [
                { id: "guards", verdict: "pass" },
                { id: "build", verdict: "pass" },
                { id: "lint", verdict: "pass" },
            ],
        });
        expect(line?.["branch"]).toBe("master");
        expect(typeof line?.["at"]).toBe("string");
        expect(typeof line?.["seconds"]).toBe("number");
    });

    it("records a red run with the findings that failed it and the ones an exception let through", async () => {
        const root = repository({
            "suwgate.yml": ["profiles: [web]", "exceptions:", "  - { guard: style, target: x, reason: the owner accepts it }"].join("\n"),
        });
        const stack: Catalog = { ...catalog, guards: [readme, styleGuard] };

        const result = await check({
            cwd: root,
            quick: false,
            verbose: false,
            env: { PATH: process.env["PATH"], CI: "1" },
            catalog: stack,
            source: "stop",
        });

        expect(result.exitCode).toBe(1);
        expect(history(root)[0]).toMatchObject({
            mode: "full",
            source: "stop",
            verdict: "red",
            guards: { "has-readme": 1 },
            excepted: { style: 1 },
            ci: true,
        });
    });

    it("AC-dashboard-9: marks a run in a Claude Code cloud session, with the machine it ran on, and leaves a laptop run without either", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });

        await run(root, true, { CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_SESSION_ID: "cse_1" });
        await run(root, true, { CLAUDE_CODE_REMOTE: "true" });
        await run(root, true, { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_1" });

        expect(history(root).map((line) => [line["cloud"], line["machine"]])).toEqual([
            [true, "cse_1"],
            [true, undefined],
            [undefined, undefined],
        ]);
    });

    it("records a quick run over its budget as green and over budget", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });
        const slow: Catalog = { ...catalog, stepsFor: () => [{ id: "slow", title: "slow", run: "sleep 2", quick: true }] };

        const result = await check({
            cwd: root,
            quick: true,
            verbose: false,
            env: { PATH: process.env["PATH"], SUWGATE_QUICK_LIMIT: "1" },
            catalog: slow,
            mode: "ship",
        });

        expect(result.exitCode).toBe(0);
        expect(history(root)[0]).toMatchObject({ mode: "ship", verdict: "green", overBudget: true });
    });

    it("does not record suwgate step", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });

        await step({ cwd: root, id: "build", only: false, args: [], verbose: false, env: { PATH: process.env["PATH"] }, catalog });

        expect(existsSync(path.join(root, ".git", "suwgate-runs.jsonl"))).toBe(false);
    });

    it("keeps its verdict when the history cannot be written", async () => {
        const root = repository({ "suwgate.yml": "profiles: [web]\n", "README.md": "x" });
        mkdirSync(path.join(root, ".git", "suwgate-runs.jsonl"));

        const result = await run(root, true);

        expect(result.exitCode).toBe(0);
    });
});
