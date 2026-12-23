import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Gh } from "./ciHistory.ts";
import { readMergedPulls } from "./findings.ts";
import { gateChangeReason, gateChangesOf } from "./mergedGateChanges.ts";

let parent = "";
let counter = 0;

function repository(): string {
    counter += 1;
    const root = path.join(parent, `repo-${counter}`);
    execFileSync("git", ["init", "-q", "-b", "master", root]);
    return root;
}

interface Listed {
    number: number;
    mergedAt: string;
    body: string;
    files: { path: string }[];
}

function github(pulls: readonly Listed[], ok = true) {
    const calls: string[] = [];
    const listed = pulls.map(({ number, mergedAt, body }) => ({
        number,
        body,
        head: { ref: `feature/${number}` },
        created_at: "2026-10-01T00:00:00Z",
        updated_at: mergedAt,
        merged_at: mergedAt,
    }));
    const run: Gh = (_root, args) => {
        const path = args.join(" ");
        calls.push(path);
        const asked = /pulls\/(\d+)\/files/.exec(path)?.[1];
        const answer =
            asked === undefined
                ? listed
                : pulls.find((pull) => pull.number === Number(asked))?.files.map((file) => ({ filename: file.path }));
        return Promise.resolve({ ok, stdout: ok ? JSON.stringify(answer) : "", stderr: ok ? "" : "gh: not logged in" });
    };
    return { run, calls };
}

async function readGateChanges(root: string, since: Date, isGate: (file: string) => boolean, run: Gh) {
    const view = await readMergedPulls(root, run);
    return { state: view.state, reason: view.reason, changes: gateChangesOf(view, since, isGate) };
}

const isGate = (file: string) => file === "suwgate.yml" || file.startsWith(".github/workflows/");

const PULLS: Listed[] = [
    {
        number: 11,
        mergedAt: "2026-12-10T10:00:00Z",
        body: "Skip a guard\n\n## Gate changes\n\n- suwgate.yml: the guard reads a file this repository does not have\n\n## Review findings\n\nnone",
        files: [{ path: "suwgate.yml" }],
    },
    { number: 12, mergedAt: "2026-12-11T10:00:00Z", body: "A feature", files: [{ path: "src/notes.ts" }] },
    {
        number: 13,
        mergedAt: "2026-12-12T10:00:00Z",
        body: "CI on Node 24",
        files: [{ path: ".github/workflows/ci.yml" }, { path: "README.md" }],
    },
    { number: 9, mergedAt: "2026-12-01T10:00:00Z", body: "## Gate changes\nold", files: [{ path: "suwgate.yml" }] },
];

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-gate-changes-"));
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

describe("the gate changes merged into master", () => {
    it("AC-gate-changes-3: lists every pull request merged since a date that changed gate files, with its gate files and the reason from its description", async () => {
        const root = repository();
        const { run } = github(PULLS);

        const view = await readGateChanges(root, new Date("2026-12-05T00:00:00Z"), isGate, run);

        expect(view.state).toBe("read");
        expect(view.changes).toEqual([
            {
                pull: 11,
                mergedAt: "2026-12-10T10:00:00Z",
                files: ["suwgate.yml"],
                reason: "- suwgate.yml: the guard reads a file this repository does not have",
            },
            { pull: 13, mergedAt: "2026-12-12T10:00:00Z", files: [".github/workflows/ci.yml"], reason: null },
        ]);
    });

    it("reads from the cache what it read before and asks GitHub only for the pull requests changed since", async () => {
        const root = repository();
        await readGateChanges(root, new Date("2026-12-05T00:00:00Z"), isGate, github(PULLS).run);
        const { run, calls } = github([]);

        const view = await readGateChanges(root, new Date("2026-12-05T00:00:00Z"), isGate, run);

        expect(view.changes.map((change) => change.pull)).toEqual([11, 13]);
        expect(calls).toHaveLength(1);
    });

    it("AC-dashboard-61: leaves out the pull requests before the first one with a gate changes section, and makes one item of a pull request with three gate files", async () => {
        const root = repository();
        const pulls: Listed[] = [
            { number: 1, mergedAt: "2026-11-01T10:00:00Z", body: "old", files: [{ path: "suwgate.yml" }] },
            { number: 2, mergedAt: "2026-11-02T10:00:00Z", body: "old", files: [{ path: ".github/workflows/ci.yml" }] },
            {
                number: 3,
                mergedAt: "2026-11-03T10:00:00Z",
                body: "## Gate changes\nwhy",
                files: [{ path: "suwgate.yml" }, { path: ".github/workflows/ci.yml" }, { path: ".github/workflows/cd.yml" }],
            },
        ];

        const view = await readGateChanges(root, new Date("2026-10-01T00:00:00Z"), isGate, github(pulls).run);
        const none = await readGateChanges(repository(), new Date("2026-10-01T00:00:00Z"), isGate, github(pulls.slice(0, 2)).run);

        expect(view.changes).toEqual([
            {
                pull: 3,
                mergedAt: "2026-11-03T10:00:00Z",
                files: ["suwgate.yml", ".github/workflows/ci.yml", ".github/workflows/cd.yml"],
                reason: "why",
            },
        ]);
        expect(none.changes).toEqual([]);
    });

    it("answers from the cache, with gh's reason, when GitHub cannot be asked", async () => {
        const root = repository();
        await readGateChanges(root, new Date("2026-12-05T00:00:00Z"), isGate, github(PULLS).run);

        const view = await readGateChanges(root, new Date("2026-12-05T00:00:00Z"), isGate, github([], false).run);

        expect(view).toMatchObject({ state: "unavailable", reason: "gh: not logged in" });
        expect(view.changes.map((change) => change.pull)).toEqual([11, 13]);
    });

    it("takes the reason from its section only, and none from an empty one", () => {
        expect(gateChangeReason("## Gate changes\n\n## Review findings\nnone")).toBeNull();
        expect(gateChangeReason("no section")).toBeNull();
        expect(gateChangeReason("## Gate changes\r\nwhy\r\n")).toBe("why");
    });
});
