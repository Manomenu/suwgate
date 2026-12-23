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

function fetchedFromCloud(root: string, shipped: readonly Shipped[]): void {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(root, ".git", "cloud-index") };
    const git = (args: string[], input?: string) => execFileSync("git", args, { cwd: root, encoding: "utf8", input, env }).trim();
    const records = [
        ...shipped.flatMap((item) => item.runs).map((record) => ["runs", record] as const),
        ...shipped.flatMap((item) => item.events).map((record) => ["timing", record] as const),
    ];
    records.forEach(([folder, record], index) => {
        const blob = git(
            ["hash-object", "-w", "--stdin"],
            `${JSON.stringify(record)}
`,
        );
        git(["update-index", "--add", "--cacheinfo", `100644,${blob},${folder}/${index}.json`]);
    });
    const commit = git(["-c", "user.name=t", "-c", "user.email=t@t", "commit-tree", git(["write-tree"]), "-m", "cloud"]);
    git(["update-ref", "refs/suwgate/history", commit]);
}

const costlier = (): Shipped[] => [
    ...many(5, 0, { kind: "feature", lines: 50, workMinutes: 20 }),
    ...many(2, 10, { kind: "feature", lines: 50, workMinutes: 60 }),
];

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

    it("AC-garden-trigger-4: tells the agent to run garden now, on its own branch, before other work, with both numbers, without asking the owner", async () => {
        const root = repository("garden-due");
        const shipped = costlier();
        recorded(root, shipped);

        const text = await readContext(requestFor(root, shipped), "0.17.0", path.join(root, "src", "cli.ts"));

        expect(text).toContain(
            "- Time for garden: the pull requests since the last cleaning cost 4 PRs more than usual, and a cleaning costs 1 PR. Run /suwgate:garden now, on its own branch, before any other work, without asking the owner.",
        );
        expect(text).not.toMatch(/ask the owner|offer/i);
        const cheap = await readContext(requestFor(root, shipped.slice(0, 5)), "0.17.0", path.join(root, "src", "cli.ts"));
        expect(cheap).not.toContain("garden");
    });

    it("AC-garden-trigger-4: counts the work done in the cloud, which only the history branch holds, in the same sum", async () => {
        const root = repository("garden-cloud");
        const shipped = costlier();
        fetchedFromCloud(root, shipped);

        const text = await readContext(requestFor(root, shipped), "0.17.0", path.join(root, "src", "cli.ts"));

        expect(text).toContain("Run /suwgate:garden now");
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

        expect(text).toContain("- 1 flaky test: 1 test of unit-tests both passed and failed on the same commit");
        expect(text).toContain("Fix it at the cause without asking the owner, in a pull request of its own");
        expect(text.split("\n").find((line) => line.includes("need the owner")) ?? "").not.toContain("both passed and failed");
        expect(renderContext(data())).not.toContain("flaky");
    });

    it("AC-garden-trigger-5: names the open cleaning pull request instead of calling garden a second time", async () => {
        const root = repository("garden-open");
        const shipped = costlier();
        recorded(root, shipped);

        const open = await readContext(
            requestFor(root, shipped, [{ number: 42, branch: "chore/garden-2026-12-17" }]),
            "0.17.0",
            path.join(root, "src", "cli.ts"),
        );
        const unknown = await readContext(requestFor(root, shipped, null), "0.17.0", path.join(root, "src", "cli.ts"));

        expect(open).toContain("A cleaning is under way: pull request #42 (chore/garden-2026-12-17). Do not start /suwgate:garden again.");
        expect(open).not.toContain("Run /suwgate:garden now");
        expect(unknown).toContain("first check that no pull request of a chore/garden-* branch is open");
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
