import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { renderContext, readContext, type ContextData } from "./context.ts";
import { fakeCatalog, many, NOW, run, type Shipped } from "./dashboardTesting.ts";
import type { MergedView } from "./findings.ts";

const CLI = path.resolve(import.meta.dirname, "../cli.ts");
let parent = "";

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-context-"));
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

function data(overrides: Partial<ContextData> = {}): ContextData {
    return {
        version: "0.17.0",
        binary: "`node src/cli.ts`",
        profiles: ["library"],
        guardSets: ["stack"],
        unwiredHooks: [],
        branch: "feature/x",
        branchRuns: [],
        attention: [],
        flaky: [],
        garden: { state: "none" },
        ...overrides,
    };
}

function repository(name: string, config: string | null = "profiles: [library]\n"): string {
    const root = path.join(parent, name);
    execFileSync("git", ["init", "-q", "-b", "feature/here", root]);
    if (config !== null) writeFileSync(path.join(root, "suwgate.yml"), config);
    return root;
}

function requestFor(root: string, shipped: readonly Shipped[] = [], open: { number: number; branch: string }[] | null = []) {
    const merged: MergedView = {
        state: "read",
        reason: "",
        pulls: shipped.map((item) => ({
            ...item.pull,
            reviewed: false,
            saysNoReview: false,
            findings: [],
            files: [],
            gateSection: false,
            gateReason: null,
        })),
    };
    return {
        cwd: root,
        now: () => new Date(),
        catalog: fakeCatalog,
        merged: () => Promise.resolve(merged),
        openGardens: () => Promise.resolve(open),
    };
}

function recorded(root: string, shipped: readonly Shipped[]): void {
    const lines = (items: readonly object[]) => items.map((item) => `${JSON.stringify(item)}\n`).join("");
    appendFileSync(path.join(root, ".git", "suwgate-runs.jsonl"), lines(shipped.flatMap((item) => item.runs)));
    appendFileSync(path.join(root, ".git", "suwgate-timing.jsonl"), lines(shipped.flatMap((item) => item.events)));
}

const enough = (): Shipped[] => many(50, 0);

describe("suwgate context", () => {
    it("context: names the ship skill, the never-full-gate rule and leaves the sizes to the ship skill", () => {
        const text = renderContext(data());

        for (const phrase of [
            "/suwgate:ship",
            "Never run the full gate",
            "`suwgate check` without `--quick`",
            "--no-verify",
            "size of the change",
            "decides the merge",
            "/suwgate:doctor",
            "suwgate dashboard --json",
            "insights",
        ]) {
            expect(text, phrase).toContain(phrase);
        }
        expect(text).not.toContain("small change");
    });

    it("context: lists the hooks that are not wired, or says all five are wired", () => {
        expect(renderContext(data({ unwiredHooks: ["guard-pr", "pre-push"] }))).toContain("hooks not wired here: guard-pr, pre-push");
        expect(renderContext(data())).toContain("all five hooks wired");
    });

    it("context: reports the last red run of the current branch with its cause and the red runs among the last", () => {
        const runs = [
            run({ at: "2026-12-01T10:00:00.000Z", branch: "feature/x" }),
            run({ at: "2026-12-02T09:00:00.000Z", branch: "feature/x", verdict: "red", guards: { "repository-layout": 1 } }),
        ];

        const text = renderContext(data({ branchRuns: runs, attention: ["feature/x has been red for 1 day"] }));

        expect(text).toContain(
            "Branch feature/x: last run 2 Dec 09:00 UTC, red, stopped by repository-layout; red runs among the last 2 here: 1.",
        );
        expect(text).toContain("1 thing from the runs and the hooks need the owner: feature/x has been red for 1 day");
        expect(renderContext(data())).toContain("no run recorded here yet");
    });

    it("context: stays under 1,800 characters with a long history and long names", () => {
        const long = "x".repeat(400);
        const runs = Array.from({ length: 500 }, (_, index) =>
            run({ at: new Date(NOW.getTime() - index * 60_000).toISOString(), verdict: "red", guards: { [long]: 1 } }),
        );

        const text = renderContext(
            data({
                branchRuns: runs,
                branch: long,
                unwiredHooks: ["guard-edit", "guard-pr", "stop", "pre-commit", "pre-push"],
                attention: [long, long, long, long],
                profiles: ["web", "library", "dotnet", "database"],
            }),
        );

        expect(text.length).toBeLessThanOrEqual(1800);
        expect(text).toContain("/suwgate:ship");
    });

    it("context: reads the runs of this machine and asks GitHub only for the merged and the open pull requests", async () => {
        const root = repository("local-only");
        const request = requestFor(root);
        appendFileSync(
            path.join(root, ".git", "suwgate-runs.jsonl"),
            `${JSON.stringify(run({ at: new Date().toISOString(), branch: "feature/here", verdict: "red", guards: { hooks: 1 } }))}\n`,
        );

        const text = await readContext(request, "0.17.0", path.join(root, "src", "cli.ts"));

        expect(text).toContain("Branch feature/here: last run");
        expect(text).toContain("stopped by hooks");
        expect(text).toContain("`node src/cli.ts`");
        expect(text).toContain("hooks not wired here: guard-edit, guard-pr, stop, pre-commit, pre-push");
        expect(text).not.toContain("garden");
    });

    it("AC-garden-trigger-4: tells the agent to ask the project's coordinator for a thread that cleans, or to run garden itself without one, with the count, and never to ask the owner", async () => {
        const root = repository("garden-due");
        const shipped = enough();
        recorded(root, shipped);

        const text = await readContext(requestFor(root, shipped), "0.17.0", path.join(root, "src", "cli.ts"));

        expect(text).toContain(
            "- Time for garden: 50 pull requests merged since the last cleaning, and one comes every 50. If this cleaning is your task, run /suwgate:garden. Otherwise, in a project with a coordinator, ask the coordinator once for a separate thread that runs it, and go on with your task; with no coordinator, run it now, before any other work. Do not ask the owner.",
        );
        expect(text).toContain("Where to look:");
        expect(text).toMatch(/shows the owner the page\.\n$/);
        const cheap = await readContext(requestFor(root, shipped.slice(1)), "0.17.0", path.join(root, "src", "cli.ts"));
        expect(cheap).not.toContain("garden");
    });

    it("AC-dashboard-80: tells the agent to fix a flaky test at its cause, without asking the owner, and leaves it out of what needs the owner", async () => {
        const root = repository("flaky");
        const at = (minute: number) => new Date(NOW.getTime() - minute * 60_000).toISOString();
        const failed = { id: "unit-tests", verdict: "fail" as const, seconds: 1, failed: ["keeps the order"] };
        const passed = { id: "unit-tests", verdict: "pass" as const, seconds: 1 };
        const runs = [failed, passed, failed].map((step, index) =>
            run({
                at: at(30 - index),
                mode: "full",
                branch: "feature/here",
                commit: "c1",
                clean: true,
                verdict: step === failed ? "red" : "green",
                steps: [{ id: "guards", verdict: "pass", seconds: 1 }, step],
            }),
        );
        appendFileSync(path.join(root, ".git", "suwgate-runs.jsonl"), runs.map((one) => `${JSON.stringify(one)}\n`).join(""));

        const text = await readContext({ ...requestFor(root), now: () => NOW }, "0.17.0", path.join(root, "src", "cli.ts"));

        expect(text).toContain("- Flaky: 1 test of unit-tests both passed and failed on the same commit");
        expect(text).toContain("Fix each at its cause without asking the owner, in a pull request of its own");
        expect(text.split("\n").find((line) => line.includes("need the owner")) ?? "").not.toContain("both passed and failed");
        expect(renderContext(data())).not.toContain("flaky");
    });

    it("AC-garden-trigger-5: names the open cleaning pull request instead of calling garden a second time", async () => {
        const root = repository("garden-open");
        const shipped = enough();
        recorded(root, shipped);

        const open = await readContext(
            requestFor(root, shipped, [{ number: 42, branch: "chore/garden-2026-12-17" }]),
            "0.17.0",
            path.join(root, "src", "cli.ts"),
        );
        const unknown = await readContext(requestFor(root, shipped, null), "0.17.0", path.join(root, "src", "cli.ts"));

        expect(open).toContain("A cleaning is under way: pull request #42 (chore/garden-2026-12-17). Do not start /suwgate:garden again.");
        expect(open).not.toContain("run /suwgate:garden");
        expect(unknown).toContain("first check that no pull request titled 'Garden: …' is open");
    });

    it("context: prints nothing without a suwgate.yml or with an invalid one, and exits 0", () => {
        const none = repository("none", null);
        const invalid = repository("invalid", "profiles: [nonsense]\n");
        mkdirSync(path.join(parent, "outside"), { recursive: true });

        for (const cwd of [none, invalid, path.join(parent, "outside")]) {
            const result = spawnSync(process.execPath, [CLI, "context"], { cwd, encoding: "utf8" });
            expect([result.status, result.stdout, result.stderr]).toEqual([0, "", ""]);
        }
        const filled = spawnSync(process.execPath, [CLI, "context"], { cwd: repository("filled"), encoding: "utf8" });
        expect(filled.status).toBe(0);
        expect(filled.stdout).toContain("/suwgate:ship");
    });
});
