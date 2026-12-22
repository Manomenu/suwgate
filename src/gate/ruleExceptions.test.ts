import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { GardenRegistry } from "./contract.ts";
import { ruleExceptions, type RuleException } from "./ruleExceptions.ts";

const SKIP = "skip";
const roots: string[] = [];

function repository(): { root: string; commit: (when: string, files: Record<string, string>) => void } {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-rules-"));
    roots.push(root);
    const git = (when: string, ...args: string[]) =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
            cwd: root,
            env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when },
        });
    git("2026-12-01T12:00:00", "init", "-q", "-b", "master");
    return {
        root,
        commit: (when, files) => {
            for (const [file, text] of Object.entries(files)) {
                mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
                writeFileSync(path.join(root, file), text);
            }
            git(when, "add", ".");
            git(when, "commit", "-q", "-m", when);
        },
    };
}

const CONFIG = `profiles: [library]
steps:
  skip:
    - step: knip
      reason: the package exports its presets by path
exceptions:
  - guard: docs-paths
    target: src/a.ts
    reason: it names files of the consuming repositories
`;

const FILES = {
    "suwgate.yml": CONFIG,
    "src/a.ts": "export function retryLocked() {}\n",
    "src/a.test.ts": `it.${SKIP}("adds", () => {});\ntest.${SKIP}(isMobile, "no touch screen here");\n`,
    "Tests/Tests.cs": `[Fact(Skip = "the vendor sandbox is down")]\n[SuppressMessage("Design", "CA1812", Justification = "made by reflection")]\n`,
    "run.sh": "#!/usr/bin/env bash\n# shellcheck disable=SC2086\n",
};

const REGISTRY: GardenRegistry = {
    workarounds: [
        { symbol: "retryLocked", file: "src/a.ts", reason: "the file is locked on Windows", since: "2026-12-05", checked: "2026-12-09" },
        { symbol: "retryLocked", file: "src/a.ts", reason: "the file is locked on Windows", since: "2026-12-05", checked: "2026-12-10" },
    ],
    numbers: [
        {
            number: "5 MB",
            file: "src/gate/history.ts",
            context: "less loses runs, more slows the reading",
            since: "2026-12-02",
            proposal: "ask",
        },
        { number: "90 days", file: "src/gate/ciHistory.ts", context: "older runs say little", since: "2026-12-02", proposal: "back" },
        { number: "3 tries", file: "src/x.ts", context: "nothing reads it", since: "2026-12-02", proposal: "remove" },
    ],
    promises: [
        {
            promise: "a proposal follows from fundamentals",
            file: "docs/visual/spec/x.html",
            context: "only a model can judge it",
            since: "2026-12-03",
            waitsFor: "a quality test on a real model",
        },
    ],
};

const statusOf = (items: readonly RuleException[], place: string) => items.find((item) => item.place === place)?.status;

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("the exceptions to the rules", () => {
    it("reads the reason of an attribute or a skip spread over several lines", () => {
        const { root, commit } = repository();
        commit("2026-12-05T12:00:00", {
            "A.cs": [
                "[SuppressMessage(",
                '    "Security",',
                '    "CA2100",',
                '    Justification = "first " + "second"',
                ")]",
                "[SuppressMessage(",
                '    "Security", "CA2100",',
                '    Justification = @"verbatim ""quoted"""',
                ")]",
                '[SuppressMessage("Design", "CA1812", Justification = "one line")]',
                '[SuppressMessage("Design", "CA1812")]',
                "[Fact(",
                '    Skip = "sandbox down")]',
                "",
            ].join("\n"),
            "b.test.ts": `test.${SKIP}(\n    isMobile,\n    "no touch screen",\n);\n`,
        });

        const found = ruleExceptions({ root, ref: "master", registry: null, lastGarden: null, now: new Date("2026-12-17T12:00:00") });

        expect(
            found.disabledGuards.map(({ place, reason }) => ({ place, reason })).toSorted((a, b) => (a.place < b.place ? -1 : 1)),
        ).toEqual([
            { place: "A.cs:1", reason: "first " },
            { place: "A.cs:10", reason: "one line" },
            { place: "A.cs:11", reason: null },
            { place: "A.cs:13", reason: "sandbox down" },
            { place: "A.cs:6", reason: "verbatim " },
            { place: "b.test.ts:1", reason: "no touch screen" },
        ]);
    });

    it("AC-dashboard-56: lists every switched-off guard with its place, reason, since and whether its code changed after garden", () => {
        const { root, commit } = repository();
        commit("2026-12-05T12:00:00", FILES);
        commit("2026-12-10T12:00:00", { "src/a.ts": "export function retryLocked() {}\nexport const more = 1;\n" });

        const found = ruleExceptions({
            root,
            ref: "master",
            registry: null,
            lastGarden: "2026-12-08T12:00:00",
            now: new Date("2026-12-17T12:00:00"),
        });

        expect(
            found.disabledGuards
                .map(({ place, reason, since }) => ({ place, reason, since }))
                .toSorted((a, b) => (a.place < b.place ? -1 : 1)),
        ).toEqual([
            { place: "Tests/Tests.cs:1", reason: "the vendor sandbox is down", since: "2026-12-05" },
            { place: "Tests/Tests.cs:2", reason: "made by reflection", since: "2026-12-05" },
            { place: "run.sh:2", reason: null, since: "2026-12-05" },
            { place: "src/a.test.ts:1", reason: null, since: "2026-12-05" },
            { place: "src/a.test.ts:2", reason: "no touch screen here", since: "2026-12-05" },
            { place: "suwgate.yml:4", reason: "the package exports its presets by path", since: "2026-12-05" },
            { place: "suwgate.yml:7", reason: "it names files of the consuming repositories", since: "2026-12-05" },
        ]);
        expect(statusOf(found.disabledGuards, "suwgate.yml:7")).toEqual({ status: "its code changed: garden checks" });
        expect(statusOf(found.disabledGuards, "suwgate.yml:4")).toEqual({ status: "not changed since the garden", at: "2026-12-08" });
        expect(statusOf(found.disabledGuards, "src/a.test.ts:1")).toEqual({ status: "not changed since the garden", at: "2026-12-08" });
    });

    it("AC-dashboard-78: reads the code of the main branch, not the files and the branch of this checkout", () => {
        const { root, commit } = repository();
        commit("2026-12-05T12:00:00", { "suwgate.yml": "profiles: [library]\n", "a.test.ts": `test.${SKIP}(true, "no clock");\n` });
        execFileSync("git", ["checkout", "-q", "-b", "feature/x"], { cwd: root });
        commit("2026-12-06T12:00:00", { "b.test.ts": `test.${SKIP}(true, "on the branch");\n` });
        writeFileSync(path.join(root, "a.test.ts"), "");

        const found = ruleExceptions({ root, ref: "master", registry: null, lastGarden: null, now: new Date("2026-12-17T12:00:00Z") });

        expect(found.disabledGuards.map((item) => [item.place, item.since])).toEqual([["a.test.ts:1", "2026-12-05"]]);
    });

    it("AC-dashboard-56: takes a switched-off test only from code, never from a string, a template text or a fixture", () => {
        const { root, commit } = repository();
        commit("2026-12-05T12:00:00", {
            "suwgate.yml": "profiles: [library]\n",
            "src/b.test.ts": [
                `const example = { what: "test.${SKIP}(x)", other: 'it.${SKIP}("y")' };`,
                "const page = `",
                `  test.${SKIP}(inATemplate, "the text of a fixture");`,
                "`;",
                `const escaped = "a \\" test.${SKIP}(z)";`,
                `test.${SKIP}(isMobile, "no touch screen here");`,
                "",
            ].join("\n"),
            "fixtures/c.test.ts": `test.${SKIP}(fixture, "a fixture of a test");\n`,
        });

        const found = ruleExceptions({ root, ref: "master", registry: null, lastGarden: null, now: new Date("2026-12-17T12:00:00") });

        expect(found.disabledGuards.map((item) => item.place)).toEqual(["src/b.test.ts:6"]);
    });

    it("AC-dashboard-56: asks garden to check every switched-off guard when garden never ran or the line is newer than its run", () => {
        const { root, commit } = repository();
        commit("2026-12-05T12:00:00", FILES);
        commit("2026-12-10T12:00:00", { "run.sh": "#!/usr/bin/env bash\n# shellcheck disable=SC2086,SC2046\n" });

        const never = ruleExceptions({ root, ref: "master", registry: null, lastGarden: null, now: new Date("2026-12-17T12:00:00") });
        const before = ruleExceptions({
            root,
            ref: "master",
            registry: null,
            lastGarden: "2026-12-08T12:00:00",
            now: new Date("2026-12-17T12:00:00"),
        });

        expect(new Set(never.disabledGuards.map((item) => item.status.status))).toEqual(new Set(["its code changed: garden checks"]));
        expect(statusOf(before.disabledGuards, "run.sh:2")).toEqual({ status: "its code changed: garden checks" });
        expect(before.disabledGuards.find((item) => item.place === "run.sh:2")?.since).toBe("2026-12-10");
    });

    it("AC-dashboard-56: a workaround holds at its garden check until a commit after that day touches its file", () => {
        const { root, commit } = repository();
        commit("2026-12-05T12:00:00", FILES);
        commit("2026-12-10T12:00:00", { "src/a.ts": "export function retryLocked() {}\nexport const more = 1;\n" });

        const { workarounds } = ruleExceptions({
            root,
            ref: "master",
            registry: REGISTRY,
            lastGarden: null,
            now: new Date("2026-12-17T12:00:00"),
        });

        expect(workarounds).toEqual([
            {
                what: "retryLocked",
                place: "src/a.ts",
                reason: "the file is locked on Windows",
                since: "2026-12-05",
                status: { status: "its code changed: garden checks" },
            },
            {
                what: "retryLocked",
                place: "src/a.ts",
                reason: "the file is locked on Windows",
                since: "2026-12-05",
                status: { status: "yes, at garden", at: "2026-12-10" },
            },
        ]);
    });

    it("AC-dashboard-56: gives every number without a reason garden's proposal and every promise without a guard the guard it waits for", () => {
        const { root, commit } = repository();
        commit("2026-12-05T12:00:00", { "suwgate.yml": "profiles: [library]\n" });

        const found = ruleExceptions({ root, ref: "master", registry: REGISTRY, lastGarden: null, now: new Date("2026-12-17T12:00:00") });

        expect(found.unbackedNumbers?.map((item) => [item.what, item.place, item.reason, item.since, item.status])).toEqual([
            ["5 MB", "src/gate/history.ts", "less loses runs, more slows the reading", "2026-12-02", { status: "ask you" }],
            ["90 days", "src/gate/ciHistory.ts", "older runs say little", "2026-12-02", { status: "back it" }],
            ["3 tries", "src/x.ts", "nothing reads it", "2026-12-02", { status: "remove it" }],
        ]);
        expect(found.unguardedPromises).toEqual([
            {
                what: "a proposal follows from fundamentals",
                place: "docs/visual/spec/x.html",
                reason: "only a model can judge it",
                since: "2026-12-03",
                status: { status: "waits for", guard: "a quality test on a real model" },
            },
        ]);
        expect(found.disabledGuards).toEqual([]);
    });

    it("AC-dashboard-56: has all four groups, empty, in a repository with no exception, and the three of garden's registry not checked without it", () => {
        const { root, commit } = repository();
        commit("2026-12-05T12:00:00", { "suwgate.yml": "profiles: [library]\n" });

        expect(
            ruleExceptions({
                root,
                ref: "master",
                registry: { workarounds: [], numbers: [], promises: [] },
                lastGarden: null,
                now: new Date(),
            }),
        ).toEqual({ workarounds: [], disabledGuards: [], unbackedNumbers: [], unguardedPromises: [] });
        expect(ruleExceptions({ root, ref: "master", registry: null, lastGarden: null, now: new Date() })).toEqual({
            workarounds: null,
            disabledGuards: [],
            unbackedNumbers: null,
            unguardedPromises: null,
        });
    });
});
