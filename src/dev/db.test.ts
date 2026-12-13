import { describe, expect, it } from "vitest";

import { dbArgv, databaseUrl, orphanDatabases, parseDb, pruneDatabases, runDb, START_DAEMON } from "./db.ts";
import { UsageError } from "./process.ts";
import { fakeExec, recordingIo, settingsOf } from "./testing.ts";

const COMPOSE = ["docker", "compose", "-f", "/repo/compose.yaml", "--profile", "db"];

describe("dev db: arguments", () => {
    it.each([
        [["up"], { kind: "up" }],
        [["status"], { kind: "status" }],
        [["prune"], { kind: "prune" }],
        [["reset"], { kind: "reset", yes: false }],
        [["reset", "--yes"], { kind: "reset", yes: true }],
        [["psql", "-d", "postgres", "-c", "select 1"], { kind: "psql", args: ["-d", "postgres", "-c", "select 1"] }],
    ])("reads %j", (args, expected) => {
        expect(parseDb(args)).toEqual(expected);
    });

    it.each([[[]], [["nope"]], [["up", "now"]], [["reset", "--force"]]])("refuses %j with the usage", (args) => {
        expect(() => parseDb(args)).toThrow(UsageError);
    });
});

describe("dev db: the commands built", () => {
    const settings = settingsOf({ name: "myapp", compose: { extraServices: ["mail"] } });

    it("starts the database and the extra services, and waits", () => {
        expect(dbArgv(settings, { kind: "up" }, true)).toEqual([...COMPOSE, "up", "-d", "--wait", "db", "mail"]);
    });

    it("asks for a terminal in psql only when there is one", () => {
        const psql = { kind: "psql", args: ["-c", "select 1"] } as const;
        expect(dbArgv(settings, psql, true)).toEqual([...COMPOSE, "exec", "db", "psql", "-U", "myapp", "-d", "myapp", "-c", "select 1"]);
        expect(dbArgv(settings, psql, false)).toContain("-T");
    });

    it("stops, resets, follows the log and lists", () => {
        expect(dbArgv(settings, { kind: "down" }, true)).toEqual([...COMPOSE, "stop", "db", "mail"]);
        expect(dbArgv(settings, { kind: "reset", yes: true }, true)).toEqual([...COMPOSE, "down", "--volumes"]);
        expect(dbArgv(settings, { kind: "logs" }, true)).toEqual([...COMPOSE, "logs", "-f", "db"]);
        expect(dbArgv(settings, { kind: "status" }, true)).toEqual([...COMPOSE, "ps", "-a", "db", "mail"]);
    });

    it("prints the address with the port of the settings", () => {
        expect(databaseUrl(settingsOf({ name: "alfusion", portOffset: 60 }))).toBe(
            "postgresql://alfusion:alfusion@localhost:5593/alfusion",
        );
    });
});

describe("dev db: running", () => {
    const settings = settingsOf();

    it("prints the address after up", async () => {
        const { exec, calls } = fakeExec();
        const { io, out } = recordingIo();
        const status = await runDb({ kind: "up" }, { settings, exec, io, interactive: true, ask: () => Promise.resolve("") });
        expect(status).toBe(0);
        expect(out).toEqual(["postgresql://myapp:myapp@localhost:5533/myapp"]);
        expect(calls.map((call) => call.options)).toEqual([{ quiet: true }, { quiet: true }]);
    });

    it("says what to look at when up fails while docker answers", async () => {
        const { exec } = fakeExec((argv) => ({ status: argv.includes("info") ? 0 : 1 }));
        const { io } = recordingIo();
        await expect(runDb({ kind: "up" }, { settings, exec, io, interactive: true, ask: () => Promise.resolve("") })).rejects.toThrow(
            "postgres did not start; see: docker compose -f /repo/compose.yaml --profile db logs db",
        );
    });

    it("starts the docker daemon itself where it can, and says how to start it where it cannot", async () => {
        const started = fakeExec((argv) => ({ status: argv[1] === "info" ? 1 : 0 }));
        const { io } = recordingIo();
        const environment = { settings, io, interactive: true, ask: () => Promise.resolve("") };
        expect(await runDb({ kind: "up" }, { ...environment, exec: started.exec })).toBe(0);
        expect(started.calls.map((call) => (call.argv[0] === "sh" ? "start" : call.argv[1]))).toEqual(["info", "start", "compose"]);
        expect(started.calls[1]?.argv).toEqual(START_DAEMON);
        const refused = fakeExec((argv) => ({ status: argv[1] === "info" || argv[0] === "sh" ? 1 : 0 }));
        await expect(runDb({ kind: "up" }, { ...environment, exec: refused.exec })).rejects.toThrow(
            "docker answers nothing, so its daemon is not running: start it",
        );
        expect(refused.calls).toHaveLength(2);
    });

    it("deletes nothing unless the answer is y", async () => {
        const { exec, calls } = fakeExec();
        const { io, out } = recordingIo();
        const environment = { settings, exec, io, interactive: true, ask: () => Promise.resolve("n") };
        expect(await runDb({ kind: "reset", yes: false }, environment)).toBe(1);
        expect(calls).toHaveLength(0);
        expect(out).toEqual(["nothing deleted"]);
        expect(await runDb({ kind: "reset", yes: false }, { ...environment, ask: () => Promise.resolve("y") })).toBe(0);
        expect(calls).toHaveLength(1);
    });

    it("does not ask with --yes", async () => {
        const { exec, calls } = fakeExec();
        const { io } = recordingIo();
        await runDb(
            { kind: "reset", yes: true },
            { settings, exec, io, interactive: false, ask: () => Promise.reject(new Error("asked")) },
        );
        expect(calls).toHaveLength(1);
    });
});

describe("dev db prune: the databases of worktrees that are gone", () => {
    const databases = [
        "postgres",
        "myapp",
        "myapp_e2e",
        "myapp_test",
        "myapp_e2e_notes_123",
        "myapp_test_notes_123",
        "myapp_e2e_gone_456",
        "myapp_test_gone_456",
        "myapp_e2e_manual",
        "other_e2e_gone_456",
    ];

    it("are the test and e2e databases of this app for the recorded worktrees that are gone", () => {
        expect(orphanDatabases(databases, "myapp", ["gone_456"])).toEqual(["myapp_e2e_gone_456", "myapp_test_gone_456"]);
    });

    it("are dropped one by one, each named", async () => {
        const { exec, calls } = fakeExec((argv) => (argv.includes("-At") ? { stdout: `${databases.join("\n")}\n` } : {}));
        const { io, out } = recordingIo();

        expect(await pruneDatabases(settingsOf(), exec, io, ["gone_456"])).toBe(0);
        expect(calls.slice(1).map((call) => call.argv.at(-1))).toEqual([
            'DROP DATABASE IF EXISTS "myapp_e2e_gone_456" WITH (FORCE)',
            'DROP DATABASE IF EXISTS "myapp_test_gone_456" WITH (FORCE)',
        ]);
        expect(out).toEqual(["dropped myapp_e2e_gone_456: its worktree is gone", "dropped myapp_test_gone_456: its worktree is gone"]);
    });

    it("says to start the database when psql cannot list them", async () => {
        const { exec } = fakeExec(() => ({ status: 2 }));
        const { io } = recordingIo();

        await expect(pruneDatabases(settingsOf(), exec, io, [])).rejects.toThrow("is the database up");
    });
});

describe("dev db: a database of the repository's own commands", () => {
    const settings = settingsOf({
        name: "suwchatbot",
        database: { up: "scripts/.internal/db.sh up", psql: "scripts/.internal/db.sh psql" },
    });
    const environment = (exec: ReturnType<typeof fakeExec>["exec"], io: ReturnType<typeof recordingIo>["io"]) => ({
        settings,
        exec,
        io,
        interactive: false,
        ask: () => Promise.resolve(""),
    });

    it("runs dev.database.up in the repository root instead of compose, its output on stderr, then prints the address", async () => {
        const { exec, calls } = fakeExec();
        const { io, out } = recordingIo();

        expect(await runDb({ kind: "up" }, environment(exec, io))).toBe(0);
        expect(calls[0]).toEqual({ argv: ["bash", "-c", "{ scripts/.internal/db.sh up\n} >&2"], options: { cwd: "/repo" } });
        expect(out).toEqual(["postgresql://suwchatbot:suwchatbot@localhost:5533/suwchatbot"]);
    });

    it("hands psql's arguments to dev.database.psql", async () => {
        const { exec, calls } = fakeExec();
        const { io } = recordingIo();

        await runDb({ kind: "psql", args: ["-d", "postgres", "-c", "select 1"] }, environment(exec, io));

        expect(calls[0]?.argv).toEqual(["bash", "-c", 'scripts/.internal/db.sh psql "$@"', "suwgate", "-d", "postgres", "-c", "select 1"]);
    });

    it("names the failed command, and refuses the commands that are the repository's own", async () => {
        const { io } = recordingIo();

        await expect(runDb({ kind: "up" }, environment(fakeExec(() => ({ status: 1 })).exec, io))).rejects.toThrow(
            "the database did not start: scripts/.internal/db.sh up failed (exit 1)",
        );
        await expect(runDb({ kind: "down" }, environment(fakeExec().exec, io))).rejects.toThrow(
            "this repository runs its database with its own commands, dev.database.up (scripts/.internal/db.sh up) and dev.database.psql (scripts/.internal/db.sh psql) in suwgate.yml, so down is the repository's own too",
        );
    });
});
