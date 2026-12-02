import { describe, expect, it } from "vitest";

import type { PlannedStep } from "./plan.ts";
import { report, type ReportInput } from "./report.ts";
import type { StepResult } from "./runner.ts";

function result(id: string, status: StepResult["status"], log: string): StepResult {
    const step: PlannedStep = { id, title: `title of ${id}`, after: [], limitSeconds: 1, environment: [] };
    return { step, status, seconds: 1, log };
}

function input(results: StepResult[], verbose: boolean): ReportInput {
    return {
        results,
        command: "suwgate step x",
        totalSeconds: 2,
        quickLimit: null,
        ci: false,
        exceptions: 0,
        verbose,
        ...(verbose ? { passedLogOf: results[0]?.step.id ?? "" } : {}),
    };
}

describe("report", () => {
    it("shows the whole output of a passing step only with --verbose", () => {
        const results = [result("criteria", "pass", "AC-1  e2e  a.ts:1\nAC-2  e2e  b.ts:2\n")];

        const verbose = report(input(results, true));
        const quiet = report(input(results, false));

        expect(verbose.text).toContain(
            "==================== passed: title of criteria (all 2 lines) ====================\nAC-1  e2e  a.ts:1\nAC-2  e2e  b.ts:2",
        );
        expect(verbose.text).toContain("PASS suwgate step x: 1 passed");
        expect(quiet.text).not.toContain("AC-1");
        expect(quiet.text).toBe("PASS suwgate step x: all 1 steps in 2s (0 exceptions in suwgate.yml)");
    });

    it("leaves out the output of passing steps when the report is not of one step", () => {
        const results = [result("criteria", "pass", "AC-1  e2e  a.ts:1\n")];

        const { text } = report({ ...input(results, false), command: "suwgate check", verbose: true });

        expect(text).not.toContain("AC-1");
        expect(text).toContain("PASS suwgate check: 1 passed");
    });

    it("leaves out the passed output of the steps the named step needs", () => {
        const results = [result("criteria", "pass", "AC-1  e2e  a.ts:1\n"), result("pnpm-install", "pass", "installed 300 packages\n")];

        const { text } = report(input(results, true));

        expect(text).toContain("AC-1");
        expect(text).not.toContain("installed 300 packages");
    });

    it("prints no heading for a passing step with an empty output", () => {
        expect(report(input([result("quiet", "pass", "\n")], true)).text).not.toContain("passed:");
    });

    it("keeps the passed output beyond 25 lines whole and shows failures with their own heading", () => {
        const long = Array.from({ length: 30 }, (_, index) => `line ${index}`).join("\n");

        const { text, passed } = report(input([result("a", "pass", long), result("b", "fail", "broken")], true));

        expect(passed).toBe(false);
        expect(text).toContain("passed: title of a (all 30 lines)");
        expect(text).toContain("line 0");
        expect(text).toContain("failed: title of b (all 1 lines) ====================\nbroken");
    });
});
