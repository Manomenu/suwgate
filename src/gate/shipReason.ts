import { branchOf, type RunRecord, type ShipReason } from "./history.ts";
import { git, isAncestor, MAIN_BRANCHES } from "../git.ts";

function previousRound(root: string, branch: string, runs: readonly RunRecord[]): RunRecord | undefined {
    const head = git(root, ["rev-parse", "HEAD"])?.trim() ?? "";
    return runs
        .filter((run) => !run.ci && run.mode === "ship" && run.branch === branch && run.commit !== undefined)
        .filter(
            (run) => isAncestor(root, run.commit ?? "", head) && !MAIN_BRANCHES.some((main) => isAncestor(root, run.commit ?? "", main)),
        )
        .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
}

export function shipReason(root: string, runs: readonly RunRecord[]): ShipReason {
    const previous = previousRound(root, branchOf(root), runs);
    if (previous === undefined) return "first";
    const merges = git(root, ["rev-list", "--merges", `${previous.commit ?? ""}..HEAD`]) ?? "";
    return merges.trim() === "" ? "change" : "main";
}
