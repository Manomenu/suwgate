import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { oneClock } from "./oneClock.ts";
import { findingsOf, gitRepository, shown } from "../repository/testRepository.ts";

describe("one-clock", () => {
    it.each([
        ['"UPDATE runs SET ended_at = now() WHERE id = @id"', true],
        ['"SELECT NOW()"', true],
        ['"WHERE day = CURRENT_DATE"', true],
        ['"INSERT INTO t (at) VALUES (clock_timestamp())"', true],
        ['"SELECT current_timestamp"', true],
        ['"UPDATE runs SET ended_at = @now WHERE id = @id"', false],
        ["var now = clock.GetUtcNow();", false],
        ["public DateTimeOffset Now() => clock.GetUtcNow();", false],
        ["var span = at.TimeOfDay;", false],
        ["var localTime = clock.GetLocalNow();", false],
        ["LocalTime open = new(9, 30);", false],
    ])("judges the C# line %s", async (line, found) => {
        const findings = await findingsOf(oneClock, { "Store.cs": line }, { profiles: ["database"] });
        expect(findings.length > 0).toBe(found);
    });

    it.each([
        ["const today = new Date();", true],
        ["const at = Date.now();", true],
        ["const now = Temporal.Now.instant();", true],
        ["const day = new Date(at);", false],
        ["const day = new Date(2025, 9, 28);", false],
    ])("judges the web line %s", async (line, found) => {
        const findings = await findingsOf(oneClock, { "src/when.ts": line }, { profiles: ["web"] });
        expect(findings.length > 0).toBe(found);
    });

    it("leaves the web tests out and reads only src/ of the web app", async () => {
        const files = {
            "App.Web/src/a.ts": "new Date()",
            "App.Web/src/a.test.ts": "new Date()",
            "App.Web/src/b.e2e.ts": "Date.now()",
            "App.Web/e2e/prices.ts": "new Date()",
        };

        expect(shown(await findingsOf(oneClock, files, { profiles: ["web"], directories: { web: "App.Web" } }))).toEqual([
            "App.Web/src/a.ts:1",
        ]);
    });

    it("reads a script only when the branch adds it, staged or not, in any case of SQL, because a migration on master never changes", async () => {
        const root = gitRepository({ "Migrations/up/0001_journal.sql": "at timestamptz NOT NULL DEFAULT now()" });
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"], { cwd: root });
        execFileSync("git", ["branch", "-M", "master"], { cwd: root });
        execFileSync("git", ["checkout", "-qb", "feature"], { cwd: root });
        writeFileSync(`${root}/Migrations/up/0002_runs.sql`, "ended_at timestamptz DEFAULT now()");
        execFileSync("git", ["add", "-A"], { cwd: root });
        writeFileSync(`${root}/Migrations/up/0003_days.sql`, "SELECT Now()");
        const files = {
            "Migrations/up/0001_journal.sql": "DEFAULT now()",
            "Migrations/up/0002_runs.sql": "DEFAULT now()",
            "Migrations/up/0003_days.sql": "SELECT Now()",
        };

        expect(shown(await findingsOf(oneClock, files, { root, profiles: ["database"] }))).toEqual([
            "Migrations/up/0002_runs.sql:1",
            "Migrations/up/0003_days.sql:1",
        ]);
    });

    it("leaves out a script that master has, also while master is being merged into the branch", async () => {
        const root = gitRepository({ "Migrations/up/0001_journal.sql": "at timestamptz NOT NULL" });
        const commit = (message: string) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", message], { cwd: root });
        commit("first");
        execFileSync("git", ["branch", "-M", "master"], { cwd: root });
        execFileSync("git", ["checkout", "-qb", "feature"], { cwd: root });
        writeFileSync(`${root}/Migrations/up/0002_runs.sql`, "ended_at timestamptz");
        execFileSync("git", ["add", "-A"], { cwd: root });
        commit("feature");
        execFileSync("git", ["checkout", "-q", "master"], { cwd: root });
        writeFileSync(`${root}/Migrations/up/0003_days.sql`, "DEFAULT now()");
        execFileSync("git", ["add", "-A"], { cwd: root });
        commit("master moves on");
        execFileSync("git", ["checkout", "-q", "feature"], { cwd: root });
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "merge", "--no-commit", "-q", "master"], { cwd: root });
        const files = { "Migrations/up/0002_runs.sql": "ended_at timestamptz", "Migrations/up/0003_days.sql": "DEFAULT now()" };

        expect(await findingsOf(oneClock, files, { root, profiles: ["database"] })).toEqual([]);
    });

    it("says how to pass the clock", async () => {
        const [sql] = await findingsOf(oneClock, { "Store.cs": '"now()"' }, { profiles: ["database"] });
        const [web] = await findingsOf(oneClock, { "src/a.ts": "new Date()" }, { profiles: ["web"] });

        expect(sql?.message).toContain("@now");
        expect(web?.message).toContain("server's clock");
    });
});
