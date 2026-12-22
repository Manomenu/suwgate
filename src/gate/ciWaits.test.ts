import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { Gh } from "./ciHistory.ts";
import { readCiWaits, syncCiWaits } from "./ciWaits.ts";

const NOW = new Date("2026-12-03T12:00:00.000Z");
const folders: string[] = [];

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function repository(): string {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-ci-waits-"));
    folders.push(root);
    execFileSync("git", ["init", "-q", "-b", "master", root]);
    return root;
}

function ciRun(id: number, created: string, more: Record<string, unknown> = {}) {
    return {
        id,
        workflow_id: 5,
        head_branch: "feature/a",
        head_sha: `sha-${id}`,
        status: "completed",
        conclusion: "success",
        run_attempt: 1,
        created_at: created,
        run_started_at: created,
        updated_at: new Date(Date.parse(created) + 10 * 60_000).toISOString(),
        ...more,
    };
}

const JOBS = [
    {
        name: "gate",
        runner_name: "r1",
        created_at: "2026-12-01T10:00:00Z",
        started_at: "2026-12-01T10:04:00Z",
        completed_at: "2026-12-01T10:09:00Z",
    },
    {
        name: "skipped",
        runner_name: "",
        created_at: "2026-12-01T10:00:00Z",
        started_at: "2026-12-01T10:00:00Z",
        completed_at: "2026-12-01T10:03:00Z",
    },
];

function github(runs: readonly ReturnType<typeof ciRun>[], attempts: Record<string, unknown> = {}, jobs: readonly unknown[] = JOBS) {
    const calls: string[] = [];
    const run: Gh = (_root, args) => {
        const address = args[1] ?? "";
        calls.push(address);
        const page = Number(/&page=(\d+)/.exec(address)?.[1]);
        const answer = address.includes("/jobs?")
            ? { jobs }
            : address.includes("/attempts/")
              ? attempts[address.slice(address.indexOf("runs/"))]
              : { workflow_runs: runs.slice((page - 1) * 100, page * 100) };
        return Promise.resolve({
            ok: answer !== undefined,
            stdout: JSON.stringify(answer ?? null),
            stderr: answer === undefined ? "gone" : "",
        });
    };
    return { run, calls };
}

describe("how long a branch waited for CI", () => {
    it("AC-dashboard-40: keeps each finished run with its branch, start, end, conclusion and the time its machines worked, and reads one still running again the next time", async () => {
        const root = repository();
        const running = ciRun(2, "2026-12-02T10:00:00Z", { status: "in_progress", conclusion: null });

        expect(await syncCiWaits(root, NOW, github([running, ciRun(1, "2026-12-01T10:00:00Z")]).run)).toBe("");
        expect(readCiWaits(root)).toEqual([
            {
                workflow: 5,
                run: 1,
                attempt: 1,
                branch: "feature/a",
                commit: "sha-1",
                from: "2026-12-01T10:00:00Z",
                to: "2026-12-01T10:10:00.000Z",
                conclusion: "success",
                jobs: [{ from: "2026-12-01T10:04:00Z", to: "2026-12-01T10:09:00Z" }],
            },
        ]);

        await syncCiWaits(root, NOW, github([ciRun(2, "2026-12-02T10:00:00Z", { conclusion: "failure" })]).run);
        expect(readCiWaits(root).map((wait) => [wait.run, wait.conclusion])).toEqual([
            [1, "success"],
            [2, "failure"],
        ]);
    });

    it("AC-dashboard-40: keeps every attempt of a run that was run again", async () => {
        const root = repository();
        const again = ciRun(1, "2026-12-01T10:00:00Z", {
            run_attempt: 2,
            run_started_at: "2026-12-01T11:00:00Z",
            updated_at: "2026-12-01T11:05:00Z",
        });
        const first = ciRun(1, "2026-12-01T10:00:00Z", { conclusion: "failure" });

        await syncCiWaits(root, NOW, github([again], { "runs/1/attempts/1": first }).run);

        expect(readCiWaits(root).map((wait) => [wait.attempt, wait.from, wait.conclusion])).toEqual([
            [2, "2026-12-01T11:00:00Z", "success"],
            [1, "2026-12-01T10:00:00Z", "failure"],
        ]);
    });

    it("AC-dashboard-23: asks only for the pages newer than what it read and the jobs it does not have, and drops what is older than 90 days", async () => {
        const root = repository();
        const old = Array.from({ length: 150 }, (_, index) =>
            ciRun(1000 - index, new Date(Date.parse("2026-11-20T00:00:00Z") - index * 3_600_000).toISOString()),
        );
        const first = github(old);
        await syncCiWaits(root, NOW, first.run);
        const second = github([ciRun(2000, "2026-12-03T10:00:00Z"), ...old]);
        await syncCiWaits(root, NOW, second.run);
        const kept = readCiWaits(root).length;
        await syncCiWaits(root, new Date("2027-02-25T00:00:00Z"), github([]).run);

        expect([first, second].map(({ calls }) => [calls.filter((call) => call.includes("&page=")).length, calls.length])).toEqual([
            [2, 152],
            [1, 2],
        ]);
        expect(kept).toBe(151);
        expect(readCiWaits(root).map((wait) => wait.run)).toEqual([2000]);
    });

    it("AC-dashboard-25: keeps what it read and says why when GitHub cannot answer", async () => {
        const root = repository();
        await syncCiWaits(root, NOW, github([ciRun(1, "2026-12-01T10:00:00Z")]).run);

        const reason = await syncCiWaits(root, NOW, () => Promise.resolve({ ok: false, stdout: "", stderr: "not logged in\n" }));

        expect(reason).toBe("not logged in");
        expect(readCiWaits(root)).toHaveLength(1);
    });
});
