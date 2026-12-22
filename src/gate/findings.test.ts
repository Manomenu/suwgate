import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Gh } from "./ciHistory.ts";
import { findingsOf, parseFindings, readMergedPulls, readOpenPulls } from "./findings.ts";
import { formatReviewKinds, kindOf, REVIEW_KINDS } from "./reviewKinds.ts";

let parent = "";
let counter = 0;

function repository(): string {
    counter += 1;
    const root = path.join(parent, `repo-${counter}`);
    execFileSync("git", ["init", "-q", "-b", "master", root]);
    return root;
}

function github(pulls: readonly { number: number; mergedAt: string; body: string; title?: string; mergeCommit?: { oid: string } }[]) {
    const calls: string[][] = [];
    const listed = pulls.map((pull) => ({ ...pull, headRefName: `feature/${pull.number}`, createdAt: pull.mergedAt }));
    const run: Gh = (_root, args) => {
        calls.push([...args]);
        return Promise.resolve({ ok: true, stdout: JSON.stringify(listed), stderr: "" });
    };
    return { run, calls };
}

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-findings-"));
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

describe("review kinds", () => {
    it("AC-dashboard-54: suwgate review-kinds prints the closed list, as text and as data", () => {
        const cli = path.join(import.meta.dirname, "..", "cli.ts");
        const text = execFileSync("node", [cli, "review-kinds"], { encoding: "utf8" });
        const data = JSON.parse(execFileSync("node", [cli, "review-kinds", "--json"], { encoding: "utf8" })) as unknown;

        expect(data).toEqual(REVIEW_KINDS);
        expect(text.trimEnd()).toBe(formatReviewKinds());
    });

    it("lists a closed set that ends in other and maps an unknown word to other", () => {
        expect(REVIEW_KINDS.at(-1)?.kind).toBe("other");
        expect(kindOf(" Weak Test ")).toBe("weak test");
        expect(kindOf("typo in a name")).toBe("other");
        expect(formatReviewKinds().split("\n")).toHaveLength(REVIEW_KINDS.length);
    });
});

describe("parseFindings", () => {
    it("reads kind, severity, guard, text and location of each line of the section", () => {
        const body = [
            "Summary",
            "",
            "## Review findings",
            "- weak test · should-fix · a test at the boundary · the sum is never asserted (src/a.ts:12)",
            "- surprise · nit · none · a name · with a dot (src/b.ts:3)",
            "- hidden failure · blocker · lint rule · catch drops the error",
            "",
            "## Other",
            "- not · a · finding",
        ].join("\n");

        expect(parseFindings(body, 7, "2026-12-10T00:00:00Z").findings).toEqual([
            {
                kind: "weak test",
                severity: "should-fix",
                guard: "a test at the boundary",
                text: "the sum is never asserted",
                location: "src/a.ts:12",
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
                fixed: true,
                why: null,
            },
            {
                kind: "other",
                severity: "nit",
                guard: "none",
                text: "a name · with a dot",
                location: "src/b.ts:3",
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
                fixed: true,
                why: null,
            },
            {
                kind: "hidden failure",
                severity: "blocker",
                guard: "lint rule",
                text: "catch drops the error",
                location: null,
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
                fixed: true,
                why: null,
            },
        ]);
    });

    it("AC-dashboard-54: leaves out the old section of guard candidates, which has no kinds, and reads the single line none as a review with no finding", () => {
        expect(parseFindings("## Guard candidates\n- a guard · a finding (f.ts:1)\n", 3, "2026-12-01T00:00:00Z")).toEqual({
            reviewed: false,
            findings: [],
        });
        expect(parseFindings("## Review findings\nnone\n", 3, "2026-12-01T00:00:00Z")).toEqual({ reviewed: true, findings: [] });
        expect(parseFindings("no section", 3, "2026-12-01T00:00:00Z")).toEqual({ reviewed: false, findings: [] });
    });

    it("AC-dashboard-60: reads whether the pull request fixed each finding and why it left one, and counts a line without it as fixed", () => {
        const body = [
            "## Review findings",
            "- weak test · nit · none · a (a.ts:1) · fixed",
            "- loose type · nit · none · b (b.ts:2) · left: the type comes from a library",
            "- surprise · nit · none · c (c.ts:3)",
        ].join("\n");

        expect(parseFindings(body, 1, "2026-12-01T00:00:00Z").findings.map((one) => [one.text, one.location, one.fixed, one.why])).toEqual([
            ["a", "a.ts:1", true, null],
            ["b", "b.ts:2", false, "the type comes from a library"],
            ["c", "c.ts:3", true, null],
        ]);
    });

    it("AC-dashboard-60: reads a finding left unfixed in free text, on its line or as the list under it or under such a heading, and never none, when the description has no findings section", () => {
        const left = (body: string) =>
            parseFindings(body, 4, "2026-12-01T00:00:00Z").findings.map((one) => [one.text, one.kind, one.fixed]);

        expect(left("CI green. Review findings left unfixed: `Scope.Ran` lets any holder add an entry (nit).")).toEqual([
            ["`Scope.Ran` lets any holder add an entry (nit).", "other", false],
        ]);
        expect(left("Left unfixed after review (the owner decides):\n- should-fix: a\n- nit: b\n\nmore text")).toEqual([
            ["should-fix: a", "other", false],
            ["nit: b", "other", false],
        ]);
        expect(left("## What remains (review findings left unfixed)\n\n- nit · c\n\n## Guard candidates\n- d")).toEqual([
            ["nit · c", "other", false],
        ]);
        expect(left("Behaviour unchanged. Review findings left unfixed: none (small change, no review).")).toEqual([]);
        expect(left("Review: nothing was left unfixed: all three fixed.")).toEqual([]);
        expect(parseFindings("## Review findings\nnone\n\nReview findings left unfixed: a", 4, "2026-12-01T00:00:00Z")).toEqual({
            reviewed: true,
            findings: [],
        });
    });
});

describe("readMergedPulls", () => {
    it("asks for every merged pull request the first time, then only for the days after the last pull request it kept and never reads a kept pull request again", async () => {
        const root = repository();
        const first = github([
            { number: 1, mergedAt: "2026-12-10T10:00:00Z", body: "## Review findings\n- weak test · nit · none · a (x:1)" },
        ]);

        const one = await readMergedPulls(root, first.run);
        const second = github([
            { number: 1, mergedAt: "2026-12-10T10:00:00Z", body: "edited" },
            { number: 2, mergedAt: "2026-12-12T10:00:00Z", body: "## Review findings\n- loose type · nit · none · b (y:2)" },
        ]);
        const two = await readMergedPulls(root, second.run);

        expect(first.calls[0]?.join(" ")).not.toContain("merged:");
        expect(second.calls[0]?.join(" ")).toContain("merged:>=2026-12-09");
        expect(findingsOf(one).findings.map((finding) => finding.pull)).toEqual([1]);
        expect(two.pulls.map((pull) => [pull.number, pull.branch])).toEqual([
            [1, "feature/1"],
            [2, "feature/2"],
        ]);
        expect(findingsOf(two).findings.map((finding) => [finding.pull, finding.kind])).toEqual([
            [1, "weak test"],
            [2, "loose type"],
        ]);
    });

    it("AC-dashboard-54, AC-dashboard-79: takes a pull request with no findings and no word of a skipped review for a missing one, from the first recorded on", async () => {
        const pull = (number: number, body: string) => ({ number, mergedAt: `2026-12-1${number}T10:00:00Z`, body });
        const read = await readMergedPulls(
            repository(),
            github([
                pull(0, "before the first record"),
                pull(1, "## Review findings\n- weak test · nit · none · a (x:1) · fixed"),
                pull(2, "Reviewed by a separate agent, all fixed."),
                pull(3, "## Review findings\nno review: small change (12 lines of code, no spec)"),
                pull(4, "Small change (3 lines of code, no spec): no simplify, no review"),
                pull(5, "## Review findings\nnone"),
            ]).run,
        );

        expect(findingsOf(read).silent).toEqual([{ number: 2, at: "2026-12-12T10:00:00Z" }]);
    });

    it("AC-dashboard-51: marks a pull request a bug fix when its description says so on a line of its own, or its title or its commit on master starts with fix:", async () => {
        const root = repository();
        const at = "2026-12-10T10:00:00Z";
        const inRoot = (...args: string[]) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" }).trim();
        inRoot("commit", "-q", "--allow-empty", "-m", "fix: the list keeps its order (#6)");
        const squashed = inRoot("rev-parse", "HEAD");

        const read = await readMergedPulls(
            root,
            github([
                { number: 1, mergedAt: at, body: "Summary\n\nBehaviour unchanged: bug fix, restores what the spec says." },
                { number: 2, mergedAt: at, body: "**Kind:** bug fix" },
                { number: 3, mergedAt: at, body: "Not a bug fix: a new feature." },
                { number: 4, mergedAt: at, body: "", title: "fix(api): the list keeps its order" },
                { number: 5, mergedAt: at, body: "", title: "Fix the order of the list" },
                { number: 6, mergedAt: at, body: "", title: "Keep the order", mergeCommit: { oid: squashed } },
            ]).run,
        );

        expect(read.pulls.map((pull) => [pull.number, pull.bugFix])).toEqual([
            [1, true],
            [2, true],
            [3, false],
            [4, true],
            [5, false],
            [6, true],
        ]);
    });

    it("keeps what it read and says why when gh fails, and keeps every pull request it read for good", async () => {
        const root = repository();
        await readMergedPulls(
            root,
            github([{ number: 1, mergedAt: "2026-12-10T10:00:00Z", body: "## Review findings\n- weak test · nit · none · a" }]).run,
        );
        const failing: Gh = () => Promise.resolve({ ok: false, stdout: "", stderr: "not logged in\n" });

        const failed = await readMergedPulls(root, failing);
        const later = await readMergedPulls(root, github([]).run);

        expect(failed).toMatchObject({ state: "unavailable", reason: "not logged in" });
        expect(findingsOf(failed).findings).toHaveLength(1);
        expect(findingsOf(later).findings).toHaveLength(1);
    });
});

describe("open pull requests", () => {
    it("AC-dashboard-74: finds a PR proof link in the description and calls CI green only when every check passed and none still runs, with the time the last one finished", async () => {
        const listed = [
            {
                number: 152,
                headRefName: "feature/a",
                body: "Text.\n\n## PR proof\n\nOne scenario before and after: https://claude.ai/artifact/abc",
                statusCheckRollup: [
                    { conclusion: "SUCCESS", completedAt: "2026-12-17T23:48:25Z" },
                    { conclusion: "SKIPPED", completedAt: "2026-12-17T23:38:44Z" },
                ],
            },
            {
                number: 141,
                headRefName: "feature/d",
                body: "## PR proof\n\nhttps://claude.ai/artifact/ghi",
                statusCheckRollup: [
                    { conclusion: "SUCCESS", completedAt: "2026-12-17T05:00:00Z" },
                    { conclusion: "", status: "IN_PROGRESS", completedAt: null },
                ],
            },
            {
                number: 138,
                headRefName: "feature/b",
                body: "**PR proof:** https://claude.ai/artifact/def",
                statusCheckRollup: [
                    { conclusion: "SUCCESS", completedAt: "2026-12-17T03:00:00Z" },
                    { conclusion: "FAILURE", completedAt: "2026-12-17T03:10:00Z" },
                ],
            },
            { number: 140, headRefName: "feature/c", body: "Behaviour unchanged: refactor, CI green.", statusCheckRollup: [] },
        ];
        const run: Gh = () => Promise.resolve({ ok: true, stdout: JSON.stringify(listed), stderr: "" });
        const offline: Gh = () => Promise.resolve({ ok: false, stdout: "", stderr: "no network" });

        expect(await readOpenPulls("/repo", run)).toEqual([
            { number: 152, branch: "feature/a", proof: true, green: true, checkedAt: "2026-12-17T23:48:25Z" },
            { number: 141, branch: "feature/d", proof: true, green: false, checkedAt: "2026-12-17T05:00:00Z" },
            { number: 138, branch: "feature/b", proof: true, green: false, checkedAt: "2026-12-17T03:10:00Z" },
            { number: 140, branch: "feature/c", proof: false, green: false, checkedAt: null },
        ]);
        expect(await readOpenPulls("/repo", offline)).toEqual([]);
    });
});
