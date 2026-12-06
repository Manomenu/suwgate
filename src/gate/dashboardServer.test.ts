import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { liveSources, type DashboardRequest } from "./dashboardFile.ts";
import { startDashboardServer, type DashboardServer } from "./dashboardServer.ts";
import { fakeCatalog, run } from "./dashboardTesting.ts";

let parent = "";
let counter = 0;
const servers: DashboardServer[] = [];

beforeAll(() => {
    parent = mkdtempSync(path.join(tmpdir(), "suwgate-serve-"));
});

afterEach(async () => {
    for (const server of servers.splice(0)) await server.close();
});

afterAll(() => {
    rmSync(parent, { recursive: true, force: true });
});

function fixture() {
    counter += 1;
    const root = path.join(parent, `repo-${counter}`);
    execFileSync("git", ["init", "-q", "-b", "master", root]);
    writeFileSync(path.join(root, "suwgate.yml"), "profiles: [library]\n");
    const clock = { now: new Date("2026-12-02T10:00:00.000Z"), doctorCalls: 0 };
    const dashboardRequest: DashboardRequest = {
        cwd: root,
        days: 30,
        out: undefined,
        now: () => clock.now,
        ci: () => Promise.resolve({ state: "off" as const, syncedTo: null, reason: "" }),
        catalog: fakeCatalog,
        extraFiles: [],
        wall: () => {
            clock.doctorCalls += 1;
            return Promise.resolve([{ name: "force pushes blocked", state: "holds", detail: "" }]);
        },
        criterionIds: () => [],
        plugin: () => null,
        garden: () => null,
        timing: () => ({
            work: [],
            workMs: 0,
            waiting: { permission: { times: 0, totalMs: 0 }, turn: { times: 0, totalMs: 0 } },
            background: {},
        }),
    };
    return { root, clock, dashboardRequest };
}

async function serve(dashboardRequest: DashboardRequest, port = 0, fallbacks = 0): Promise<DashboardServer> {
    const sources = liveSources(dashboardRequest);
    if ("exitCode" in sources) throw new Error(sources.text);
    const server = await startDashboardServer({ port, fallbacks, ...sources });
    servers.push(server);
    return server;
}

function send(port: number, options: { method?: string; path?: string; host?: string } = {}): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        const outgoing = request(
            {
                host: "127.0.0.1",
                port,
                method: options.method ?? "GET",
                path: options.path ?? "/",
                headers: { host: options.host ?? `127.0.0.1:${port}` },
            },
            (response) => {
                let body = "";
                response.on("data", (chunk: Buffer) => (body += chunk.toString()));
                response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
            },
        );
        outgoing.on("error", reject);
        outgoing.end();
    });
}

function append(root: string, line: object): void {
    appendFileSync(path.join(root, ".git", "suwgate-runs.jsonl"), `${JSON.stringify(line)}\n`);
}

const at = "2026-12-02T09:00:00.000Z";

describe("suwgate dashboard --serve", () => {
    it("AC-dashboard-17: serves the page at a local address and shows the data of the moment of each load", async () => {
        const { root, dashboardRequest } = fixture();
        const server = await serve(dashboardRequest);

        const first = await send(server.port);
        append(root, run({ at, verdict: "red", branch: "feature/live", guards: { hooks: 1 } }));
        const second = await send(server.port);

        expect(first.status).toBe(200);
        expect(first.body).toContain("No runs recorded in the last 30 days");
        expect(second.body).toContain("hooks stopped the gate 1 time");
        expect(second.body).toContain("feature/live");
    });

    it("AC-dashboard-17: takes the next free port when the port is taken, and fails clearly when none is free", async () => {
        const { dashboardRequest } = fixture();
        const first = await serve(dashboardRequest);

        const next = await serve(dashboardRequest, first.port, 5);

        expect(next.port).toBeGreaterThan(first.port);
        expect((await send(next.port)).status).toBe(200);
        await expect(serve(dashboardRequest, first.port, 0)).rejects.toThrow(`the ports ${first.port} to ${first.port} are all in use`);
    });

    it("AC-dashboard-17: stops listening when closed", async () => {
        const { dashboardRequest } = fixture();
        const server = await serve(dashboardRequest);

        await server.close();

        await expect(send(server.port)).rejects.toThrow();
    });

    it("AC-dashboard-18: changes the fingerprint and shows a new run, a new cleaning trace and a configuration change without a reload", async () => {
        const { root, dashboardRequest } = fixture();
        const withGarden: DashboardRequest = {
            ...dashboardRequest,
            garden: (file) => (file === null ? null : { at, branch: "master", found: { docs: 4 } }),
        };
        const server = await serve(withGarden);
        const before = (await send(server.port, { path: "/version" })).body;
        await send(server.port);
        const settled = (await send(server.port, { path: "/version" })).body;

        append(root, run({ at, branch: "feature/new-run" }));
        const afterRun = (await send(server.port, { path: "/version" })).body;
        writeFileSync(
            path.join(root, "suwgate.yml"),
            "profiles: [library]\nexceptions:\n  - guard: core-guard\n    target: a.md\n    reason: the reason from a changed configuration\n",
        );
        const afterConfig = (await send(server.port, { path: "/version" })).body;
        writeFileSync(path.join(root, ".git", "suwgate-garden.jsonl"), `${JSON.stringify({ at, branch: "master", found: { docs: 4 } })}\n`);
        const afterGarden = (await send(server.port, { path: "/version" })).body;

        expect(before).not.toBe(settled);
        expect(new Set([settled, afterRun, afterConfig, afterGarden]).size).toBe(4);
        const page = (await send(server.port)).body;
        expect(page).toContain("feature/new-run");
        expect(page).toContain("the reason from a changed configuration");
        expect(page).toContain("4 items found");
    });

    it("AC-dashboard-18: rolls the fingerprint over with the UTC date", async () => {
        const { clock, dashboardRequest } = fixture();
        const server = await serve(dashboardRequest);
        const today = (await send(server.port, { path: "/version" })).body;

        clock.now = new Date("2026-12-03T00:10:00.000Z");

        expect((await send(server.port, { path: "/version" })).body).not.toBe(today);
    });

    it("AC-dashboard-18: carries a script that polls /version every 3 seconds and keeps opened parts open and the scroll position", async () => {
        const { dashboardRequest } = fixture();
        const server = await serve(dashboardRequest);

        await send(server.port);
        const page = (await send(server.port)).body;
        const version = (await send(server.port, { path: "/version" })).body;

        expect(page).toContain('fetch("/version"');
        expect(page).toContain("setInterval(tick, 3000)");
        expect(page).toContain("DOMParser");
        expect(page).toContain("d.open = true");
        expect(page).toContain("window.scrollTo(0, y)");
        expect(page).toContain("not live: the server stopped");
        expect(page).toContain('id="part-runs"');
        expect(page).toMatch(/data-version="[0-9a-f]{16}"/);
        expect(page).toContain(`data-version="${version}"`);
        expect(page).not.toMatch(/<form|<button|<input/);
    });

    it("AC-dashboard-19: listens on 127.0.0.1, refuses other methods and other hosts, and writes nothing", async () => {
        const { root, dashboardRequest } = fixture();
        const server = await serve(dashboardRequest);

        const post = await send(server.port, { method: "POST" });
        const put = await send(server.port, { method: "PUT", path: "/version" });
        const foreign = await send(server.port, { host: "evil.example" });
        const missing = await send(server.port, { path: "/nothing" });

        expect([post.status, put.status, foreign.status, missing.status]).toEqual([405, 405, 403, 404]);
        expect(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" })).toBe("?? suwgate.yml\n");
        expect(() => execFileSync("test", ["-e", path.join(root, ".git", "suwgate-runs.jsonl")])).toThrow();
    });

    it("AC-dashboard-19: asks GitHub for the wall at most once per 5 minutes and says when it was checked", async () => {
        const { clock, dashboardRequest } = fixture();
        const server = await serve(dashboardRequest);

        const first = await send(server.port);
        await send(server.port);
        expect(clock.doctorCalls).toBe(1);
        expect(first.body).toContain("Checked 2 Dec 2026 10:00 UTC");

        clock.now = new Date("2026-12-02T10:04:59.000Z");
        await send(server.port);
        expect(clock.doctorCalls).toBe(1);

        clock.now = new Date("2026-12-02T10:05:00.000Z");
        const refreshed = await send(server.port);
        expect(clock.doctorCalls).toBe(2);
        expect(refreshed.body).toContain("Checked 2 Dec 2026 10:05 UTC");
    });

    it("AC-dashboard-19: makes a refreshed wall result reach an open page through the fingerprint", async () => {
        const { clock, dashboardRequest } = fixture();
        const server = await serve(dashboardRequest);
        await send(server.port);
        const cached = (await send(server.port, { path: "/version" })).body;

        clock.now = new Date("2026-12-02T10:05:00.000Z");
        const due = (await send(server.port, { path: "/version" })).body;
        await send(server.port);
        const refreshed = (await send(server.port, { path: "/version" })).body;

        expect(new Set([cached, due, refreshed]).size).toBe(3);
    });
});
