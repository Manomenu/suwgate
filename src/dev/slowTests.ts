import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";

import { Failure, UsageError, type Io } from "./process.ts";

export const SLOW_TESTS_USAGE = `usage: suwgate dev slow-tests [dotnet|e2e|unit] [-n <count>]
Which tests take the longest? A report, not a check: it never fails for time, and suwgate check never runs it. A test far
slower than its neighbours usually waits for something (a timeout, a server started per test) and passes anyway.
It runs the gate's own step of each category, with everything that step does first (a fresh database, the build, the servers),
keeps the reports of the tools in .artifacts/slow-tests/<category>, and lists the slowest tests with how long each took:
  dotnet   the dotnet-test step (xUnit)
  e2e      the e2e step (Playwright)
  unit     the unit-tests step (Vitest)
  suwgate dev slow-tests            every category this repository has (not skipped in suwgate.yml), each listed on its own
  suwgate dev slow-tests e2e        only the browser tests
  suwgate dev slow-tests unit -n 25 the 25 slowest unit tests
Each list starts with "<category>: <n> tests, total <s> s, the <k> slowest:" (-n sets k, default 10).
Exit 1 when a test or its step fails (the lists still come first), 2 on a usage error or a category this repository does not have.`;

const DEFAULT_COUNT = 10;
export const RESULTS_FOLDER = ".artifacts/slow-tests";

export interface TestTime {
    seconds: number;
    name: string;
}

type Format = "xunit" | "playwright" | "vitest";

export interface SlowTestsSteps {
    root: string;
    available: readonly string[];
    run: (id: string, runFolder: string) => Promise<{ exitCode: number; text: string }>;
    times: (format: Format, step: string, runFolder: string) => TestTime[] | null;
}

export interface SlowTestsEnvironment {
    io: Io;
    steps: SlowTestsSteps;
}

export interface SlowTestsArguments {
    category: string | null;
    count: number;
}

interface Category {
    step: string;
    format: Format;
}

const CATEGORIES: Readonly<Record<string, Category>> = {
    dotnet: { step: "dotnet-test", format: "xunit" },
    e2e: { step: "e2e", format: "playwright" },
    unit: { step: "unit-tests", format: "vitest" },
};

export function parseSlowTests(args: readonly string[]): SlowTestsArguments {
    let category: string | null = null;
    let count = DEFAULT_COUNT;
    for (let index = 0; index < args.length; index++) {
        const argument = args[index] ?? "";
        if (argument === "-n") {
            const value = args[++index];
            if (value === undefined || !/^[1-9]\d*$/.test(value)) throw new UsageError(SLOW_TESTS_USAGE);
            count = Number(value);
        } else if (category === null && Object.hasOwn(CATEGORIES, argument)) {
            category = argument;
        } else {
            throw new UsageError(SLOW_TESTS_USAGE);
        }
    }
    return { category, count };
}

export function slowest(category: string, times: readonly TestTime[], count: number): string[] {
    const sorted = [...times].sort((first, second) => second.seconds - first.seconds);
    const total = sorted.reduce((sum, time) => sum + time.seconds, 0);
    return [
        `${category}: ${sorted.length} tests, total ${total.toFixed(1)} s, the ${Math.min(count, sorted.length)} slowest:`,
        ...sorted.slice(0, count).map((time) => `${time.seconds.toFixed(2).padStart(7)} s  ${time.name}`),
    ];
}

function chosenCategories(category: string | null, available: readonly string[]): [string, Category][] {
    const present = Object.entries(CATEGORIES).filter(([, found]) => available.includes(found.step));
    const names = present.map(([name]) => name);
    const has = names.length === 0 ? "none of dotnet, e2e, unit" : names.join(", ");
    if (category === null) {
        if (present.length === 0) throw new Failure(`suwgate dev slow-tests: this repository has no test steps to measure: ${has}`, 2);
        return present;
    }
    if (!names.includes(category)) {
        throw new Failure(
            `suwgate dev slow-tests: this repository has no ${category} tests (step ${CATEGORIES[category]?.step ?? ""}); it has: ${has}`,
            2,
        );
    }
    return present.filter(([name]) => name === category);
}

export async function runSlowTests(parsed: SlowTestsArguments, environment: SlowTestsEnvironment): Promise<number> {
    const { io, steps } = environment;
    const failed: string[] = [];
    for (const [name, found] of chosenCategories(parsed.category, steps.available)) {
        const folder = path.join(steps.root, RESULTS_FOLDER, name);
        rmSync(folder, { recursive: true, force: true });
        mkdirSync(folder, { recursive: true });
        io.err(`suwgate dev slow-tests: running the ${found.step} step for ${name}, its reports go to ${folder}`);
        const ran = await steps.run(found.step, folder);
        const times = steps.times(found.format, found.step, folder);
        if (times !== null) io.out(`${slowest(name, times, parsed.count).join("\n")}\n`);
        if (ran.exitCode === 0 && times === null) {
            io.err(ran.text);
            io.err(`suwgate dev slow-tests: the ${found.step} step left no test report, so it ran no ${name} tests (its output is above)`);
        } else if (ran.exitCode !== 0) {
            io.err(ran.text);
            failed.push(name);
        }
    }
    if (failed.length > 0) throw new Failure(`suwgate dev slow-tests: ${failed.join(", ")} failed, the output of the step is above`);
    return 0;
}
