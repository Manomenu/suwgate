import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Gh } from "./ciHistory.ts";
import { parseFindings, readReviewFindings } from "./findings.ts";
import { formatReviewKinds, kindOf, REVIEW_KINDS } from "./reviewKinds.ts";

const NOW = new Date("2026-12-17T12:00:00.000Z");
let parent = "";
let counter = 0;

function repository(): string {
    counter += 1;
    const root = path.join(parent, `repo-${counter}`);
    execFileSync("git", ["init", "-q", "-b", "master", root]);
    return root;
}

function github(pulls: readonly { number: number; mergedAt: string; body: string }[]) {
    const calls: string[][] = [];
    const run: Gh = (_root, args) => {
        calls.push([...args]);
        return Promise.resolve({ ok: true, stdout: JSON.stringify(pulls), stderr: "" });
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

        expect(parseFindings(body, 7, "2026-12-10T00:00:00Z")).toEqual([
            {
                kind: "weak test",
                severity: "should-fix",
                guard: "a test at the boundary",
                text: "the sum is never asserted",
                location: "src/a.ts:12",
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
            },
            {
                kind: "other",
                severity: "nit",
                guard: "none",
                text: "a name · with a dot",
                location: "src/b.ts:3",
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
            },
            {
                kind: "hidden failure",
                severity: "blocker",
                guard: "lint rule",
                text: "catch drops the error",
                location: null,
                pull: 7,
                mergedAt: "2026-12-10T00:00:00Z",
            },
        ]);
    });

    it("reads the old section of guard candidates as kind other and the single line none as no finding", () => {
        const old = "## Guard candidates\n- a guard · a finding (f.ts:1)\n";

        expect(parseFindings(old, 3, "2026-12-01T00:00:00Z")).toMatchObject([
            { kind: "other", severity: "unknown", guard: "a guard", text: "a finding", location: "f.ts:1" },
        ]);
        expect(parseFindings("## Review findings\nnone\n", 3, "2026-12-01T00:00:00Z")).toEqual([]);
        expect(parseFindings("no section", 3, "2026-12-01T00:00:00Z")).toEqual([]);
    });
});

describe("readReviewFindings", () => {
    it("asks only for the days after the last pull request it kept and never reads a kept pull request again", async () => {
        const root = repository();
        const first = github([
            { number: 1, mergedAt: "2026-12-10T10:00:00Z", body: "## Review findings\n- weak test · nit · none · a (x:1)" },
        ]);

        const one = await readReviewFindings(root, NOW, first.run);
        const second = github([
            { number: 1, mergedAt: "2026-12-10T10:00:00Z", body: "edited" },
            { number: 2, mergedAt: "2026-12-12T10:00:00Z", body: "## Review findings\n- loose type · nit · none · b (y:2)" },
        ]);
        const two = await readReviewFindings(root, NOW, second.run);

        expect(first.calls[0]?.join(" ")).toContain("merged:>=2026-09-18");
        expect(second.calls[0]?.join(" ")).toContain("merged:>=2026-12-09");
        expect(one.findings.map((finding) => finding.pull)).toEqual([1]);
        expect(two.findings.map((finding) => [finding.pull, finding.kind])).toEqual([
            [1, "weak test"],
            [2, "loose type"],
        ]);
    });

    it("keeps what it read and says why when gh fails, and drops pull requests older than the retention", async () => {
        const root = repository();
        await readReviewFindings(
            root,
            NOW,
            github([{ number: 1, mergedAt: "2026-12-10T10:00:00Z", body: "## Review findings\n- weak test · nit · none · a" }]).run,
        );
        const failing: Gh = () => Promise.resolve({ ok: false, stdout: "", stderr: "not logged in\n" });

        const failed = await readReviewFindings(root, NOW, failing);
        const later = await readReviewFindings(root, new Date("2027-06-01T00:00:00Z"), github([]).run);

        expect(failed).toMatchObject({ state: "unavailable", reason: "not logged in" });
        expect(failed.findings).toHaveLength(1);
        expect(later.findings).toEqual([]);
    });
});
