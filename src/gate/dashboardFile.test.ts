import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { git, temporaryFolder } from "../testRepository.ts";
import { CLI, libraryOnMaster, run, suwgate } from "./dashboardTesting.ts";

function seedHistory(root: string): string {
    const file = path.join(root, ".git", "suwgate-runs.jsonl");
    const at = new Date(new Date().getTime() - 3_600_000).toISOString();
    writeFileSync(file, `${JSON.stringify(run({ at, verdict: "red", branch: "feature/seed", guards: { hooks: 1 } }))}\n`);
    return file;
}

describe("suwgate dashboard", () => {
    it("AC-dashboard-1: writes one HTML file in the git common directory, prints its path and shows the panel and every question", () => {
        const root = libraryOnMaster();
        seedHistory(root);

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(result.out).toBe(path.join(root, ".git", "suwgate-dashboard.html"));
        const html = readFileSync(result.out, "utf8");
        for (const id of ["attention", "cost", "work", "rounds", "asked", "structure", "findings", "exceptions"])
            expect(html).toContain(`<section id="${id}"`);
        expect(html).toContain("last 90 days");
    });

    it("AC-dashboard-2: changes nothing but its file: no run is appended and the working tree stays clean", () => {
        const root = libraryOnMaster();
        const history = seedHistory(root);
        const before = readFileSync(history, "utf8");

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(readFileSync(history, "utf8")).toBe(before);
        expect(git(root, "status", "--porcelain")).toBe("");
    });

    it("AC-dashboard-7: succeeds and says once that the wall was not checked when GitHub does not answer", () => {
        const root = libraryOnMaster();

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(0);
        expect(readFileSync(result.out, "utf8").match(/the wall was not checked/g)).toHaveLength(1);
    });

    it("AC-dashboard-10: writes the page with no recorded runs and says no data in every question", () => {
        const root = libraryOnMaster();

        const html = readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8");

        expect(html.match(/No data/g)?.length).toBeGreaterThanOrEqual(5);
    });

    it("AC-dashboard-25: makes the page when GitHub cannot be asked and says why, and asks GitHub nothing with --no-ci", () => {
        const root = libraryOnMaster();
        seedHistory(root);
        const origin = path.join(temporaryFolder(), "no-github-origin.git");
        git(root, "clone", "-q", "--bare", root, origin);
        git(origin, "branch", "suwgate-history", "master");
        git(root, "remote", "add", "origin", origin);

        const notAsked = readFileSync(suwgate(root, "dashboard", "--no-ci").out, "utf8");
        const fetchedOffline = git(root, "for-each-ref", "refs/suwgate/");
        const asked = readFileSync(suwgate(root, "dashboard").out, "utf8");

        expect(asked).toContain("CI runs were not read: ");
        expect(asked).toContain("pull requests were not read: ");
        expect(notAsked).toContain("CI not asked (--no-ci)");
        expect(notAsked).toContain("pull requests not asked (--no-ci)");
        expect(notAsked).not.toContain("were not read");
        expect(existsSync(path.join(root, ".git", "suwgate-ci-runs.jsonl"))).toBe(false);
        expect(fetchedOffline).toBe("");
    });

    it("AC-dashboard-11: changes the period of every number with --days and writes where --out says", () => {
        const root = libraryOnMaster();
        const target = path.join(temporaryFolder(), "elsewhere.html");

        const result = suwgate(root, "dashboard", "--days", "7", "--out", target, "--no-ci");

        expect(result.out).toBe(target);
        expect(readFileSync(target, "utf8")).toContain("last 7 days");
        expect(suwgate(root, "dashboard", "--days", "0").exitCode).toBe(2);
        expect(suwgate(root, "dashboard", "--days", "91").err).toContain("from 1 to 90");
    });

    it("AC-dashboard-28: refuses --serve and --port, says the page is a file and names the command that writes it", () => {
        const root = libraryOnMaster();

        for (const args of [["--serve"], ["--port", "4780"], ["--serve", "--port", "4780"]]) {
            const result = suwgate(root, "dashboard", ...args);
            expect(result.exitCode).toBe(2);
            expect(result.err).toContain("the page is a file now, with no live mode: run suwgate dashboard --open");
        }
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
    });

    it("AC-dashboard-28: --open writes the page and opens it with the platform's opener", () => {
        const root = libraryOnMaster();
        const bin = path.join(temporaryFolder(), "open-bin");
        const opened = path.join(temporaryFolder(), "opened.txt");
        mkdirSync(bin, { recursive: true });
        for (const opener of ["xdg-open", "open"])
            writeFileSync(path.join(bin, opener), `#!/bin/sh\nprintf '%s' "$1" > '${opened}'\n`, { mode: 0o755 });
        const page = path.join(root, ".git", "suwgate-dashboard.html");

        const result = spawnSync(process.execPath, [CLI, "dashboard", "--no-ci", "--open"], {
            cwd: root,
            encoding: "utf8",
            env: { ...process.env, CI: "", PATH: `${bin}:${process.env["PATH"] ?? ""}` },
        });

        expect([result.status, result.stdout.trim()]).toEqual([0, page]);
        expect(readFileSync(opened, "utf8")).toBe(page);
    });

    it("exits 2 with the configuration problems and writes no file when suwgate.yml is not valid", () => {
        const root = libraryOnMaster("profiles: [nonsense]\n");

        const result = suwgate(root, "dashboard");

        expect(result.exitCode).toBe(2);
        expect(result.err).toContain("suwgate dashboard: suwgate.yml is not valid:");
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
    });

    it("AC-dashboard-21: dashboard --json prints the data as one object, writes no file and keeps the history as it was", () => {
        const root = libraryOnMaster();
        const history = seedHistory(root);
        const before = readFileSync(history, "utf8");

        const result = suwgate(root, "dashboard", "--json", "--days", "7", "--no-ci");

        expect(result.exitCode).toBe(0);
        const json = JSON.parse(result.out) as { schemaVersion: number; days: number };
        expect([json.schemaVersion, json.days]).toEqual([9, 7]);
        expect(existsSync(path.join(root, ".git", "suwgate-dashboard.html"))).toBe(false);
        expect(readFileSync(history, "utf8")).toBe(before);
        expect(suwgate(root, "dashboard", "--json", "--out", path.join(temporaryFolder(), "x.html")).exitCode).toBe(2);
    });
});
