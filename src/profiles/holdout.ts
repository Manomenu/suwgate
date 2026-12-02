import { statSync } from "node:fs";

import { HOLDOUT_STEP, type Holdout, type Step } from "../gate/contract.ts";
import { quoted, runDirectory, script, verdictCommand } from "./shell.ts";

const HOLDOUT_LIMIT_SECONDS = 600;

function holdoutDirectory(): string | null {
    const directory = process.env["SUWGATE_HOLDOUT"];
    if (directory === undefined || directory === "") return null;
    try {
        return statSync(directory).isDirectory() ? directory : null;
    } catch {
        return null;
    }
}

function holdoutCommand(holdout: Holdout): string {
    return script([
        runDirectory(HOLDOUT_STEP),
        `trap 'rm -f "$run/output.log"' EXIT`,
        'rm -f "$run/report.xml"',
        "status=0",
        `SUWGATE_HOLDOUT_REPORT="$run/report.xml" bash -c ${quoted(holdout.run)} >"$run/output.log" 2>&1 || status=$?`,
        verdictCommand('holdout "$run/report.xml" "$status"'),
    ]);
}

export function holdoutStep(holdout: Holdout): Step {
    return {
        id: HOLDOUT_STEP,
        title: "holdout scenarios, kept outside the repository and run in CI only (a failure shows only the names of the failed scenarios)",
        after: holdout.after ?? [],
        limitSeconds: holdout.limitSeconds ?? HOLDOUT_LIMIT_SECONDS,
        run: () =>
            holdoutDirectory() === null
                ? {
                      skip: "SUWGATE_HOLDOUT names no directory: CI provides the holdout scenarios, so pass holdout-repository to the gate workflow (docs/ci.md); to run them here, check them out and set SUWGATE_HOLDOUT to that directory",
                  }
                : holdoutCommand(holdout),
    };
}
