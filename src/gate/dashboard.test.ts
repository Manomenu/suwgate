import { describe, expect, it } from "vitest";

import { criterionIds } from "../profiles/criteriaRan.ts";
import { summarize } from "./stats.ts";
import { collected, history, NOW, run, wiredHooks } from "./dashboardTesting.ts";
const demo = (number: number): string => ["AC", "demo", String(number)].join("-");

function fakeFiles(files: Record<string, string>) {
    return { files: Object.keys(files), read: (file: string) => files[file] ?? null };
}

const spec = `<section data-role="acceptance"><code>${demo(1)}</code><code>${demo(2)}</code><code>${demo(3)}</code></section>`;

describe("collecting the dashboard", () => {
    it("AC-dashboard-5: takes the numbers of the runs part and the quiet guards from the same summary as suwgate stats", () => {
        const data = collected();

        expect(data.stats).toEqual(summarize(history, 30, NOW));
        expect(data.stats.quiet).toContain("quiet-guard");
    });

    it("AC-dashboard-5: follows --days for the period of every number", () => {
        expect(collected({ days: 1 }).stats).toEqual(summarize(history, 1, NOW));
        expect(collected({ days: 1 }).stats.runs).toBe(1);
    });

    it("AC-dashboard-6: lists every step, every guard with its set and state, every exception with its covered findings and every hook", () => {
        const data = collected({
            ...fakeFiles({
                ".claude/settings.json": '{"hooks":{"Stop":[{"hooks":[{"command":"node cli.ts hook stop"}]}]}}',
                ".githooks/pre-commit": "node src/cli.ts hook pre-commit",
            }),
            hooksPath: ".githooks",
        });

        expect(data.steps.map((step) => step.id)).toEqual(["guards", "lint"]);
        expect(data.guards).toEqual([
            { id: "core-guard", set: "core", state: "active", skipReason: "" },
            { id: "quiet-guard", set: "core", state: "active", skipReason: "" },
            { id: "repository-layout", set: "stack", state: "set not taken", skipReason: "" },
            { id: "skipped-guard", set: "core", state: "skipped", skipReason: "not needed here" },
        ]);
        expect(data.exceptions).toEqual([
            { guard: "core-guard", target: "docs/a.md", reason: "the doc names files of another repository", covered: 0, sharedBy: 1 },
        ]);
        expect(data.hooks.map((hook) => [hook.id, hook.wired])).toEqual([
            ["guard-edit", false],
            ["guard-pr", false],
            ["stop", true],
            ["pre-commit", true],
            ["pre-push", false],
        ]);
    });

    it("AC-dashboard-6: counts the findings an exception covered in the latest run of its guard, not summed over runs", () => {
        const runs = [
            run({ at: "2026-11-01T10:00:00.000Z", excepted: { "core-guard": 7 } }),
            run({ at: "2026-12-01T10:00:00.000Z", excepted: { "core-guard": 3 } }),
        ];

        expect(collected({ runs }).exceptions[0]?.covered).toBe(3);
    });

    it("AC-dashboard-12: raises each broken wall check and each guard or step that stopped the gate", () => {
        const data = collected(wiredHooks);

        expect(data.attention.map((item) => [item.kind, item.text])).toEqual([
            ["wall", "force pushes blocked"],
            ["broken", "unit-tests stopped the gate 1 time"],
            ["broken", "repository-layout stopped the gate 1 time"],
        ]);
    });

    it("AC-dashboard-12: does not raise a step whose newest run on its branch is green again", () => {
        const fixed = [
            run({ at: "2026-11-30T10:00:00.000Z", verdict: "red", steps: [{ id: "e2e", verdict: "fail", seconds: 9 }] }),
            run({ at: "2026-12-01T10:00:00.000Z", steps: [{ id: "e2e", verdict: "pass", seconds: 9 }] }),
        ];

        expect(collected({ ...wiredHooks, wall: [], runs: fixed }).attention).toEqual([]);
        expect(collected({ ...wiredHooks, wall: [], runs: fixed.slice(0, 1) }).attention).toEqual([
            { kind: "broken", text: "e2e stopped the gate 1 time", detail: "still red on feature/x" },
        ]);
    });

    it("AC-dashboard-12: names the tests that failed instead of their step, five at most and the rest as a count", () => {
        const failing = (failed: string[]) => [
            run({ at: "2026-12-01T10:00:00.000Z", verdict: "red", steps: [{ id: "e2e", verdict: "fail", seconds: 9, failed }] }),
        ];
        const two = collected({ ...wiredHooks, wall: [], runs: failing(["account menu shows sign out", "saves a draft"]) });
        const seven = collected({ ...wiredHooks, wall: [], runs: failing(["a", "b", "c", "d", "e", "f", "g"]) });

        expect(two.attention).toEqual([
            { kind: "broken", text: "account menu shows sign out", detail: "e2e · still red on feature/x" },
            { kind: "broken", text: "saves a draft", detail: "e2e · still red on feature/x" },
        ]);
        expect(seven.attention.map((item) => item.text)).toEqual(["a", "b", "c", "d", "e", "2 more failed tests of e2e"]);
        expect(two.stopped[0]?.tests).toEqual(["account menu shows sign out", "saves a draft"]);
    });

    it("AC-dashboard-12: raises every hook that is not wired, with the place it belongs in", () => {
        const data = collected({ wall: [], runs: [] });

        expect(data.attention.map((item) => [item.kind, item.text, item.detail])).toEqual([
            ["have", "the guard-edit hook is not wired", "in .claude/settings.json"],
            ["have", "the guard-pr hook is not wired", "in .claude/settings.json"],
            ["have", "the stop hook is not wired", "in .claude/settings.json"],
            ["have", "the pre-commit hook is not wired", "in core.hooksPath"],
            ["have", "the pre-push hook is not wired", "in core.hooksPath"],
        ]);
    });

    it("AC-dashboard-12: raises nothing when the wall holds and nothing stopped the gate", () => {
        const data = collected({ ...wiredHooks, wall: [{ name: "x", state: "unchecked", detail: "gh is not installed" }], runs: [] });

        expect(data.attention).toEqual([]);
    });

    it("AC-dashboard-16: lists every criterion of the specs with the test files that name it and their kind", () => {
        const data = collected({
            ...fakeFiles({
                "docs/visual/spec/demo.html": spec,
                "src/a.test.ts": `it("${demo(1)}: works", () => {})`,
                "e2e/b.e2e.ts": `test('${demo(1)}: in the browser', () => {})`,
                "Demo.Tests.cs": `[Trait("criterion", "${demo(2)}")]`,
                "src/notATest.ts": `"${demo(3)}: only in a source file"`,
            }),
            criterionIds,
        });

        expect(data.criteria).toEqual([
            {
                id: demo(1),
                spec: "docs/visual/spec/demo.html",
                tests: [
                    { file: "src/a.test.ts", kind: "unit" },
                    { file: "e2e/b.e2e.ts", kind: "e2e" },
                ],
            },
            { id: demo(2), spec: "docs/visual/spec/demo.html", tests: [{ file: "Demo.Tests.cs", kind: ".NET" }] },
            { id: demo(3), spec: "docs/visual/spec/demo.html", tests: [] },
        ]);
    });

    it("AC-dashboard-16: counts a file of a kind criteria.json adds as a test when it names the criterion as a whole word", () => {
        const data = collected({
            ...fakeFiles({
                "docs/visual/spec/demo.html": spec,
                "criteria.json": JSON.stringify({ kinds: [{ kind: "smoke test (helm)", paths: ["deploy/**/smoke-test.yaml"], how: "x" }] }),
                "deploy/chart/templates/smoke-test.yaml": `expect ${demo(1)} "the page answers"\nexpect ${demo(2)}0 "another id"`,
                "deploy/chart/values.yaml": `# ${demo(3)}`,
            }),
            criterionIds,
        });

        expect(data.criteria?.map((criterion) => criterion.tests)).toEqual([
            [{ file: "deploy/chart/templates/smoke-test.yaml", kind: "smoke test (helm)" }],
            [],
            [],
        ]);
    });

    it("AC-dashboard-16: has no criteria when the repository has no spec", () => {
        expect(collected({ ...fakeFiles({ "src/a.test.ts": "x" }), criterionIds }).criteria).toBeNull();
    });

    it("AC-dashboard-10: collects with no recorded runs", () => {
        const data = collected({ runs: [] });

        expect(data.stats.runs).toBe(0);
        expect(data.stopped).toEqual([]);
        expect(data.branches).toEqual([]);
    });
});
