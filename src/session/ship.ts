import { execFileSync } from "node:child_process";

import { isClean, treeOf, writeShipRecord } from "./shipRecord.ts";

const SHOWN_LINES = 80;

export const LEFT_TO_CI = ["e2e", "criteria-ran"];

const NEW_E2E_RUNS = 10;

const IN_A_ROW = [`--repeat-each=${NEW_E2E_RUNS}`, "--retries=0", "--workers=1", "--max-failures=1"];

export interface ShipVerdict {
    exitCode: 0 | 1;
    message: string;
}

export interface ShipSteps {
    changedFiles: () => readonly string[];
    gate: () => Promise<{ exitCode: number; text: string }>;
    e2e: (args: readonly string[]) => Promise<{ exitCode: number; text: string; failed: readonly string[] }>;
}

function tail(text: string): string {
    return text.trimEnd().split("\n").slice(-SHOWN_LINES).join("\n");
}

type MainState = "contained" | "behind" | "unchecked";

function succeeds(root: string, args: readonly string[]): boolean {
    try {
        execFileSync("git", args, { cwd: root, stdio: "ignore", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
        return true;
    } catch {
        return false;
    }
}

function mainState(root: string): MainState {
    if (!succeeds(root, ["fetch", "--quiet", "--no-tags", "origin", "+refs/heads/master:refs/remotes/origin/master"])) return "unchecked";
    return succeeds(root, ["merge-base", "--is-ancestor", "origin/master", "HEAD"]) ? "contained" : "behind";
}

export async function ship(root: string, steps: ShipSteps): Promise<ShipVerdict> {
    if (!isClean(root)) {
        return {
            exitCode: 1,
            message: "ship: the working tree has uncommitted or untracked changes: commit your work first, ship records the committed tree",
        };
    }
    const main = mainState(root);
    if (main === "behind") {
        return {
            exitCode: 1,
            message:
                "ship: the branch is behind master on origin, and CI tests it merged with that master: merge master into the branch (git merge origin/master, a plain merge, never a rebase) and run ship again",
        };
    }
    const verdict = await gated(root, steps);
    if (main === "contained") return verdict;
    return {
        ...verdict,
        message: `${verdict.message}\nship: could not fetch master from origin, so it did not check that the branch has the latest master`,
    };
}

async function gated(root: string, steps: ShipSteps): Promise<ShipVerdict> {
    const gate = await steps.gate();
    if (gate.exitCode !== 0) {
        return { exitCode: 1, message: `${tail(gate.text)}\nship: the gate is red (above): fix it, commit, and run ship again` };
    }
    const tests = steps.changedFiles().filter((file) => file.endsWith(".e2e.ts"));
    if (tests.length > 0) {
        const e2e = await steps.e2e([...tests, ...IN_A_ROW]);
        if (e2e.exitCode !== 0) {
            const named = e2e.failed.length === 0 ? tests : e2e.failed;
            return {
                exitCode: 1,
                message: `${tail(e2e.text)}\nship: ${named.join(", ")} failed within ${NEW_E2E_RUNS} runs in a row: a new or changed e2e test that fails once in ${NEW_E2E_RUNS} is flaky before it is even merged; make it wait for an event or set its time in the test, commit, and run ship again`,
            };
        }
    }
    const tree = treeOf(root, "HEAD");
    writeShipRecord(root, tree);
    return { exitCode: 0, message: `ship record written for tree ${tree}` };
}
