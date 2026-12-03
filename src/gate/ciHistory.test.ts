import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { allRuns, CI_ARTIFACT, CI_ARTIFACT_FILE, CI_HISTORY_FILE, readCiRuns, syncCi, syncedTo, type Gh } from "./ciHistory.ts";
import { run } from "./dashboardTesting.ts";
import type { RunRecord } from "./history.ts";

const NOW = new Date("2026-12-03T12:00:00.000Z");
let parent = "";
let counter = 0;

interface Uploaded {
    runId: number;
    attempt?: number;
    createdAt: string;
    branch: string;
    records: RunRecord[];
    expired?: boolean;
}

function repository(): string {
    counter += 1;
    const root = path.join(parent, `repo-${counter}`);
    execFileSync("git", ["init", "-q", "-b", "master", root]);
    return root;
}

function github(uploads: readonly Uploaded[]) {
    const calls: string[][] = [];
    const run: Gh = (_root, args) => {
        calls.push([...args]);
        if (args[0] === "api") {
            const artifacts = uploads
                .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
                .map((upload) => ({
                    id: upload.runId * 10 + (upload.attempt ?? 1),
                    name: nameOf(upload),
                    url: `https://api.github.com/repos/owner/repo/actions/artifacts/${upload.runId * 10}`,
                    expired: upload.expired === true,
                    created_at: upload.createdAt,
                    workflow_run: { id: upload.runId, head_branch: upload.branch, head_sha: `sha-${upload.runId}` },
                }));
            return Promise.resolve({ ok: true, stdout: JSON.stringify({ total_count: artifacts.length, artifacts }), stderr: "" });
        }
        const upload = uploads.find((candidate) => String(candidate.runId) === args[2] && nameOf(candidate) === args[4]);
        const folder = args[args.indexOf("--dir") + 1] ?? "";
        if (upload === undefined) return Promise.resolve({ ok: false, stdout: "", stderr: "no such run" });
        writeFileSync(path.join(folder, CI_ARTIFACT_FILE), upload.records.map((record) => `${JSON.stringify(record)}\n`).join(""));
        return Promise.resolve({ ok: true, stdout: "", stderr: "" });
    };
    return { run, downloads: () => calls.filter((call) => call[0] === "run").map((call) => call[2]) };
}

function nameOf(upload: Uploaded): string {
    return `${CI_ARTIFACT}-${upload.attempt ?? 1}`;
}

const full = (at: string, verdict: RunRecord["verdict"] = "green") => run({ at, mode: "full", branch: "HEAD", verdict, ci: true });

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-ci-history-"));
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

describe("the runs of CI", () => {
    it("AC-dashboard-23: reads, the first time, every run of CI of the last 90 days and gives each the branch, commit and page of its run", async () => {
        const root = repository();
        const hub = github([
            { runId: 1, createdAt: "2026-08-01T10:00:00Z", branch: "feature/old", records: [full("2026-08-01T09:59:00.000Z")] },
            { runId: 2, createdAt: "2026-11-20T10:00:00Z", branch: "feature/a", records: [full("2026-11-20T09:59:00.000Z", "red")] },
            { runId: 3, createdAt: "2026-12-02T10:00:00Z", branch: "master", records: [full("2026-12-02T09:59:00.000Z")] },
            { runId: 4, createdAt: "2026-12-02T11:00:00Z", branch: "gone", records: [], expired: true },
        ]);

        const view = await syncCi(root, NOW, hub.run);

        expect(view).toEqual({ state: "synced", syncedTo: "2026-12-02T10:00:00Z", reason: "" });
        expect(hub.downloads()).toEqual(["2", "3"]);
        expect(readCiRuns(root).map((record) => [record.branch, record.verdict, record.commit, record.run, record.ci])).toEqual([
            ["feature/a", "red", "sha-2", "https://github.com/owner/repo/actions/runs/2", true],
            ["master", "green", "sha-3", "https://github.com/owner/repo/actions/runs/3", true],
        ]);
    });

    it("AC-dashboard-23: reads, the next time, only the runs newer than the last one it read, and nothing when there is none", async () => {
        const root = repository();
        const first = { runId: 2, createdAt: "2026-11-20T10:00:00Z", branch: "feature/a", records: [full("2026-11-20T09:59:00.000Z")] };
        const second = { runId: 5, createdAt: "2026-12-03T11:00:00Z", branch: "feature/b", records: [full("2026-12-03T10:59:00.000Z")] };
        await syncCi(root, NOW, github([first]).run);

        const again = github([first]);
        await syncCi(root, NOW, again.run);
        const later = github([first, second]);
        const view = await syncCi(root, NOW, later.run);

        expect(again.downloads()).toEqual([]);
        expect(later.downloads()).toEqual(["5"]);
        expect(view.syncedTo).toBe("2026-12-03T11:00:00Z");
        expect(syncedTo(root)).toBe("2026-12-03T11:00:00Z");
        expect(readCiRuns(root).map((record) => record.branch)).toEqual(["feature/a", "feature/b"]);
    });

    it("AC-dashboard-23: drops the runs of CI older than 90 days from what it keeps", async () => {
        const root = repository();
        const kept = path.join(root, ".git", CI_HISTORY_FILE);
        writeFileSync(kept, `${JSON.stringify(full("2026-08-01T09:59:00.000Z"))}\n${JSON.stringify(full("2026-11-30T09:59:00.000Z"))}\n`);

        await syncCi(root, NOW, github([]).run);

        expect(readFileSync(kept, "utf8").trim().split("\n")).toHaveLength(1);
        expect(readCiRuns(root)[0]?.at).toBe("2026-11-30T09:59:00.000Z");
    });

    it("AC-dashboard-24: joins the runs of this machine and of CI into one history", async () => {
        const root = repository();
        writeFileSync(path.join(root, ".git", "suwgate-runs.jsonl"), `${JSON.stringify(run({ at: "2026-12-03T08:00:00.000Z" }))}\n`);
        await syncCi(
            root,
            NOW,
            github([
                { runId: 7, createdAt: "2026-12-03T09:00:00Z", branch: "feature/x", records: [full("2026-12-03T08:59:00.000Z", "red")] },
            ]).run,
        );

        expect(allRuns(root).map((record) => [record.mode, record.ci, record.branch])).toEqual([
            ["quick", false, "feature/x"],
            ["full", true, "feature/x"],
        ]);
    });

    it("AC-dashboard-25: keeps what it read before and says why when GitHub cannot answer", async () => {
        const root = repository();
        await syncCi(
            root,
            NOW,
            github([{ runId: 2, createdAt: "2026-11-20T10:00:00Z", branch: "feature/a", records: [full("2026-11-20T09:59:00.000Z")] }]).run,
        );

        const view = await syncCi(root, NOW, () =>
            Promise.resolve({ ok: false, stdout: "", stderr: "\ngh: To get started, run gh auth login\nmore" }),
        );

        expect(view).toEqual({ state: "unavailable", syncedTo: "2026-11-20T10:00:00Z", reason: "gh: To get started, run gh auth login" });
        expect(readCiRuns(root)).toHaveLength(1);
    });

    it("AC-dashboard-25: stops at a run it cannot download and reads it again the next time", async () => {
        const root = repository();
        const uploads = [
            { runId: 2, createdAt: "2026-11-20T10:00:00Z", branch: "feature/a", records: [full("2026-11-20T09:59:00.000Z")] },
            { runId: 3, createdAt: "2026-11-21T10:00:00Z", branch: "feature/b", records: [full("2026-11-21T09:59:00.000Z")] },
        ];
        const hub = github(uploads);
        const flaky: Gh = (folder, args) =>
            args[0] === "run" && args[2] === "3"
                ? Promise.resolve({ ok: false, stdout: "", stderr: "connection reset" })
                : hub.run(folder, args);

        const view = await syncCi(root, NOW, flaky);
        const healed = github(uploads);
        await syncCi(root, NOW, healed.run);

        expect(view).toEqual({ state: "unavailable", syncedTo: "2026-11-20T10:00:00Z", reason: "connection reset" });
        expect(healed.downloads()).toEqual(["3"]);
        expect(readCiRuns(root).map((record) => record.branch)).toEqual(["feature/a", "feature/b"]);
    });

    it("AC-dashboard-25: reads again a run it could not download even when it was uploaded in the same second as one it read", async () => {
        const root = repository();
        const uploads = [
            { runId: 2, createdAt: "2026-11-20T10:00:00Z", branch: "feature/a", records: [full("2026-11-20T09:59:00.000Z")] },
            { runId: 3, createdAt: "2026-11-20T10:00:00Z", branch: "feature/b", records: [full("2026-11-20T09:59:30.000Z")] },
        ];
        const hub = github(uploads);
        const flaky: Gh = (folder, args) =>
            args[0] === "run" && args[2] === "3"
                ? Promise.resolve({ ok: false, stdout: "", stderr: "connection reset" })
                : hub.run(folder, args);

        await syncCi(root, NOW, flaky);
        const healed = github(uploads);
        await syncCi(root, NOW, healed.run);

        expect(healed.downloads()).toEqual(["3"]);
        expect(readCiRuns(root).map((record) => record.branch)).toEqual(["feature/a", "feature/b"]);
    });

    it("AC-dashboard-23: keeps both attempts of a run that was run again", async () => {
        const root = repository();
        const hub = github([
            {
                runId: 2,
                attempt: 1,
                createdAt: "2026-11-20T10:00:00Z",
                branch: "feature/a",
                records: [full("2026-11-20T09:59:00.000Z", "red")],
            },
            { runId: 2, attempt: 2, createdAt: "2026-11-20T11:00:00Z", branch: "feature/a", records: [full("2026-11-20T10:59:00.000Z")] },
        ]);

        await syncCi(root, NOW, hub.run);

        expect(readCiRuns(root).map((record) => record.verdict)).toEqual(["red", "green"]);
    });

    it("AC-dashboard-23: drops a record that is not a run of the gate, so a foreign artifact cannot break or forge the page", async () => {
        const root = repository();
        const forged = { ...full("2026-11-20T09:58:00.000Z"), excepted: { hooks: "<img src=x>" } } as unknown as RunRecord;
        const shapeless = { at: "2026-11-20T09:57:00.000Z" } as unknown as RunRecord;
        const hub = github([
            {
                runId: 2,
                createdAt: "2026-11-20T10:00:00Z",
                branch: "feature/a",
                records: [shapeless, forged, full("2026-11-20T09:59:00.000Z")],
            },
        ]);

        const view = await syncCi(root, NOW, hub.run);

        expect(view.state).toBe("synced");
        expect(readCiRuns(root).map((record) => record.at)).toEqual(["2026-11-20T09:59:00.000Z"]);
    });

    it("AC-dashboard-23: two readers at once lose no run: the one that finishes last keeps what the other wrote", async () => {
        const root = repository();
        const uploads = [
            { runId: 2, createdAt: "2026-11-20T10:00:00Z", branch: "feature/a", records: [full("2026-11-20T09:59:00.000Z")] },
            { runId: 3, createdAt: "2026-11-21T10:00:00Z", branch: "feature/b", records: [full("2026-11-21T09:59:00.000Z")] },
        ];
        const hub = github(uploads);
        let other: Promise<unknown> | null = null;
        const slow: Gh = async (folder, args) => {
            if (args[0] === "run" && args[2] === "3") {
                other ??= syncCi(root, NOW, github(uploads).run);
                await other;
                return { ok: false, stdout: "", stderr: "connection reset" };
            }
            return hub.run(folder, args);
        };

        await syncCi(root, NOW, slow);
        const after = github(uploads);
        await syncCi(root, NOW, after.run);

        expect(
            readCiRuns(root)
                .map((record) => record.branch)
                .toSorted(),
        ).toEqual(["feature/a", "feature/b"]);
        expect(syncedTo(root)).toBe("2026-11-21T10:00:00Z");
        expect(after.downloads()).toEqual([]);
    });
});
