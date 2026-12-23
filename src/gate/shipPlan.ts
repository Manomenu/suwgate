import { changeOf, changedSpecs } from "./changeKind.ts";
import type { CodeLayout } from "./contract.ts";
import type { ChangeKind, RunRecord } from "./history.ts";
import { branchPoint, git } from "../git.ts";

const SMALL_LINES = 50;
const VISUAL_SNAPSHOT = /(?:^|\/)visual\/snapshots\//;

type PlanKind = ChangeKind | "gate change" | "UI";

const PROOF: Readonly<Record<PlanKind, string | null>> = {
    feature: "the behaviour after, and before where it already existed",
    "behaviour change": "one scenario, before and after",
    UI: "screenshots and video, before and after",
    "bug fix": null,
    "gate change": null,
    "no code": null,
    refactor: null,
};

const NEXT: Readonly<Partial<Record<PlanKind, string>>> = {
    "gate change": 'the reason of each changed gate file goes under "## Gate changes" in the pull request description',
    refactor:
        "no criterion changed and no test is known red before the change. If it fixes a bug, prove that test red on the merge base and ask again; if it changes what a user sees, put the promise into the spec first",
};

export interface ShipPlan {
    size: "small" | "normal";
    productLines: number;
    specs: number;
    kind: PlanKind;
}

function planKind(recorded: ChangeKind, files: readonly string[], isGate: (file: string) => boolean): PlanKind {
    if (recorded === "no code" && files.some(isGate)) return "gate change";
    const restores = recorded === "refactor" || recorded === "no code" || recorded === "bug fix";
    return restores && files.some((file) => VISUAL_SNAPSHOT.test(file)) ? "UI" : recorded;
}

export function planOf(root: string, layout: CodeLayout, runs: readonly RunRecord[], isGate: (file: string) => boolean): ShipPlan | null {
    const base = branchPoint(root);
    const change = changeOf(root, layout, runs);
    if (base === null || change === null) return null;
    const files = (git(root, ["diff", "--name-only", "--no-renames", "-z", base, "HEAD"]) ?? "").split("\0").filter((file) => file !== "");
    if (files.length === 0) return null;
    const specs = changedSpecs(root, files).length;
    return {
        size: specs === 0 && change.productLines <= SMALL_LINES ? "small" : "normal",
        productLines: change.productLines,
        specs,
        kind: planKind(change.kind, files, isGate),
    };
}

export function formatPlan(plan: ShipPlan): string {
    const proof = PROOF[plan.kind];
    const phases = [
        ...(plan.size === "normal" ? ["simplify"] : []),
        ...(proof === null ? [] : ["record"]),
        ...(plan.size === "normal" ? ["review"] : []),
        "suwgate ship",
        "push",
        "CI",
        ...(proof === null ? [] : ["PR proof"]),
    ];
    const next = NEXT[plan.kind];
    return [
        `size: ${plan.size} change (${plan.productLines} ${plan.productLines === 1 ? "line" : "lines"} of code, ${plan.specs === 0 ? "no spec" : plan.specs === 1 ? "1 spec" : `${plan.specs} specs`})`,
        `kind: ${plan.kind}`,
        `PR proof: ${proof ?? "none, behaviour unchanged"}`,
        `phases: ${phases.join(", ")}`,
        ...(next === undefined ? [] : [`next: ${next}`]),
        "careful: yours to judge: a change that touches the always-careful list (AGENTS.md, Review) always gets the review and is a pull request of its own",
    ].join("\n");
}
