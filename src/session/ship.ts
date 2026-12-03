import { isClean, treeOf, writeShipRecord } from "./shipRecord.ts";

const SHOWN_LINES = 80;

export const LEFT_TO_CI = ["e2e", "criteria-ran"];

export interface ShipVerdict {
    exitCode: 0 | 1;
    message: string;
}

export interface ShipSteps {
    changedFiles: () => readonly string[];
    gate: () => Promise<{ exitCode: number; text: string }>;
    e2e: (files: readonly string[]) => Promise<{ exitCode: number; text: string }>;
}

function tail(text: string): string {
    return text.trimEnd().split("\n").slice(-SHOWN_LINES).join("\n");
}

export async function ship(root: string, steps: ShipSteps): Promise<ShipVerdict> {
    if (!isClean(root)) {
        return {
            exitCode: 1,
            message: "ship: the working tree has uncommitted or untracked changes: commit your work first, ship records the committed tree",
        };
    }
    const gate = await steps.gate();
    if (gate.exitCode !== 0) {
        return { exitCode: 1, message: `${tail(gate.text)}\nship: the gate is red (above): fix it, commit, and run ship again` };
    }
    const tests = steps.changedFiles().filter((file) => file.endsWith(".e2e.ts"));
    if (tests.length > 0) {
        const e2e = await steps.e2e(tests);
        if (e2e.exitCode !== 0) {
            return {
                exitCode: 1,
                message: `${tail(e2e.text)}\nship: the changed e2e tests are red (above): fix them, commit, and run ship again`,
            };
        }
    }
    const tree = treeOf(root, "HEAD");
    writeShipRecord(root, tree);
    return { exitCode: 0, message: `ship record written for tree ${tree}` };
}
