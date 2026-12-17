import { branchOf, type RunRecord, type ShipReason } from "./history.ts";
import { git } from "../git.ts";
import { MAIN_BRANCHES } from "./repository.ts";
import { PROOF_RECORD, REVIEWER, type TimingEvent } from "./timing.ts";

function isAncestor(root: string, commit: string, head: string): boolean {
    return git(root, ["merge-base", "--is-ancestor", commit, head]) !== null;
}

function previousRound(root: string, branch: string, runs: readonly RunRecord[]): RunRecord | undefined {
    const head = git(root, ["rev-parse", "HEAD"])?.trim() ?? "";
    return runs
        .filter((run) => !run.ci && run.mode === "ship" && run.branch === branch && run.commit !== undefined)
        .filter(
            (run) => isAncestor(root, run.commit ?? "", head) && !MAIN_BRANCHES.some((main) => isAncestor(root, run.commit ?? "", main)),
        )
        .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
}

function passedOnRerun(run: RunRecord): boolean {
    const failed = run.steps.filter((step) => step.verdict === "fail");
    return failed.length > 0 && failed.every((step) => step.failed?.every((test) => step.passedOnRerun?.includes(test) === true) === true);
}

export function shipReason(root: string, runs: readonly RunRecord[], timing: readonly TimingEvent[]): ShipReason {
    const branch = branchOf(root);
    const previous = previousRound(root, branch, runs);
    if (previous === undefined) return "first";
    if ((git(root, ["rev-list", "--merges", `${previous.commit ?? ""}..HEAD`]) ?? "").trim() !== "") return "main";
    if (previous.verdict === "red") return "ship";
    const since = (at: string): boolean => Date.parse(at) > Date.parse(previous.at);
    const worked = timing.filter((event) => since(event.at) && (event.branch === undefined || event.branch === branch));
    if (worked.some((event) => event.agentType === REVIEWER)) return "review";
    if (worked.some((event) => event.step === PROOF_RECORD)) return "proof";
    const redCi = runs.filter((run) => run.ci && run.branch === branch && run.verdict === "red" && since(run.at));
    if (redCi.length === 0) return "change";
    return redCi.every(passedOnRerun) ? "flaky" : "ci";
}
