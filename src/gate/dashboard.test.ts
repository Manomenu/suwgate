import { describe, expect, it } from "vitest";

import { hookRows, type AttentionItem, type DashboardInput, type MergedPull } from "./dashboard.ts";
import { collected, gardened, history, many, run, shipped, START, withPulls, type Shipped } from "./dashboardTesting.ts";
import type { CiWait } from "./ciWaits.ts";
import type { ReviewFinding } from "./findings.ts";
import type { RunRecord } from "./history.ts";
import type { TimingEvent } from "./timing.ts";

const DAY = 24 * 3_600_000;
const day = (offset: number): string => new Date(START + offset * DAY).toISOString();

function ciWait(item: Shipped, fromMinutesBeforeMerge: number, toMinutesBeforeMerge: number, more: Partial<CiWait> = {}): CiWait {
    const before = (minutes: number) => new Date(Date.parse(item.pull.mergedAt) - minutes * 60_000).toISOString();
    return {
        workflow: 1,
        run: fromMinutesBeforeMerge,
        attempt: 1,
        branch: item.pull.branch,
        commit: `c-${fromMinutesBeforeMerge}`,
        from: before(fromMinutesBeforeMerge),
        to: before(toMinutesBeforeMerge),
        conclusion: "success",
        jobs: [{ from: before(fromMinutesBeforeMerge), to: before(toMinutesBeforeMerge) }],
        ...more,
    };
}

describe("the panel", () => {
    it("AC-dashboard-12: has nothing now and nothing to keep in mind when nothing needs the owner", () => {
        const data = collected();

        expect([data.now, data.later]).toEqual([[], []]);
    });

    it("AC-dashboard-7: raises each wall check that does not hold with its fix, never one that holds, and says once that the wall was not checked", () => {
        const { now } = collected({
            wall: [
                { name: "pull request required before merging", state: "holds", detail: "" },
                { name: "force pushes blocked", state: "broken", detail: 'enable "Block force pushes"' },
                { name: "status checks required", state: "unchecked", detail: "gh cannot answer: no network" },
                { name: "linear history", state: "unchecked", detail: "gh cannot answer: no network" },
            ],
        });

        expect(now).toEqual([
            { kind: "wall", text: "force pushes blocked is not in place", fix: 'enable "Block force pushes"' },
            { kind: "wall", text: "the wall was not checked", fix: "gh cannot answer: no network" },
        ]);
    });

    it("AC-dashboard-32: raises every hook that is not wired, with the place it belongs in", () => {
        const { now } = collected({ hooks: hookRows(() => null, "") });

        expect(now.map((item) => [item.text, item.fix])).toEqual([
            ["the guard-edit hook is not wired", "wire it in .claude/settings.json"],
            ["the guard-pr hook is not wired", "wire it in .claude/settings.json"],
            ["the stop hook is not wired", "wire it in .claude/settings.json"],
            ["the pre-commit hook is not wired", "wire it in core.hooksPath"],
            ["the pre-push hook is not wired", "wire it in core.hooksPath"],
        ]);
    });

    it("AC-dashboard-33: raises a live branch whose newest run is red and no agent worked on since, with its cause", () => {
        const runs = [
            ...history,
            run({
                at: "2026-11-30T08:00:00.000Z",
                branch: "feature/stuck",
                verdict: "red",
                steps: [{ id: "unit-tests", verdict: "fail", seconds: 9 }],
            }),
            run({ at: "2026-12-02T09:00:00.000Z", branch: "feature/fresh", verdict: "red" }),
            run({ at: "2026-11-29T08:00:00.000Z", branch: "feature/fixed", verdict: "red" }),
            run({ at: "2026-11-30T08:00:00.000Z", branch: "feature/fixed" }),
        ];
        const events = [
            { at: "2026-12-02T09:30:00.000Z", event: "Stop", session: "a", branch: "feature/fresh" },
            { at: "2026-11-30T07:00:00.000Z", event: "Stop", session: "b", branch: "feature/stuck" },
        ];

        const { now } = collected({ runs, events, liveBranches: new Set(["feature/stuck", "feature/fresh", "feature/fixed"]) });

        expect(now).toEqual([
            {
                kind: "stuck",
                text: "feature/stuck is red and no agent has worked on it since",
                fix: "its last run failed on unit-tests: fix it or delete the branch",
            },
        ]);
    });

    it("AC-dashboard-36: raises nothing for a red branch that was deleted or merged", () => {
        const red = run({ at: "2026-11-30T08:00:00.000Z", branch: "feature/gone", verdict: "red" });
        const merged: MergedPull = {
            number: 9,
            branch: "feature/gone",
            createdAt: "2026-11-30T09:00:00.000Z",
            mergedAt: "2026-11-30T10:00:00.000Z",
            bugFix: false,
        };

        expect(collected({ runs: [red], liveBranches: new Set() }).now).toEqual([]);
        expect(
            collected({
                runs: [red],
                liveBranches: new Set(["feature/gone"]),
                pulls: { state: "read", reason: "", pulls: [merged] },
            }).now.filter((item) => item.kind === "stuck"),
        ).toEqual([]);
    });

    it("AC-dashboard-59: raises one item for the flaky tests that failed in the same runs, as one shared cause, with the tests behind its list and their runs in the data", () => {
        const ci = (id: string, failed: string[]) =>
            run({
                at: "2026-12-01T10:00:00.000Z",
                mode: "full",
                ci: true,
                commit: id,
                run: id,
                verdict: "red",
                steps: [
                    { id: "e2e", verdict: "fail", seconds: 9, failed, passedOnRerun: failed, errors: { "opens the list": "timed out" } },
                ],
            });
        const runs = [
            ci("r1", ["opens the list", "saves a note"]),
            ci("r2", ["opens the list", "saves a note"]),
            ci("r3", ["reads a date"]),
        ];

        const data = collected({ runs });

        expect(data.now.map((item) => [item.kind, item.text, item.list])).toEqual([
            [
                "flaky",
                "2 tests of e2e failed together in the same 2 runs: one shared cause (the stack, the network or an external service)",
                ["opens the list (last failed 2026-12-01) — timed out", "saves a note (last failed 2026-12-01)"],
            ],
            [
                "flaky",
                "1 test of e2e both passed and failed on the same commit and the same machine",
                ["reads a date (last failed 2026-12-01)"],
            ],
        ]);
        expect(data.flaky.map((test) => [test.test, test.runs])).toEqual([
            ["opens the list", ["r1", "r2"]],
            ["saves a note", ["r1", "r2"]],
            ["reads a date", ["r3"]],
        ]);
    });

    it("AC-dashboard-59: says one run when the flaky tests failed together in one run", () => {
        const together = run({
            at: "2026-12-01T10:00:00.000Z",
            mode: "full",
            ci: true,
            commit: "c1",
            run: "r1",
            verdict: "red",
            steps: [{ id: "e2e", verdict: "fail", seconds: 9, failed: ["a", "b"], passedOnRerun: ["a", "b"] }],
        });

        expect(collected({ runs: [together] }).now.map((item) => item.text)).toEqual([
            "2 tests of e2e failed together in one run: one shared cause (the stack, the network or an external service)",
        ]);
    });

    describe("AC-dashboard-44: flaky and machine-dependent tests", () => {
        type Side = "ci" | "laptop";
        const at = (minute: number) => new Date(Date.parse("2026-12-01T10:00:00.000Z") + minute * 60_000).toISOString();
        const passing = (side: Side, minute: number, commit = "c1") =>
            run({
                at: at(minute),
                mode: "full",
                ci: side === "ci",
                clean: true,
                commit,
                steps: [
                    { id: "guards", verdict: "pass", seconds: 1 },
                    { id: "unit-tests", verdict: "pass", seconds: 9 },
                ],
            });
        const failing = (side: Side, minute: number, error: string, commit = "c1") =>
            run({
                at: at(minute),
                mode: "full",
                ci: side === "ci",
                clean: true,
                commit,
                verdict: "red",
                steps: [
                    { id: "unit-tests", verdict: "fail", seconds: 9, failed: ["reads the clock"], errors: { "reads the clock": error } },
                ],
            });
        const classified = (runs: RunRecord[]) => {
            const data = collected({ runs });
            return {
                now: data.now.map((item) => [item.kind, item.text, item.list]),
                flaky: data.flaky.map((test) => [test.test, test.commits, test.error]),
                machine: data.machine.map((test) => [test.test, test.commits, test.error]),
            };
        };

        it("calls a test flaky when it passed and failed on the same commit and machine, whatever it did elsewhere, with its latest error", () => {
            expect(
                classified([
                    failing("ci", 1, "expected 2, got 3"),
                    passing("ci", 2),
                    failing("laptop", 3, "index out of range"),
                    failing("laptop", 4, "index out of range"),
                ]),
            ).toEqual({
                now: [
                    [
                        "flaky",
                        "1 test of unit-tests both passed and failed on the same commit and the same machine",
                        ["reads the clock (last failed 2026-12-01) — index out of range"],
                    ],
                ],
                flaky: [["reads the clock", 1, "index out of range"]],
                machine: [],
            });
        });

        it("calls a test flaky when CI's rerun of it passed", () => {
            const rerun = run({
                at: at(1),
                mode: "full",
                ci: true,
                commit: "c1",
                verdict: "red",
                steps: [{ id: "e2e", verdict: "fail", seconds: 9, failed: ["opens the list"], passedOnRerun: ["opens the list"] }],
            });

            expect(classified([rerun]).flaky).toEqual([["opens the list", 1, null]]);
        });

        it("calls a test machine-dependent only when it failed twice or more on one machine and passed twice or more on another, on the same commit", () => {
            expect(
                classified([
                    failing("laptop", 1, "no such file"),
                    failing("laptop", 2, "no such file"),
                    passing("ci", 3),
                    passing("ci", 4),
                ]),
            ).toEqual({
                now: [
                    [
                        "machine",
                        "1 test of unit-tests failed again and again on one machine and passed again and again on another, on the same commit",
                        ["reads the clock — no such file"],
                    ],
                ],
                flaky: [],
                machine: [["reads the clock", 1, "no such file"]],
            });
        });

        it("says nothing of a test that failed once on one machine and passed once on another", () => {
            expect(classified([failing("laptop", 1, "no such file"), passing("ci", 2)])).toEqual({ now: [], flaky: [], machine: [] });
            expect(classified([failing("laptop", 1, "no such file"), failing("laptop", 2, "no such file"), passing("ci", 3)])).toEqual({
                now: [],
                flaky: [],
                machine: [],
            });
            expect(
                classified([failing("laptop", 1, "x"), failing("laptop", 2, "x"), passing("ci", 3, "c2"), passing("ci", 4, "c2")]),
            ).toEqual({ now: [], flaky: [], machine: [] });
        });

        it("counts no pass from a run of only some steps, as ship's run of the changed e2e tests, which may not have run the test", () => {
            const changedOnly = (minute: number) =>
                run({
                    at: at(minute),
                    mode: "ship",
                    clean: true,
                    commit: "c1",
                    steps: [{ id: "unit-tests", verdict: "pass", seconds: 9 }],
                });

            expect(
                classified([failing("ci", 1, "no such file"), failing("ci", 2, "no such file"), changedOnly(3), changedOnly(4)]),
            ).toEqual({ now: [], flaky: [], machine: [] });
            expect(classified([failing("laptop", 1, "no such file"), changedOnly(2)])).toEqual({ now: [], flaky: [], machine: [] });
        });
    });

    describe("AC-dashboard-70: a fixed flaky test leaves Now", () => {
        const at = (minute: number) => new Date(Date.parse("2026-12-01T10:00:00.000Z") + minute * 60_000).toISOString();
        const passing = (minute: number, step = "unit-tests") =>
            run({
                at: at(minute),
                mode: "full",
                ci: true,
                commit: `c${String(minute)}`,
                steps: [
                    { id: "guards", verdict: "pass", seconds: 1 },
                    { id: step, verdict: "pass", seconds: 9 },
                ],
            });
        const failing = (minute: number, failed = ["reads the clock"], step = "unit-tests") =>
            run({
                at: at(minute),
                mode: "full",
                ci: true,
                commit: "c1",
                verdict: "red",
                steps: [{ id: step, verdict: "fail", seconds: 9, failed, passedOnRerun: failed }],
            });
        const flakyNow = (runs: RunRecord[]) => collected({ runs }).now.filter((item) => item.kind === "flaky");
        const passesFrom = (first: number, count: number, step?: string) =>
            Array.from({ length: count }, (_, index) => passing(first + index, step));

        it("keeps a test that failed 2 of the 3 runs from its first to its last failure until 5 passes in a row, as 4 could be chance at 1 in 100", () => {
            const flaked = [failing(1), passing(2), failing(3)];

            expect(flakyNow([...flaked, ...passesFrom(4, 4)]).map((item) => item.list)).toEqual([
                ["reads the clock (last failed 2026-12-01)"],
            ]);
            expect(flakyNow([...flaked, ...passesFrom(4, 5)])).toEqual([]);
        });

        it("lets a test that failed once leave after one pass, and the item of tests that failed together leave with them", () => {
            expect(flakyNow([failing(1)])).toHaveLength(1);
            expect(flakyNow([failing(1), passing(2)])).toEqual([]);
            expect(flakyNow([failing(1, ["a", "b"], "e2e")]).map((item) => item.text)).toEqual([
                "2 tests of e2e failed together in one run: one shared cause (the stack, the network or an external service)",
            ]);
            expect(flakyNow([failing(1, ["a", "b"], "e2e"), passing(2, "e2e")])).toEqual([]);
        });

        it("lets a test leave whose file a merged bug fix changed after its last failure, and names that pull request in the data", () => {
            const runs = [failing(1), passing(2), failing(3)];
            const asked: unknown[] = [];
            const data = collected({
                runs,
                fixedBy: (test, failures) => {
                    asked.push([test, failures.map(({ at: when, commit }) => [when, commit])]);
                    return 197;
                },
            });

            expect(data.now.filter((item) => item.kind === "flaky")).toEqual([]);
            expect(data.flaky.map((test) => test.fixedBy)).toEqual([197]);
            expect(asked).toEqual([
                [
                    "reads the clock",
                    [
                        [at(1), "c1"],
                        [at(3), "c1"],
                    ],
                ],
            ]);
        });

        it("keeps the test that left Now in the data, with when it last failed, its passes since and the passes it needs", () => {
            const data = collected({ runs: [failing(1), passing(2), failing(3), ...passesFrom(4, 5)] });

            expect(data.flaky.map((test) => [test.test, test.lastFailed, test.passedSince, test.passesNeeded])).toEqual([
                ["reads the clock", at(3), 5, 5],
            ]);
        });
    });

    it("AC-dashboard-67: counts a step where five or more tests failed as one broken run, whose tests are neither flaky nor machine-dependent, and shows it in Now with its day, step, machine, tests and error", () => {
        const tests = ["a", "b", "c", "d", "e"];
        const broken = run({
            at: "2026-12-01T10:00:00.000Z",
            mode: "full",
            clean: true,
            commit: "c1",
            verdict: "red",
            steps: [{ id: "dotnet-test", verdict: "fail", seconds: 9, failed: tests, errors: { a: "connection refused" } }],
        });
        const green = (minute: number) =>
            run({
                at: `2026-12-01T10:0${String(minute)}:00.000Z`,
                mode: "full",
                clean: true,
                commit: "c1",
                steps: [
                    { id: "guards", verdict: "pass", seconds: 1 },
                    { id: "dotnet-test", verdict: "pass", seconds: 9 },
                ],
            });
        const nearly = run({ ...broken, steps: [{ id: "dotnet-test", verdict: "fail", seconds: 9, failed: tests.slice(0, 4) }] });

        const data = collected({ runs: [broken, green(1), green(2)] });

        expect([data.flaky, data.machine]).toEqual([[], []]);
        expect(data.now).toEqual([
            {
                kind: "broken",
                text: "1 run in the period broke whole: 5 or more tests of one step failed at once",
                fix: "find the shared cause: a database, a stack or a service that did not start",
                list: ["1 Dec · dotnet-test · laptop · 5 tests — connection refused"],
            },
        ]);
        expect(data.broken).toEqual([
            {
                at: "2026-12-01T10:00:00.000Z",
                step: "dotnet-test",
                commit: "c1",
                environment: "laptop",
                run: "2026-12-01T10:00:00.000Z",
                tests: 5,
                error: "connection refused",
            },
        ]);
        expect(collected({ runs: [nearly, green(1)] }).flaky.map((test) => test.test)).toEqual(["a", "b", "c", "d"]);
    });

    it("AC-history-branch-5: raises one item with the count of the pull requests merged since the last garden and since the first one with a record of agent work that have none, their numbers in a list", () => {
        const older = shipped(35, "feature/older", 35);
        const worked = shipped(40, "feature/worked", 41, { workMinutes: 30 });
        const blind = [shipped(41, "feature/cloud", 43), shipped(42, "feature/human", 42)];
        const before = shipped(20, "feature/before", 20);
        const unseenOf = (items: readonly AttentionItem[]) =>
            items.filter((item) => item.kind === "unseen").map((item) => [item.text, item.list]);

        const { now } = collected(gardened(withPulls([before, older, worked, ...blind]), 30));

        expect(unseenOf(now)).toEqual([
            [
                "2 pull requests merged since the garden of 2026-10-10 have no record of agent work, here or on suwgate-history, so the garden sum does not see them",
                ["#42", "#43"],
            ],
        ]);
        expect(unseenOf(collected(gardened(withPulls([before, worked]), 30)).now)).toEqual([]);
        expect(unseenOf(collected(gardened(withPulls([before, older]), 30)).now)).toEqual([]);
    });

    it("AC-dashboard-76, AC-dashboard-12: raises the pull requests since the last garden with agent work and no recorded ship, which the garden sum leaves out", () => {
        const known = shipped(31, "feature/known", 31, { workMinutes: 30, kind: "feature" });
        const counted = shipped(32, "feature/counted", 32, { workMinutes: 30, kind: "feature" });
        const unshipped = shipped(40, "feature/unshipped", 40, { workMinutes: 30, reasons: [] });
        const unrecorded = shipped(41, "feature/no-run", 41, { workMinutes: 30, reasons: [] });
        const items = [known, counted, unshipped, { ...unrecorded, runs: [] }];
        const uncounted = (input: Partial<DashboardInput>) =>
            collected(input)
                .now.filter((item) => item.kind === "uncounted")
                .map((item) => item.list);

        expect(uncounted(gardened(withPulls(items), 30))).toEqual([["#40", "#41"]]);
        expect(uncounted(gardened(withPulls([known, counted]), 30))).toEqual([]);
        expect(uncounted(gardened(withPulls(items), 45))).toEqual([]);
    });

    it("AC-dashboard-79, AC-dashboard-12: names the pull requests since the last garden that do not say what the review found, and counts them in question 7", () => {
        const items = [20, 40, 41].map((day) => shipped(day, `feature/${day}`, day, { workMinutes: 30, kind: "feature" }));
        const silent = [20, 41].map((number) => ({
            number,
            at: items.find((item) => item.pull.number === number)?.pull.mergedAt ?? "",
        }));
        const input = gardened(withPulls(items), 30);
        const since = items[0]?.pull.createdAt ?? null;
        const missing = collected({ ...input, findings: { state: "read", reason: "", since, silent, findings: [] } });

        expect(missing.now.filter((item) => item.kind === "silent").map((item) => [item.text, item.list])).toEqual([
            ["1 of 2 merged pull requests does not say what the review found, so the mistakes of question 7 are too low", ["#41"]],
        ]);
        expect(missing.findings.silent.value).toBe(1);
        expect(collected(input).now.filter((item) => item.kind === "silent")).toEqual([]);
    });

    it("AC-dashboard-77, AC-dashboard-12: says when the page was counted by an older suwgate than master uses", () => {
        expect(collected({ outdated: { running: "0.47.0", main: "0.47.4" } }).now).toEqual([
            {
                kind: "outdated",
                text: "this page was counted by suwgate 0.47.0, but master uses 0.47.4: its numbers follow the older rules",
                fix: "bring this checkout to master, install its packages and run the dashboard again",
            },
        ]);
    });

    it("AC-history-branch-6: says the agent work of that time was recorded under master, and asks for the hooks when none was, also when other branches have work", () => {
        const worked = shipped(40, "feature/worked", 41, { workMinutes: 30 });
        const blind = shipped(41, "feature/blind", 43);
        const onMaster = (event: TimingEvent): TimingEvent => ({ ...event, branch: "master" });
        const fixOf = (input: Partial<DashboardInput>) => collected(input).now.find((item) => item.kind === "unseen")?.fix;
        const misplaced = shipped(41, "feature/blind", 43, { workMinutes: 30 });

        expect(fixOf(gardened(withPulls([worked, { ...misplaced, events: misplaced.events.map(onMaster) }]), 30))).toBe(
            "the agent work of that time was recorded under master, the branch of the folder its session started in, not of the worktree it worked in; the timing hook now records the worktree's branch, so pull requests made from now on are seen, and these stay unseen until the next garden",
        );
        const open = shipped(41, "feature/still-open", 43, { workMinutes: 30 });
        expect(fixOf(gardened(withPulls([worked, blind]), 30))).toBe(
            "no agent work was recorded here in that time: run the suwgate plugin's hooks where pull requests are made; a Claude Code cloud session sends its records to suwgate-history",
        );
        const plain = withPulls([worked, blind]);
        expect(fixOf(gardened({ ...plain, events: [...(plain.events ?? []), ...open.events] }, 30))).toBe(
            "no agent work was recorded here in that time: run the suwgate plugin's hooks where pull requests are made; a Claude Code cloud session sends its records to suwgate-history",
        );
    });

    it("AC-dashboard-25: says in the panel that CI and the pull requests were not read, why and how far the data reaches", () => {
        const { now } = collected({
            ci: { state: "unavailable", syncedTo: "2026-11-28T10:00:00.000Z", reason: "gh is not logged in" },
            pulls: { state: "unavailable", reason: "gh is not logged in", pulls: [] },
        });

        expect(now.map((item) => [item.text, item.fix])).toEqual([
            ["CI runs were not read: gh is not logged in", "the data reaches 2026-11-28: log in with gh and run the dashboard again"],
            ["pull requests were not read: gh is not logged in", "log in with gh and run the dashboard again"],
        ]);
        expect(collected({ ci: { state: "off", syncedTo: null, reason: "" } }).now).toEqual([]);
    });

    it("AC-dashboard-9: says it is time for garden once the PRs since the last garden, each against the first five of its kind and size after it, cost as much more as the garden's own PRs cost", () => {
        const before = many(10, 0, { kind: "feature", lines: 50, workMinutes: 20 });
        const cleaning = [16, 17].map((offset) =>
            shipped(offset, `chore/garden-2026-09-26-${offset}`, offset, { kind: "refactor", lines: 50, workMinutes: 20 }),
        );
        const usual = many(5, 20, { kind: "feature", lines: 50, workMinutes: 20 });
        const dear = (count: number) => many(count, 30, { kind: "feature", lines: 50, workMinutes: 40 });
        const input = (count: number) => withPulls([...before, ...cleaning, ...usual, ...dear(count)]);

        const due = collected(input(2));
        const notYet = collected(input(1));

        expect([due.garden.excessPulls, due.garden.costPulls, due.garden.due, due.garden.gardenPulls]).toEqual([2, 2, true, [16, 17]]);
        expect(due.later.map((item) => [item.kind, item.text, item.fix])).toEqual([
            [
                "garden",
                `time for garden: pull requests cost 2 PRs more than right after the garden of ${day(17).slice(0, 10)}, and that garden cost 2 PRs`,
                "run /suwgate:garden",
            ],
        ]);
        expect([notYet.garden.excessPulls, notYet.garden.due, notYet.later]).toEqual([1, false, []]);
    });

    it("AC-dashboard-9: compares each PR only with PRs of its own environment, so a slower machine adds nothing, and says where each counted PR was made, a record without one being the laptop", () => {
        const before = [
            ...many(5, 0, { kind: "feature", lines: 50, workMinutes: 20 }),
            ...many(5, 5, { kind: "feature", lines: 50, workMinutes: 40, cloud: true }),
        ];
        const cleaning = shipped(12, "chore/garden-2026-09-22", 12, { kind: "refactor", lines: 50, workMinutes: 20 });
        const laptop = shipped(20, "feature/on-laptop", 20, { kind: "feature", lines: 50, workMinutes: 30 });
        const cloud = shipped(21, "feature/in-cloud", 21, { kind: "feature", lines: 50, workMinutes: 40, cloud: true });

        const data = collected(withPulls([...before, cleaning, laptop, cloud]));

        expect(data.garden.excessPulls).toBe(0.5);
        expect(data.garden.countedPulls.map(({ number, environment }) => ({ number, environment }))).toEqual([
            { number: 20, environment: "laptop" },
            { number: 21, environment: "cloud" },
        ]);
    });

    it("AC-dashboard-9: an environment with nothing before the garden compares with its own first five measurements, and has no reference before them", () => {
        const before = many(5, 0, { kind: "feature", lines: 50, workMinutes: 20 });
        const cleaning = shipped(6, "chore/garden-2026-09-16", 6, { kind: "refactor", lines: 50, workMinutes: 20 });
        const cloud = (minutes: number[]) =>
            minutes.map((work, index) =>
                shipped(10 + index, `feature/c${index}`, 10 + index, { kind: "feature", lines: 50, workMinutes: work, cloud: true }),
            );

        const few = collected(withPulls([...before, cleaning, ...cloud([60, 60])]));
        const five = collected(withPulls([...before, cleaning, ...cloud([60, 60, 60, 60, 60, 120])]));

        expect(few.garden.countedPulls.map((pull) => [pull.environment, pull.usualMs, pull.adds])).toEqual([
            ["cloud", null, null],
            ["cloud", null, null],
        ]);
        expect([few.garden.excessPulls, few.garden.due]).toEqual([0, false]);
        expect(five.garden.excessPulls).toBe(1);
    });

    it("AC-dashboard-9: compares a pull request only with pull requests of its own kind, never with another kind's mean", () => {
        const docs = many(5, 0, { kind: "no code", workMinutes: 10 });
        const feature = shipped(10, "feature/first", 10, { kind: "feature", lines: 50, workMinutes: 60 });

        const { garden } = collected(withPulls([...docs, feature]));

        expect(garden.countedPulls.filter((pull) => pull.number === 10).map((pull) => [pull.usualMs, pull.adds])).toEqual([[null, null]]);
        expect([garden.excessPulls, garden.due]).toEqual([0, false]);
    });

    it("AC-dashboard-9: compares a PR with fewer than five PRs nowhere, so it adds nothing, and never borrows a smaller group's mean", () => {
        const before = [
            ...many(3, 0, { kind: "feature", lines: 50, workMinutes: 20 }),
            shipped(5, "feature/one-refactor", 5, { kind: "refactor", lines: 50, workMinutes: 10 }),
        ];
        const cleaning = shipped(8, "chore/garden-2026-09-18", 8, { kind: "refactor", lines: 50, workMinutes: 20 });
        const refactor = shipped(12, "feature/refactor", 12, { kind: "refactor", lines: 50, workMinutes: 40 });

        const { garden } = collected(withPulls([...before, cleaning, refactor]));

        expect(garden.countedPulls.map((pull) => [pull.number, pull.usualMs, pull.adds])).toEqual([[12, null, null]]);
        expect(garden.excessPulls).toBe(0);
    });

    it("AC-dashboard-9: prices the last garden only from work recorded on all its pull requests, and without that counts it as 1 PR", () => {
        const before = many(5, 0, { kind: "feature", lines: 50, workMinutes: 20 });
        const recorded = shipped(8, "chore/garden-2026-09-18", 8, { kind: "refactor", lines: 50, workMinutes: 20 });
        const blind = { number: 9, branch: "chore/garden-2026-09-18-2", createdAt: day(8.5), mergedAt: day(8.6), bugFix: false };
        const after = [20, 20, 20, 20, 20, 60].map((minutes, index) =>
            shipped(20 + index, `feature/a${index}`, 20 + index, { kind: "feature", lines: 50, workMinutes: minutes }),
        );

        const data = collected(withPulls([...before, recorded, ...after], [blind]));
        const priced = collected(withPulls([...before, recorded, ...after]));

        expect([data.garden.costPulls, data.garden.costMeasured, data.garden.excessPulls, data.garden.due]).toEqual([1, false, 2, true]);
        expect(data.later[0]?.text).toContain("that garden's cost was not measured, so a garden counts as 1 PR");
        expect([priced.garden.costPulls, priced.garden.costMeasured, priced.garden.excessPulls, priced.garden.due]).toEqual([
            1,
            true,
            2,
            true,
        ]);
    });

    it("AC-dashboard-9: before the first garden compares with the first measurements and prices the garden at one PR", () => {
        const first = many(5, 0, { kind: "feature", lines: 50, workMinutes: 20 });
        const later = (minutes: number[]) =>
            minutes.map((work, index) =>
                shipped(10 + index, `feature/l${index}`, 10 + index, { kind: "feature", lines: 50, workMinutes: work }),
            );

        const below = collected(withPulls([...first, ...later([30])]));
        const above = collected(withPulls([...first, ...later([30, 50])]));

        expect([below.garden.excessPulls, below.garden.costPulls, below.garden.due]).toEqual([0.5, 1, false]);
        expect([above.garden.excessPulls, above.garden.due]).toEqual([2, true]);
        expect(above.later[0]?.text).toBe(
            "time for garden: pull requests cost 2 PRs more than at the first measurements, and a garden costs 1 PR",
        );
    });

    it("AC-garden-trigger-6: takes the last garden from the newest merged pull request of a chore/garden-* branch, one cleaning per day in its name", () => {
        const work = many(3, 0, { kind: "feature", workMinutes: 20 });
        const cleaning = [
            shipped(10, "chore/garden-2026-09-20", 10, { kind: "refactor", workMinutes: 20 }),
            shipped(11, "chore/garden-2026-09-20-2", 11, { kind: "refactor", workMinutes: 20 }),
        ];
        const notGarden = shipped(12, "feature/garden-page", 12, { kind: "feature", workMinutes: 20 });

        const data = collected(withPulls([...work, ...cleaning, notGarden]));

        expect(data.gardens).toEqual([{ from: cleaning[0]?.pull.mergedAt, at: cleaning[1]?.pull.mergedAt, pulls: [10, 11] }]);
        expect(data.garden.since).toBe(cleaning[1]?.pull.mergedAt);
        expect(data.garden.countedPulls.map((pull) => [pull.number, pull.environment])).toEqual([[12, "laptop"]]);
    });

    it("AC-garden-trigger-7: gives the extra cost that called the last cleaning and the work its pull requests used so far", () => {
        const usual = [...many(5, 0, { kind: "refactor", workMinutes: 20 }), ...many(5, 5, { kind: "feature", workMinutes: 20 })];
        const dear = shipped(10, "feature/dear", 10, { kind: "feature", workMinutes: 60 });
        const cleaningPull = (offset: number, branch: string) => shipped(offset, branch, offset, { kind: "refactor", workMinutes: 20 });
        const first = cleaningPull(12, "chore/garden-2026-09-20");
        const second = cleaningPull(13, "chore/garden-2026-09-20-2");

        const calling = collected(withPulls([...usual, dear]));
        const halfway = collected(withPulls([...usual, dear, first]));
        const done = collected(withPulls([...usual, dear, first, second]));

        expect([calling.garden.excessPulls, calling.garden.due]).toEqual([2, true]);
        expect([halfway.garden.calledByPulls, halfway.garden.costPulls, halfway.garden.gardenPulls]).toEqual([2, 1, [12]]);
        expect([done.garden.calledByPulls, done.garden.costPulls, done.garden.gardenPulls]).toEqual([2, 2, [12, 13]]);
    });

    it("AC-dashboard-73: raises a red CI run with no test named that went green on a later run of the same commit, with the minutes it cost, and leaves out one followed by another commit", () => {
        const ci = (at: string, commit: string, verdict: "green" | "red", seconds = 420) =>
            run({
                at,
                mode: "full",
                ci: true,
                commit,
                branch: "feature/ci",
                verdict,
                seconds,
                run: `https://ci/${at}`,
                steps:
                    verdict === "red"
                        ? [
                              { id: "e2e", verdict: "fail", seconds: 400 },
                              { id: "criteria-ran", verdict: "fail", seconds: 0 },
                          ]
                        : [{ id: "e2e", verdict: "pass", seconds: 400 }],
            });
        const runs = [
            ci("2026-12-01T11:18:00.000Z", "aaaaaaaaaa", "red"),
            ci("2026-12-01T11:24:00.000Z", "bbbbbbbbbb", "red", 450),
            ci("2026-12-01T11:33:00.000Z", "bbbbbbbbbb", "green"),
            ci("2026-12-01T11:37:00.000Z", "cccccccccc", "green"),
        ];

        const data = collected({ runs });

        expect(data.now).toEqual([
            {
                kind: "flaky",
                text: "1 red CI run in the period went green on a run of the same commit with no test named: 8 min of CI lost",
                fix: "read the log of the failed step in each run and make that step deterministic",
                list: ["1 Dec · e2e · bbbbbbb · 8 min · https://ci/2026-12-01T11:24:00.000Z"],
            },
        ]);
        expect(data.flakyRuns.map((one) => one.commit)).toEqual(["bbbbbbbbbb"]);
    });

    it("AC-dashboard-74, AC-dashboard-12: raises in Now every open pull request with a PR proof and green CI, longest waiting first, with how long it waits", () => {
        const open = [
            { number: 152, branch: "feature/a", proof: true, green: true, checkedAt: "2026-12-01T16:40:00.000Z" },
            { number: 138, branch: "feature/b", proof: true, green: true, checkedAt: "2026-11-30T19:40:00.000Z" },
            { number: 140, branch: "feature/c", proof: false, green: true, checkedAt: "2026-11-30T19:40:00.000Z" },
            { number: 141, branch: "feature/d", proof: true, green: false, checkedAt: "2026-11-30T19:40:00.000Z" },
        ];

        expect(collected({ open }).now).toEqual([
            {
                kind: "waiting",
                text: "2 pull requests wait for your yes on their PR proof, with green CI",
                fix: "read each proof and say yes, or what to change",
                list: ["#138 · waits 39 h", "#152 · waits 18 h"],
            },
        ]);
    });

    it("AC-dashboard-75, AC-dashboard-12: keeps in mind every branch and worktree of a merged pull request and every branch with commits and no pull request, each with its age, never the main checkout", () => {
        const merged: MergedPull = {
            number: 9,
            branch: "feature/done",
            createdAt: "2026-11-20T09:00:00.000Z",
            mergedAt: "2026-11-25T10:40:00.000Z",
            bugFix: false,
        };
        const reused: MergedPull = { ...merged, number: 8, branch: "feature/reused" };
        const branches = [
            { name: "master", remote: false, lastCommit: "2026-12-02T09:00:00.000Z", ahead: 0 },
            { name: "feature/done", remote: false, lastCommit: "2026-11-25T09:00:00.000Z", ahead: 2 },
            { name: "feature/done", remote: true, lastCommit: "2026-11-25T09:00:00.000Z", ahead: 0 },
            { name: "feature/reused", remote: false, lastCommit: "2026-11-30T09:00:00.000Z", ahead: 1 },
            { name: "feature/idea", remote: false, lastCommit: "2026-11-28T10:40:00.000Z", ahead: 3 },
            { name: "feature/open", remote: false, lastCommit: "2026-11-28T10:40:00.000Z", ahead: 3 },
            { name: "feature/empty", remote: false, lastCommit: "2026-11-28T10:40:00.000Z", ahead: 0 },
        ];
        const worktrees = [
            { path: "/repo", branch: "feature/done", main: true },
            { path: "/wt/done", branch: "feature/done", main: false },
            { path: "/wt/idea", branch: "feature/idea", main: false },
        ];
        const open = [{ number: 12, branch: "feature/open", proof: false, green: false, checkedAt: null }];

        const data = collected({ branches, worktrees, open, pulls: { state: "read", reason: "", pulls: [merged, reused] } });

        expect(data.later).toEqual([
            {
                kind: "leftover",
                text: "3 branches and worktrees of merged pull requests still exist",
                fix: "delete them: git fetch --prune origin, git worktree remove <path>, git branch -d <branch>",
                list: [
                    "branch feature/done · #9 merged 7 d ago",
                    "origin/feature/done · #9 merged 7 d ago",
                    "worktree /wt/done · #9 merged 7 d ago",
                ],
            },
            {
                kind: "leftover",
                text: "1 branch with commits not on master and no pull request",
                fix: "open its pull request, or delete it",
                list: ["branch feature/idea · last commit 4 d ago"],
            },
        ]);
    });

    it("AC-dashboard-51: sizes by three equal thirds of the measured PRs", () => {
        const sizes = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150];
        const refactors = sizes.map((lines, index) =>
            shipped(index, `feature/r${index}`, index, { kind: "refactor", lines, workMinutes: 10 }),
        );

        expect(collected(withPulls(refactors)).cost.sizes).toEqual({ small: 50, medium: 100, measured: 15 });
    });
});

describe("question 1, the cost of a change", () => {
    it("AC-dashboard-37: gives the median agent work and rounds of each kind and size with five pull requests, and only names the smaller ones", () => {
        const features = many(5, 0, { kind: "feature", lines: 40, workMinutes: 30, reasons: ["first", "review", "main"] });
        const fixes = many(4, 10, { kind: "bug fix", lines: 40, workMinutes: 10 });

        const { cost } = collected(withPulls([...features, ...fixes]));

        expect(cost.rows.map((row) => [row.kind, row.size, row.pulls, row.work.value, row.rounds.value])).toEqual([
            ["feature", "small", 5, 30, 3],
        ]);
        expect(cost.fewer).toEqual([{ kind: "bug fix", size: "small", pulls: 4 }]);
    });

    it("AC-dashboard-37: counts agent work without the waits for your yes and without the time between a turn and your next message", () => {
        const pull = shipped(0, "feature/w", 1, { kind: "feature", workMinutes: 30, stops: [{ command: "git push" }] });

        const { cost } = collected(withPulls([pull]));

        expect(cost.pulls[0]?.workMs).toBe(60_000);
    });

    it("AC-dashboard-51: sizes a pull request by the thirds of every pull request with its lines, with no window", () => {
        const first = [10, 20, 30, 40, 50, 60].map((lines, index) =>
            shipped(index, `feature/a${index}`, index, { kind: "feature", lines }),
        );
        const later = [500, 900, 1000].map((lines, index) =>
            shipped(20 + index, `feature/b${index}`, 20 + index, { kind: "feature", lines }),
        );
        const docs = shipped(30, "feature/docs", 30, { kind: "no code", lines: 0 });

        const data = collected(gardened(withPulls([...first, ...later, docs]), 10));

        expect(data.cost.sizes).toEqual({ small: 30, medium: 60, measured: 9 });
        expect(data.cost.pulls.map((pull) => [pull.lines, pull.size])).toEqual([
            [10, "small"],
            [20, "small"],
            [30, "small"],
            [40, "medium"],
            [50, "medium"],
            [60, "medium"],
            [500, "large"],
            [900, "large"],
            [1000, "large"],
            [0, null],
        ]);
    });

    it("AC-dashboard-51: takes the kind and lines only from a ship of suwgate 0.40.4 on, which counted the diff from the current master", () => {
        const stale = shipped(0, "feature/stale", 1, { kind: "refactor", lines: 69, version: "0.40.3" });
        const fresh = shipped(1, "feature/fresh", 2, { kind: "refactor", lines: 12, version: "0.40.4" });

        const { cost } = collected(withPulls([stale, fresh]));

        expect(cost.pulls.map((pull) => [pull.number, pull.kind, pull.lines])).toEqual([
            [1, null, null],
            [2, "refactor", 12],
        ]);
    });

    it("AC-dashboard-51: is a bug fix from a fix/ branch, a description that says bug fix, or a test red before, but a new or changed criterion wins", () => {
        const fromBranch = shipped(0, "fix/race", 1, { kind: "refactor", lines: 5 });
        const fromDescription = shipped(1, "feature/a", 2, { kind: "no code", lines: 0 });
        const oldShip = shipped(2, "fix/old", 3, { kind: "refactor", lines: 5, version: "0.39.0" });
        const feature = shipped(3, "fix/b", 4, { kind: "feature", lines: 5 });
        const recorded = shipped(4, "feature/c", 5, { kind: "bug fix", lines: 5 });
        const plain = shipped(5, "feature/d", 6, { kind: "refactor", lines: 5 });

        const { cost } = collected(
            withPulls([
                fromBranch,
                { ...fromDescription, pull: { ...fromDescription.pull, bugFix: true } },
                oldShip,
                feature,
                recorded,
                plain,
            ]),
        );

        expect(cost.pulls.map((pull) => [pull.number, pull.kind])).toEqual([
            [1, "bug fix"],
            [2, "bug fix"],
            [3, "bug fix"],
            [4, "feature"],
            [5, "bug fix"],
            [6, "refactor"],
        ]);
    });

    it("AC-dashboard-51: gives no size to a bug fix without product code, and leaves it out of the thirds", () => {
        const sized = [10, 20, 30, 40, 50, 60].map((lines, index) =>
            shipped(index, `feature/a${index}`, index, { kind: "feature", lines }),
        );
        const docsFix = shipped(10, "fix/docs", 10, { kind: "no code", lines: 0 });

        const { cost } = collected(withPulls([...sized, docsFix]));

        expect(cost.sizes).toEqual({ small: 20, medium: 40, measured: 6 });
        expect(cost.pulls.at(-1)).toMatchObject({ kind: "bug fix", size: null });
    });

    it("AC-dashboard-38: has a point a day from the fifth pull request on, each the median of the last five up to that day, with no gap", () => {
        const pulls = [10, 20, 30, 40, 50, 60].map((minutes, index) =>
            shipped(index * 2, `feature/m${index}`, index, { kind: "feature", workMinutes: minutes }),
        );

        const [row] = collected(withPulls(pulls)).cost.rows;
        const points = row?.work.trend.points ?? [];

        expect(points[0]).toEqual({ at: day(8).slice(0, 10) + "T00:00:00.000Z", value: 30 });
        expect(points[1]?.value).toBe(30);
        expect(points[2]?.value).toBe(40);
        expect(points.every((point, index) => index === 0 || Date.parse(point.at) - Date.parse(points[index - 1]?.at ?? "") === DAY)).toBe(
            true,
        );
    });
});

describe("question 2, where the agent's time goes", () => {
    const timedRuns = (items: readonly Shipped[], shipSeconds: number): RunRecord[] =>
        items.flatMap((item) => item.runs.map((one) => (one.mode === "ship" ? { ...one, seconds: shipSeconds } : one)));

    it("AC-dashboard-40: gives the median minutes of each kind of work per merged pull request, from the most, the gate and CI from the runs of its branch", () => {
        const pulls = many(5, 0, {
            kind: "feature",
            workMinutes: 60,
            kinds: [
                { step: "gate: suwgate ship", minutes: 20 },
                { step: "ci: wait", minutes: 10 },
                { step: "pull request: open", minutes: 1 },
            ],
        });

        const { work } = collected({
            ...withPulls(pulls),
            runs: timedRuns(pulls, 13 * 60),
            ciWaits: pulls.map((item) => ciWait(item, 20, 12)),
        });

        expect(work.map((row) => [row.kind, row.minutes.value])).toEqual([
            ["own work", 29],
            ["gate", 13],
            ["ci", 8],
            ["pull request and proof", 1],
            ["review", 0],
            ["commit and push", 0],
        ]);
    });

    it("AC-dashboard-40: gives no time of CI from the timing hook when the branch has no CI run", () => {
        const pulls = many(5, 0, { kind: "feature", workMinutes: 60, kinds: [{ step: "ci: wait", minutes: 10 }] });

        const { work } = collected(withPulls(pulls));

        expect(work.map((row) => row.kind)).not.toContain("ci");
    });

    it("AC-dashboard-40: leaves the queue for a machine out of CI, and has no value when the jobs of a run are not known", () => {
        const pulls = many(5, 0, { kind: "feature" });
        const ofCi = (jobs: (item: Shipped) => Partial<CiWait>) =>
            collected({ ...withPulls(pulls), ciWaits: pulls.map((item) => ciWait(item, 60, 20, jobs(item))) }).work.find(
                (row) => row.kind === "ci",
            )?.minutes.value;

        const unread = (item: Shipped): CiWait => {
            const { jobs: _jobs, ...wait } = ciWait(item, 60, 20);
            return wait;
        };
        const ran = (item: Shipped) => [ciWait(item, 58, 57), ciWait(item, 40, 25)].flatMap((wait) => wait.jobs ?? []);

        expect(ofCi((item) => ({ jobs: ran(item) }))).toBe(16);
        expect(collected({ ...withPulls(pulls), ciWaits: pulls.map(unread) }).work.map((row) => row.kind)).not.toContain("ci");
    });

    it("AC-dashboard-40: counts the jobs of CI at once in time once, and nothing after the merge", () => {
        const pulls = many(5, 0, { kind: "feature" });
        const ciWaits = pulls.flatMap((item) => [ciWait(item, 60, 40), ciWait(item, 50, 35), ciWait(item, 10, -5)]);

        const { work } = collected({ ...withPulls(pulls), ciWaits });

        expect(work.find((row) => row.kind === "ci")?.minutes.value).toBe(35);
    });

    it("AC-dashboard-40: has no time of the pull request and its proof, not 0, when nobody recorded how the pull request was opened", () => {
        const pulls = many(5, 0, { kind: "feature", workMinutes: 60, kinds: [{ step: "git: push", minutes: 1 }] });

        const { work } = collected(withPulls(pulls));

        expect(work.map((row) => row.kind)).toEqual(["own work", "commit and push", "gate", "review"]);
    });

    it("AC-dashboard-40: gives the gate and CI of a pull request whose branch the timing hook never recorded", () => {
        const pulls = many(5, 0, { kind: "feature" });

        const { work } = collected({
            ...withPulls(pulls),
            runs: timedRuns(pulls, 13 * 60),
            ciWaits: pulls.map((item) => ciWait(item, 20, 12)),
        });

        expect(work.map((row) => [row.kind, row.minutes.value])).toEqual([
            ["gate", 13],
            ["ci", 8],
        ]);
    });
});

describe("question 3, why ship runs again", () => {
    const between = (item: Shipped, round: number): string => new Date(Date.parse(item.runs[round + 1]?.at ?? "") + 30_000).toISOString();
    const reasonsOf = (item: Shipped, more: Partial<DashboardInput> = {}) => {
        const input = withPulls([item]);
        const { cost } = collected({ ...input, ...more, events: [...(input.events ?? []), ...(more.events ?? [])] });
        return Object.fromEntries(Object.entries(cost.pulls[0]?.rounds ?? {}).filter(([reason, count]) => reason !== "first" && count > 0));
    };
    const event = (item: Shipped, round: number, more: Partial<TimingEvent>): TimingEvent => ({
        at: between(item, round),
        event: "PostToolUse",
        session: "s",
        branch: item.pull.branch,
        ...more,
    });
    const redCi = (item: Shipped, round: number, more: Partial<CiWait> = {}): CiWait => ({
        ...ciWait(item, 0, 0),
        run: 7,
        commit: "red",
        from: item.runs[round + 1]?.at ?? "",
        to: between(item, round),
        conclusion: "failure",
        ...more,
    });

    it("AC-dashboard-41: gives the mean rounds of each reason per merged pull request, every reason but the first", () => {
        const pulls = [...many(3, 0, { reasons: ["first", "main", "main", "change"] }), ...many(2, 5, { reasons: ["first"] })];

        const { rounds } = collected({ ...withPulls(pulls), ciWaits: pulls.map((item) => ciWait(item, 20, 12)) });

        expect(rounds.rows.map((row) => [row.reason, row.rounds.value])).toEqual([
            ["ship", 0],
            ["flaky", 0],
            ["ci", 0],
            ["review", 0],
            ["proof", 0],
            ["main", 1.2],
            ["change", 0.6],
        ]);
    });

    it("AC-dashboard-41: takes the reason of a round from what the records show since the round before, a red CI before a merge of the main branch", () => {
        const item = shipped(0, "feature/a", 1, { reasons: ["first", "main"] });
        const reviewed = event(item, 0, { event: "SubagentStart", agent: "r", agentType: "suwagent:reviewer" });
        const proof = event(item, 0, { skill: "suwagent:pr-proof" });

        expect(reasonsOf(item)).toEqual({ main: 1 });
        expect(collected(withPulls([item])).cost.pulls[0]?.rounds).not.toHaveProperty("ci");
        expect(reasonsOf(item, { ciWaits: [redCi(item, 0)], events: [reviewed] })).toEqual({ ci: 1 });
        expect(reasonsOf(item, { events: [reviewed, proof], ciWaits: [ciWait(item, 20, 12)] })).toEqual({ review: 1 });
        expect(reasonsOf(item, { events: [proof], ciWaits: [ciWait(item, 20, 12)] })).toEqual({ proof: 1 });
        const afterRed = shipped(0, "feature/a", 1, { reasons: ["first", "main"], red: ["lint"] });
        expect(reasonsOf(afterRed, { ciWaits: [redCi(afterRed, 0)] })).toEqual({ ship: 1 });
    });

    it("AC-dashboard-41: calls a red CI flaky when its commit went green on a later run or every failed test passed on rerun", () => {
        const item = shipped(0, "feature/a", 1, { reasons: ["first", "change"] });
        const record = (passedOnRerun: string[]) =>
            run({
                at: between(item, 0),
                ci: true,
                mode: "full",
                verdict: "red",
                branch: item.pull.branch,
                run: "https://github.com/owner/repo/actions/runs/7",
                steps: [{ id: "unit-tests", verdict: "fail", seconds: 3, failed: ["a", "b"], passedOnRerun }],
            });
        const green = ciWait(item, 20, 12, { commit: "red" });

        expect(reasonsOf(item, { ciWaits: [redCi(item, 0), green] })).toEqual({ flaky: 1 });
        expect(reasonsOf(item, { ciWaits: [redCi(item, 0), { ...green, workflow: 2 }] })).toEqual({ ci: 1 });
        expect(reasonsOf(item, { ciWaits: [redCi(item, 0)], runs: [...item.runs, record(["a", "b"])] })).toEqual({ flaky: 1 });
        expect(reasonsOf(item, { ciWaits: [redCi(item, 0)], runs: [...item.runs, record(["a"])] })).toEqual({ ci: 1 });
        expect(reasonsOf(item, { ciWaits: [redCi(item, 0, { conclusion: "cancelled" })] })).toEqual({ change: 1 });
    });

    it("AC-dashboard-41: counts from the first ship that recorded a reason, says how many it left out and how many later ones have none", () => {
        const old = shipped(0, "feature/old", 1, { reasons: [undefined, undefined] });
        const late = shipped(5, "feature/late", 2, { reasons: ["first", undefined] });
        const counted = shipped(6, "feature/ok", 3, { reasons: ["first"] });

        const { rounds } = collected(withPulls([old, late, counted]));

        expect([rounds.since, rounds.leftOut, rounds.withoutReason]).toEqual([late.runs[1]?.at, 2, 1]);
    });

    it("AC-dashboard-41: names only the step that failed itself, not one marked failed in 0 s because a step it needs failed", () => {
        const pulls = many(5, 0, { reasons: ["first", "ship"], red: ["dotnet-test"] }).map((item) => ({
            ...item,
            runs: item.runs.map((one) =>
                one.verdict === "red"
                    ? {
                          ...one,
                          steps: [
                              { id: "dotnet-test", verdict: "fail" as const, seconds: 30 },
                              { id: "api-contract", verdict: "fail" as const, seconds: 0 },
                              { id: "api-version", verdict: "fail" as const, seconds: 0 },
                          ],
                      }
                    : one,
            ),
        }));

        const { rounds } = collected(withPulls(pulls));

        expect(rounds.redSteps.map((step) => step.step)).toEqual(["dotnet-test"]);
    });

    it("AC-dashboard-41: gives each step that made ship red with its rounds per pull request and its fix", () => {
        const pulls = many(5, 0, { reasons: ["first", "ship", "ship"], red: ["format", "unit-tests"] });

        const { rounds } = collected(withPulls(pulls));

        expect(rounds.redSteps.map((step) => [step.step, step.rounds.value, step.fix])).toEqual([
            ["format", 1, "hook fixes before commit"],
            ["unit-tests", 1, "garden: impossible earlier"],
        ]);
    });
});

describe("question 4, waiting for you", () => {
    it("AC-dashboard-42: gives the stops of each kind per merged pull request and one fix from the record and the ask rules", () => {
        const stops = [
            { command: "git push" },
            { command: "gh pr merge", ruleOffered: true },
            { command: "cd + git log" },
            { command: "rm" },
            { tool: "WebFetch", ruleOffered: true },
        ];
        const pulls = many(5, 0, { workMinutes: 30, stops });

        const { asked } = collected({ ...withPulls(pulls), askRules: ["Bash(git push:*)", "WebFetch"] });

        expect(asked.rows.map((row) => [row.asked, row.stops.value, row.fix])).toEqual([
            ["cd + git log", 1, "split"],
            ["gh pr merge", 1, "allow rule"],
            ["git push", 1, "your yes"],
            ["rm", 1, "your yes"],
            ["WebFetch", 1, "your yes"],
        ]);
    });

    it("AC-dashboard-42: counts every whole stop of the period by what was asked, also off the branch of a merged pull request, and leaves out one without the whole record", () => {
        const pulls = many(5, 0, { workMinutes: 30, stops: [{ command: "git push" }] });
        const stray = [
            { at: day(1), event: "PermissionRequest", session: "x", tool: "Bash" },
            { at: day(1), event: "PermissionRequest", session: "x", tool: "Bash", command: "ls", branch: "master" },
            { at: day(2), event: "PermissionRequest", session: "x", tool: "Bash", command: "git push", branch: "master" },
        ];

        const { asked } = collected({ ...withPulls(pulls), events: [...(withPulls(pulls).events ?? []), ...stray] });

        expect(asked.rows.map((row) => [row.asked, row.inPeriod, row.stops.value, row.fix])).toEqual([
            ["git push", 6, 1, "your yes"],
            ["ls", 1, 0, "your yes"],
        ]);
        expect(asked.leftOut).toBe(1);
    });
});

describe("question 5, runs at once", () => {
    it("AC-dashboard-43: compares the slowest test step only with the same work alone, the same mode and number of tests, and gives the work runs at once do together", () => {
        const at = (dayOffset: number, minute: number) => new Date(START + dayOffset * DAY + minute * 60_000).toISOString();
        const e2e = (seconds: number, tests: number) => [{ id: "e2e", verdict: "pass" as const, seconds, tests }];
        const alone = [
            ...Array.from({ length: 5 }, (_, index) => run({ at: at(index, 0), mode: "ship", seconds: 60, steps: e2e(20, 1) })),
            ...Array.from({ length: 5 }, (_, index) => run({ at: at(10 + index, 0), mode: "full", seconds: 60, steps: e2e(53, 150) })),
        ];
        const pairs = Array.from({ length: 5 }, (_, index) => [
            run({ at: at(20 + index, 0), mode: "full", seconds: 60, steps: e2e(60, 150) }),
            run({ at: at(20 + index, 0), mode: "full", seconds: 60, branch: "feature/y", steps: e2e(60, 150) }),
        ]).flat();
        const uncounted = Array.from({ length: 5 }, (_, index) =>
            run({ at: at(30 + index, 0), seconds: 60, steps: [{ id: "e2e", verdict: "pass", seconds: 500 }] }),
        );

        const { parallel } = collected({ runs: [...alone, ...pairs, ...uncounted] });

        expect(parallel.step).toBe("e2e");
        expect(
            parallel.rows.map((row) => [
                row.level,
                row.slower === null ? null : Number(row.slower.toFixed(2)),
                row.work === null ? null : Number(row.work.toFixed(2)),
            ]),
        ).toEqual([
            ["1", 1, 1],
            ["2", 1.13, 1.77],
            ["3", null, null],
            ["4 or more", null, null],
        ]);
    });

    it("AC-dashboard-43: gives no number of runs at once when no work has five runs alone, so it never compares a whole suite with one test", () => {
        const at = (dayOffset: number, minute: number) => new Date(START + dayOffset * DAY + minute * 60_000).toISOString();
        const runs = [
            ...Array.from({ length: 5 }, (_, index) =>
                run({ at: at(index, 0), mode: "ship", seconds: 60, steps: [{ id: "e2e", verdict: "pass", seconds: 20, tests: 1 }] }),
            ),
            ...Array.from({ length: 5 }, (_, index) => [
                run({
                    at: at(20 + index, 0),
                    mode: "full",
                    seconds: 120,
                    steps: [{ id: "e2e", verdict: "pass", seconds: 120, tests: 150 }],
                }),
                run({
                    at: at(20 + index, 0),
                    mode: "full",
                    seconds: 120,
                    branch: "feature/y",
                    steps: [{ id: "e2e", verdict: "pass", seconds: 120, tests: 150 }],
                }),
            ]).flat(),
        ];

        const { parallel } = collected({ runs });

        expect(parallel).toEqual({ step: null, rows: [] });
    });

    it("AC-dashboard-43: counts only runs of one machine as at once, and leaves out a cloud run that does not say which machine it ran on", () => {
        const at = (dayOffset: number) => new Date(START + dayOffset * DAY).toISOString();
        const suite = (dayOffset: number, seconds: number, more: Partial<RunRecord>) =>
            run({ at: at(dayOffset), mode: "full", seconds, steps: [{ id: "e2e", verdict: "pass", seconds, tests: 150 }], ...more });
        const five = (from: number, build: (dayOffset: number) => RunRecord[]) =>
            Array.from({ length: 5 }, (_, index) => build(from + index)).flat();
        const alone = five(0, (when) => [suite(when, 50, {})]);
        const pairs = (a: Partial<RunRecord>, b: Partial<RunRecord>) =>
            collected({ runs: [...alone, ...five(20, (when) => [suite(when, 100, a), suite(when, 100, b)])] }).parallel.rows[1]?.runs;

        expect(pairs({}, {})).toBe(10);
        expect(pairs({ cloud: true, machine: "a" }, { cloud: true, machine: "a" })).toBe(10);
        expect(pairs({ cloud: true, machine: "a" }, { cloud: true, machine: "b" })).toBeUndefined();
        expect(pairs({}, { cloud: true, machine: "a" })).toBeUndefined();
        expect(pairs({ cloud: true }, { cloud: true })).toBeUndefined();
    });
});

describe("question 6, the structure of the code", () => {
    it("AC-dashboard-48: gives the reach and the largest tangle of each part, a point a day from the last full gate of the day on master", () => {
        const measured = (at: string, reach: number, tangle: string[]) =>
            run({ at, mode: "full", branch: "master", structure: [{ profile: "web", files: 10, reach, tangle, worst: [] }] });
        const runs = [
            measured("2026-11-01T08:00:00.000Z", 0.1, []),
            measured("2026-11-01T18:00:00.000Z", 0.2, ["a.ts", "b.ts"]),
            measured("2026-11-02T08:00:00.000Z", 0.25, ["a.ts", "b.ts", "c.ts"]),
            run({
                at: "2026-11-03T08:00:00.000Z",
                mode: "full",
                branch: "feature/x",
                structure: [{ profile: "web", files: 10, reach: 0.9, tangle: [], worst: [] }],
            }),
        ];

        const [part] = collected({ runs }).structure;

        expect(part?.reach.trend.points).toEqual([
            { at: "2026-11-01T00:00:00.000Z", value: 20 },
            { at: "2026-11-02T00:00:00.000Z", value: 25 },
        ]);
        expect([part?.reach.value, part?.tangle.value, part?.tangle.change]).toEqual([25, 3, 1]);
    });

    it("AC-dashboard-48: takes the days before the first measurement on master from master's history, for the reach, the tangle and the hidden coupling", () => {
        const dayStart = (offset: number) => `${day(offset).slice(0, 10)}T00:00:00.000Z`;
        const files = (edges: Record<string, string[]>) => new Map(Object.entries(edges));
        const past = (offset: number, reach: number, graph: Map<string, string[]>) => ({
            at: dayStart(offset),
            parts: [{ profile: "web" as const, files: graph.size, reach, tangle: ["c.ts", "d.ts"], graph }],
        });
        const linked = files({ "c.ts": ["d.ts"], "d.ts": [], "busy.ts": [] });
        const apart = files({ "c.ts": [], "d.ts": [], "busy.ts": [] });
        const commits = [
            { at: day(0.5), files: ["c.ts", "d.ts", "busy.ts"] },
            ...Array.from({ length: 3 }, (_, index) => ({ at: day(1 + index / 10), files: ["c.ts", "d.ts"] })),
            ...Array.from({ length: 10 }, (_, index) => ({ at: day(1.5 + index / 100), files: ["busy.ts"] })),
        ];
        const runs = [
            run({
                at: day(3),
                mode: "full",
                branch: "master",
                structure: [{ profile: "web", files: 3, reach: 0.25, tangle: [], worst: [] }],
            }),
        ];

        const [part] = collected({
            runs,
            code: [{ profile: "web", graph: apart }],
            past: [past(1, 0.75, linked), past(2, 0.5, linked)],
            commits,
        }).structure;

        expect(part?.reach.trend.points).toEqual([
            { at: dayStart(1), value: 75 },
            { at: dayStart(2), value: 50 },
            { at: dayStart(3), value: 25 },
        ]);
        expect(part?.tangle.trend.points.map((point) => point.value)).toEqual([2, 2, 0]);
        const coupling = (offset: number) => part?.coupling.trend.points.find((point) => point.at === dayStart(offset))?.value;
        expect([coupling(2), coupling(3)]).toEqual([0, 1]);
    });

    it("AC-dashboard-58: counts the pairs changed together on master more often than chance allows that do not reach each other, not counting the commit that creates a file, with no restart at a garden", () => {
        const apart = new Map([
            ["a.ts", ["b.ts"]],
            ["b.ts", []],
            ["c.ts", []],
            ["d.ts", []],
            ["busy.ts", []],
            ["e.ts", []],
            ["f.ts", []],
        ]);
        const linked = new Map([...apart, ["c.ts", ["d.ts"]]]);
        const times = (count: number, from: number, files: string[]) =>
            Array.from({ length: count }, (_, index) => ({ at: day(from + index / 10), files }));
        const before = [
            ...times(1, 0.5, ["a.ts", "b.ts", "c.ts", "d.ts", "busy.ts"]),
            ...times(3, 1, ["c.ts", "d.ts"]),
            ...times(3, 2, ["a.ts", "b.ts"]),
            ...times(10, 3, ["busy.ts"]),
            ...times(2, 4, ["e.ts", "f.ts"]),
        ];
        const coupling = (graph: Map<string, string[]>, after: { at: string; files: string[] }[]) =>
            collected(gardened({ code: [{ profile: "web", graph }], commits: [...before, ...after] }, 10)).structure[0];
        const onDay = (part: ReturnType<typeof coupling>, offset: number) =>
            part?.coupling.trend.points.find((point) => point.at.startsWith(day(offset).slice(0, 10)))?.value;

        const kept = coupling(apart, times(1, 11, ["busy.ts"]));
        const changedApart = coupling(apart, times(6, 11, ["c.ts"]));

        expect(kept?.pairs).toEqual([{ files: ["c.ts", "d.ts"], commits: 3 }]);
        expect([onDay(kept, 9), onDay(kept, 12), kept?.coupling.value, kept?.coupling.change]).toEqual([1, 1, 1, 0]);
        expect(coupling(linked, times(1, 11, ["busy.ts"]))?.coupling.value).toBe(0);
        expect(coupling(new Map([...apart].filter(([file]) => file !== "d.ts")), times(1, 11, ["busy.ts"]))?.coupling.value).toBe(0);
        expect([onDay(changedApart, 9), changedApart?.coupling.value]).toEqual([1, 0]);
    });

    it("AC-dashboard-49: lists the files changed since the last garden by commits times reach, each with its tangle and its hidden coupling", () => {
        const graph = new Map([
            ["core.ts", []],
            ["a.ts", ["core.ts", "b.ts"]],
            ["b.ts", ["a.ts"]],
            ["leaf.ts", []],
        ]);
        const commits = [
            { at: day(0.5), files: ["core.ts", "a.ts", "b.ts", "leaf.ts"] },
            { at: day(1), files: ["leaf.ts", "leaf.ts"] },
            ...Array.from({ length: 10 }, (_, index) => ({ at: day(2 + index / 10), files: ["core.ts"] })),
            ...Array.from({ length: 10 }, (_, index) => ({ at: day(20 + index / 10), files: ["core.ts"] })),
            ...Array.from({ length: 3 }, (_, index) => ({ at: day(21 + index), files: ["leaf.ts", "a.ts"] })),
        ];

        const [part] = collected(gardened({ code: [{ profile: "web", graph }], commits }, 10)).structure;

        expect(part?.worst).toEqual([
            { file: "core.ts", changes: 10, reach: 3, tangledWith: [], coupledWith: [] },
            { file: "a.ts", changes: 3, reach: 2, tangledWith: ["b.ts"], coupledWith: ["leaf.ts"] },
            { file: "leaf.ts", changes: 3, reach: 1, tangledWith: [], coupledWith: ["a.ts"] },
        ]);
    });
});

describe("question 7, mistakes", () => {
    const finding = (kind: string, pull: number, offset: number): ReviewFinding => ({
        kind,
        severity: "minor",
        guard: "a test",
        text: "x",
        location: null,
        pull,
        mergedAt: day(offset),
        fixed: true,
        why: null,
    });

    it("AC-dashboard-54: has a row for every kind with a finding since the first record, counted since the last garden, with its change against the cycle before", () => {
        const found = [finding("weak test", 1, 1), finding("weak test", 2, 12), finding("weak test", 3, 13), finding("loose type", 4, 2)];

        const { findings } = collected(
            gardened({ findings: { state: "read", reason: "", since: day(0), silent: [], findings: found } }, 10),
        );

        expect(findings.caught.map((row) => [row.kind, row.count.value, row.count.change])).toEqual([
            ["weak test", 2, 1],
            ["loose type", 0, -1],
        ]);
    });

    it("AC-dashboard-57: lists every finding of other with its pull request and guard", () => {
        const found = [finding("other", 7, 1), finding("weak test", 8, 1)];

        const { findings } = collected({ findings: { state: "read", reason: "", since: day(0), silent: [], findings: found } });

        expect(findings.caught.find((row) => row.kind === "other")?.findings.map((one) => [one.pull, one.guard])).toEqual([[7, "a test"]]);
        expect(findings.caught.find((row) => row.kind === "weak test")?.findings).toEqual([]);
    });

    it("AC-dashboard-60: counts a finding left without a change as review noise, not as caught, and lists it with its reason when the noise breaks its trend", () => {
        const steady = many(12, 0, { kind: "feature" });
        const after = many(5, 40, { kind: "feature" });
        const left = (pull: number, offset: number): ReviewFinding => ({
            ...finding("weak test", pull, offset),
            fixed: false,
            why: "out of scope",
        });
        const found = [finding("weak test", 1, 1), left(3, 3), left(7, 7), ...after.map((one) => left(one.pull.number, one.pull.number))];

        const { findings, breakouts } = collected(
            gardened(
                {
                    ...withPulls([...steady, ...after]),
                    findings: { state: "read", reason: "", since: day(0), silent: [], findings: found },
                },
                30,
            ),
        );

        expect(findings.caught.map((row) => [row.kind, row.count.value])).toEqual([["weak test", 0]]);
        expect(findings.noise.value).toBe(5);
        expect(findings.noise.trend.off).toBe("worse");
        expect(findings.noisy.map((one) => [one.pull, one.why])).toEqual(after.map((one) => [one.pull.number, "out of scope"]));
        expect(breakouts.map((one) => [one.question, one.row])).toContainEqual([7, "review noise"]);
    });

    it("AC-dashboard-54: counts the pull requests only from the first one recorded with kinds", () => {
        const older = many(10, 0, { kind: "feature" });
        const recorded = many(5, 20, { kind: "feature" });

        const { findings } = collected({
            ...withPulls([...older, ...recorded]),
            findings: { state: "read", reason: "", since: day(20), silent: [], findings: [finding("weak test", 21, 21)] },
        });

        expect(findings.caught[0]?.count.trend.points.at(-1)?.value).toBe(1);
        expect(findings.caught[0]?.count.trend.points.find((point) => point.at < day(20))).toBeUndefined();
    });

    it("AC-dashboard-55: counts the merged bug fixes of code written since the last garden", () => {
        const fixes = [
            shipped(12, "fix/fresh", 1, { kind: "bug fix" }),
            shipped(13, "fix/old", 2, { kind: "bug fix" }),
            shipped(14, "feature/f", 3, { kind: "feature" }),
        ];

        const { findings } = collected(gardened({ ...withPulls(fixes), fresh: (pull) => pull.branch !== "fix/old" }, 10));

        expect([findings.fresh.value, findings.freshFixes]).toEqual([1, [1]]);
    });
});

describe("question 8, exceptions to the rules", () => {
    it("AC-dashboard-56: has the four groups even when empty, each with its count and its items", () => {
        const item = {
            what: "retry",
            place: "a.ts",
            reason: "the provider refuses",
            since: "2026-11-01",
            status: { status: "ask you" as const },
        };

        const { exceptions } = collected({
            exceptions: { workarounds: [item], disabledGuards: [], unbackedNumbers: [], unguardedPromises: [] },
        });

        expect(exceptions.groups.map((group) => [group.group, group.count?.value, group.items.length])).toEqual([
            ["workarounds", 1, 1],
            ["disabledGuards", 0, 0],
            ["unbackedNumbers", 0, 0],
            ["unguardedPromises", 0, 0],
        ]);
        expect(exceptions.groups[0]?.count?.trend.points.find((point) => point.at.startsWith("2026-10-31"))?.value).toBe(0);
        expect(exceptions.groups[0]?.count?.trend.points.find((point) => point.at.startsWith("2026-11-01"))?.value).toBe(1);
    });

    it("AC-dashboard-56: has no count, change or line for a group of garden's registry that was never checked, and raises no ⚠ for it", () => {
        const { exceptions, breakouts } = collected({
            exceptions: { workarounds: null, disabledGuards: [], unbackedNumbers: null, unguardedPromises: null },
        });

        expect(exceptions.groups.map((group) => [group.group, group.count?.value ?? "not checked"])).toEqual([
            ["workarounds", "not checked"],
            ["disabledGuards", 0],
            ["unbackedNumbers", "not checked"],
            ["unguardedPromises", "not checked"],
        ]);
        expect(breakouts.filter((one) => one.section === "exceptions")).toEqual([]);
    });
});

describe("question 9, what waits for garden", () => {
    const changed = (what: string, status: "its code changed: garden checks" | "ask you") => ({
        what,
        place: "a.ts",
        reason: null,
        since: "2026-09-01",
        status: { status },
    });
    const finding = (kind: string, pull: number, fixed: boolean): ReviewFinding => ({
        kind,
        severity: "minor",
        guard: "a test",
        text: `finding of #${pull}`,
        location: null,
        pull,
        mergedAt: day(pull),
        fixed,
        why: fixed ? null : "out of scope",
    });

    it("AC-dashboard-61, AC-gate-changes-3: queues each pull request that changed gate files since the last garden with its pull request and reason, the exceptions whose code changed and the files to untangle", () => {
        const graph = new Map([
            ["a.ts", ["b.ts"]],
            ["b.ts", []],
        ]);

        const { garden } = collected(
            gardened(
                {
                    gateChanges: [
                        { pull: 1, mergedAt: day(5), files: ["ci.yml"], reason: "before the garden" },
                        { pull: 2, mergedAt: day(12), files: ["suwgate.yml", "eslint.config.js"], reason: "the cloud has no browser" },
                        { pull: 3, mergedAt: day(13), files: ["tsconfig.json"], reason: null },
                    ],
                    exceptions: {
                        workarounds: [changed("retry", "its code changed: garden checks"), changed("sleep", "ask you")],
                        disabledGuards: [],
                        unbackedNumbers: [],
                        unguardedPromises: [changed("a promise without a guard", "its code changed: garden checks")],
                    },
                    code: [{ profile: "web", graph }],
                    commits: [{ at: day(12), files: ["b.ts"] }],
                },
                10,
            ),
        );

        expect(garden.queue.gateChanges).toEqual([
            { pull: 2, files: ["suwgate.yml", "eslint.config.js"], reason: "the cloud has no browser" },
            { pull: 3, files: ["tsconfig.json"], reason: null },
        ]);
        expect(garden.queue.exceptions.map((item) => item.what)).toEqual(["retry", "a promise without a guard"]);
        expect(garden.queue.untangle.map((file) => file.file)).toEqual(["b.ts"]);
        expect([garden.queue.noise, garden.queue.other]).toEqual([[], []]);
    });

    it("AC-dashboard-61: queues the review noise and the findings of other only while they grow faster than their trend", () => {
        const steady = many(12, 0, { kind: "feature" });
        const after = many(5, 40, { kind: "feature" });
        const pulls = withPulls([...steady, ...after]);
        const quiet = [finding("other", 1, true), finding("weak test", 2, false)];
        const growing = [
            ...quiet,
            ...after.flatMap((one) => [finding("other", one.pull.number, true), finding("weak test", one.pull.number, false)]),
        ];

        const calm = collected(
            gardened({ ...pulls, findings: { state: "read", reason: "", since: day(0), silent: [], findings: quiet } }, 30),
        );
        const busy = collected(
            gardened({ ...pulls, findings: { state: "read", reason: "", since: day(0), silent: [], findings: growing } }, 30),
        );

        expect([calm.garden.queue.noise, calm.garden.queue.other]).toEqual([[], []]);
        expect(busy.garden.queue.noise.map((one) => one.pull)).toEqual(after.map((one) => one.pull.number));
        expect(busy.garden.queue.other.map((one) => one.pull)).toEqual(after.map((one) => one.pull.number));
    });

    it("AC-dashboard-61: gives each counted pull request its kind, size, work, the usual work it was compared with and what it adds to the sum", () => {
        const before = many(6, 0, { kind: "feature", lines: 50, workMinutes: 20 });
        const after = [10, 10, 10, 10, 10, 30].map((minutes, index) =>
            shipped(40 + index, `feature/a${index}`, 40 + index, { kind: "feature", lines: 50, workMinutes: minutes }),
        );

        const { garden } = collected(gardened(withPulls([...before, ...after]), 30));

        expect(
            garden.countedPulls.map((pull) => [pull.number, pull.kind, pull.workMs / 60_000, (pull.usualMs ?? 0) / 60_000, pull.adds]),
        ).toEqual([
            [40, "feature", 10, 10, 0],
            [41, "feature", 10, 10, 0],
            [42, "feature", 10, 10, 0],
            [43, "feature", 10, 10, 0],
            [44, "feature", 10, 10, 0],
            [45, "feature", 30, 10, 2],
        ]);
        expect(garden.excessPulls).toBe(2);
    });
});

describe("the trend", () => {
    it("AC-dashboard-72: gives the last point of the line as the number, and its change against the same measure on the last day before the garden", () => {
        const before = many(12, 0, { kind: "feature", workMinutes: 20, wobble: 2 });
        const after = many(5, 40, { kind: "feature", workMinutes: 60 });

        const { cost } = collected(gardened(withPulls([...before, ...after]), 30));

        const work = cost.rows[0]?.work;
        expect([work?.value, work?.change, work?.trend.points.at(-1)?.value]).toEqual([60, 38, 60]);
    });

    it("AC-dashboard-72: measures the change against the last day before the garden also when the garden is older than the period", () => {
        const before = many(12, 0, { kind: "feature", workMinutes: 20, wobble: 2 });
        const after = many(5, 40, { kind: "feature", workMinutes: 60 });

        const { cost } = collected({ ...gardened(withPulls([...before, ...after]), 30), days: 45 });

        const work = cost.rows[0]?.work;
        expect([work?.value, work?.change]).toEqual([60, 38]);
    });

    it("AC-dashboard-53: draws no channel and raises no break-out when every point before the garden is the same", () => {
        const flat = many(12, 0, { kind: "feature", workMinutes: 20 });
        const after = many(5, 40, { kind: "feature", workMinutes: 21 });

        const data = collected(gardened(withPulls([...flat, ...after]), 30));

        expect(data.cost.rows[0]?.work.trend.channel).toBeNull();
        expect(data.breakouts).toEqual([]);
    });

    it("AC-dashboard-53: draws a channel and raises a break-out only with ten pull requests before the last garden and five after", () => {
        const steady = (count: number, from: number) => many(count, from, { kind: "feature", workMinutes: 20, wobble: 2 });
        const jump = many(5, 40, { kind: "feature", workMinutes: 60 });

        const broke = collected(gardened(withPulls([...steady(12, 0), ...jump]), 30));
        const few = collected(gardened(withPulls([...steady(8, 0), ...jump]), 30));

        const row = broke.cost.rows[0];
        expect(row?.work.trend.channel).not.toBeNull();
        expect(row?.work.trend.off).toBe("worse");
        expect(broke.breakouts.map((one) => [one.question, one.row, one.column])).toEqual([
            [1, "feature", "agent work"],
            [2, "the agent's own work", "per pull request"],
        ]);
        expect([broke.garden.breakouts, broke.garden.questions]).toEqual([2, [1, 2]]);
        expect(few.cost.rows[0]?.work.trend.channel).toBeNull();
        expect(few.breakouts).toEqual([]);
    });

    it("AC-dashboard-10: collects with no recorded runs and no pull requests", () => {
        const data = collected({ runs: [] });

        expect([data.cost.rows, data.work, data.asked.rows, data.parallel.step, data.structure, data.findings.caught]).toEqual([
            [],
            [],
            [],
            null,
            [],
            [],
        ]);
    });
});
