import { branchOf, SHIP_REASONS, type RunRecord, type ShipReason } from "./history.ts";
import { git } from "./repository.ts";

const MAIN_BRANCHES = ["master", "origin/master"];

export function parseShipReason(value: string | undefined): ShipReason | undefined | { problem: string } {
    if (value === undefined) return undefined;
    const found = SHIP_REASONS.find((reason) => reason === value);
    return (
        found ?? { problem: `suwgate ship: --reason takes one of ${SHIP_REASONS.join(", ")}, not '${value}': pass e.g. --reason review` }
    );
}

function isAncestor(root: string, commit: string, head: string): boolean {
    return git(root, ["merge-base", "--is-ancestor", commit, head]) !== null;
}

export function shipReason(root: string, asked: ShipReason | undefined, runs: readonly RunRecord[]): ShipReason {
    if (asked !== undefined) return asked;
    const branch = branchOf(root);
    const head = git(root, ["rev-parse", "HEAD"])?.trim() ?? "";
    const previous = runs
        .filter((run) => !run.ci && run.mode === "ship" && run.branch === branch && run.commit !== undefined)
        .filter(
            (run) => isAncestor(root, run.commit ?? "", head) && !MAIN_BRANCHES.some((main) => isAncestor(root, run.commit ?? "", main)),
        )
        .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    if (previous === undefined) return "first";
    if ((git(root, ["rev-list", "--merges", `${previous.commit ?? ""}..HEAD`]) ?? "").trim() !== "") return "main";
    const ciRedSince = runs.some(
        (run) => run.ci && run.branch === branch && run.verdict === "red" && Date.parse(run.at) > Date.parse(previous.at),
    );
    return ciRedSince ? "ci" : "change";
}
