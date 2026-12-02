import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { Failure, UsageError } from "./process.ts";
import { parseSlowTests, RESULTS_FOLDER, runSlowTests, slowest, type SlowTestsSteps, type TestTime } from "./slowTests.ts";
import { recordingIo } from "./testing.ts";

const folders: string[] = [];

const TIMES: Readonly<Record<string, TestTime[]>> = {
    "dotnet-test": [
        { seconds: 0.5, name: "Notes.Add" },
        { seconds: 62.5, name: "Notes.Wait for the server" },
    ],
    e2e: [{ seconds: 12, name: "notes saves" }],
    "unit-tests": [
        { seconds: 0.01, name: "a" },
        { seconds: 0.02, name: "b" },
        { seconds: 0.03, name: "c" },
    ],
};

function steps(available: readonly string[], statuses: Readonly<Record<string, number>> = {}) {
    const root = mkdtempSync(path.join(tmpdir(), "suwgate-slow-tests-"));
    folders.push(root);
    const ran: { id: string; runFolder: string }[] = [];
    const fake: SlowTestsSteps = {
        root,
        available,
        run: (id, runFolder) => {
            ran.push({ id, runFolder });
            return Promise.resolve({ exitCode: statuses[id] ?? 0, text: `output of ${id}` });
        },
        times: (_format, step) => TIMES[step] ?? null,
    };
    return { fake, root, ran };
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("dev slow-tests arguments", () => {
    it("takes an optional category and -n in any order", () => {
        expect(parseSlowTests([])).toEqual({ category: null, count: 10 });
        expect(parseSlowTests(["-n", "25"])).toEqual({ category: null, count: 25 });
        expect(parseSlowTests(["e2e"])).toEqual({ category: "e2e", count: 10 });
        expect(parseSlowTests(["unit", "-n", "3"])).toEqual({ category: "unit", count: 3 });
        expect(parseSlowTests(["-n", "3", "dotnet"])).toEqual({ category: "dotnet", count: 3 });
    });

    it("refuses anything else", () => {
        expect(() => parseSlowTests(["constructor"])).toThrow(UsageError);
        for (const args of [["-n"], ["-n", "0"], ["-n", "x"], ["25"], ["e2e", "unit"], ["python"], ["-n", "5", "6"]])
            expect(() => parseSlowTests(args)).toThrow(UsageError);
    });
});

describe("dev slow-tests output", () => {
    it("lists the slowest first with the count and the total of the category", () => {
        expect(slowest("dotnet", TIMES["dotnet-test"] ?? [], 1)).toEqual([
            "dotnet: 2 tests, total 63.0 s, the 1 slowest:",
            "  62.50 s  Notes.Wait for the server",
        ]);
        expect(slowest("unit", TIMES["unit-tests"] ?? [], 10)).toEqual([
            "unit: 3 tests, total 0.1 s, the 3 slowest:",
            "   0.03 s  c",
            "   0.02 s  b",
            "   0.01 s  a",
        ]);
    });

    it("runs the step of every category the repository has, each listed under its own heading", async () => {
        const { fake, root, ran } = steps(["guards", "unit-tests", "dotnet-test"]);
        const { io, out } = recordingIo();

        expect(await runSlowTests({ category: null, count: 2 }, { io, steps: fake })).toBe(0);

        expect(ran).toEqual([
            { id: "dotnet-test", runFolder: path.join(root, RESULTS_FOLDER, "dotnet") },
            { id: "unit-tests", runFolder: path.join(root, RESULTS_FOLDER, "unit") },
        ]);
        expect(out).toEqual([
            "dotnet: 2 tests, total 63.0 s, the 2 slowest:\n  62.50 s  Notes.Wait for the server\n   0.50 s  Notes.Add\n",
            "unit: 3 tests, total 0.1 s, the 2 slowest:\n   0.03 s  c\n   0.02 s  b\n",
        ]);
    });

    it("runs only the category asked for", async () => {
        const { fake, ran } = steps(["unit-tests", "e2e", "dotnet-test"]);
        const { io, out } = recordingIo();

        await runSlowTests({ category: "e2e", count: 10 }, { io, steps: fake });

        expect(ran.map((step) => step.id)).toEqual(["e2e"]);
        expect(out).toEqual(["e2e: 1 tests, total 12.0 s, the 1 slowest:\n  12.00 s  notes saves\n"]);
    });

    it("clears the reports of an earlier run before it runs", async () => {
        const { fake, root } = steps(["unit-tests"]);
        const run = fake.run;
        let existedBefore = true;
        fake.run = (id, runFolder) => {
            existedBefore = existsSync(path.join(runFolder, "old.json"));
            return run(id, runFolder);
        };

        await runSlowTests({ category: "unit", count: 1 }, { io: recordingIo().io, steps: fake });

        expect(existedBefore).toBe(false);
        expect(existsSync(path.join(root, RESULTS_FOLDER, "unit"))).toBe(true);
    });

    it("prints the lists first and exits 1 with the output of the step that failed", async () => {
        const { fake } = steps(["dotnet-test", "unit-tests"], { "dotnet-test": 1 });
        const { io, out, err } = recordingIo();

        const failure = await runSlowTests({ category: null, count: 1 }, { io, steps: fake }).catch((error: unknown) => error);

        expect(out).toHaveLength(2);
        expect(err).toContain("output of dotnet-test");
        expect(failure).toBeInstanceOf(Failure);
        expect((failure as Failure).exitCode).toBe(1);
        expect((failure as Failure).message).toContain("dotnet failed");
    });

    it("exits 1 when a failed step wrote no report", async () => {
        const { fake } = steps(["dotnet-test"], { "dotnet-test": 1 });
        fake.times = () => null;
        const { io, out, err } = recordingIo();

        const failure = await runSlowTests({ category: "dotnet", count: 1 }, { io, steps: fake }).catch((error: unknown) => error);

        expect(out).toEqual([]);
        expect(err).toContain("output of dotnet-test");
        expect((failure as Failure).exitCode).toBe(1);
    });

    it("says a step that exits 0 without a report ran no tests, shows why, and does not fail for it", async () => {
        const { fake } = steps(["e2e"]);
        fake.times = () => null;
        const { io, out, err } = recordingIo();

        expect(await runSlowTests({ category: "e2e", count: 1 }, { io, steps: fake })).toBe(0);

        expect(out).toEqual([]);
        expect(err.join("\n")).toContain("the e2e step left no test report, so it ran no e2e tests");
        expect(err.join("\n")).toContain("output of e2e");
    });

    it("exits 2 naming the categories the repository has when the one asked for is absent", async () => {
        const { fake, ran } = steps(["unit-tests", "dotnet-test"]);

        const failure = await runSlowTests({ category: "e2e", count: 1 }, { io: recordingIo().io, steps: fake }).catch(
            (error: unknown) => error,
        );

        expect((failure as Failure).exitCode).toBe(2);
        expect((failure as Failure).message).toContain("no e2e tests");
        expect((failure as Failure).message).toContain("it has: dotnet, unit");
        expect(ran).toEqual([]);
    });

    it("exits 2 when the repository has no category at all", async () => {
        const { fake } = steps(["guards", "lint"]);

        const failure = await runSlowTests({ category: null, count: 1 }, { io: recordingIo().io, steps: fake }).catch(
            (error: unknown) => error,
        );

        expect((failure as Failure).exitCode).toBe(2);
    });
});
