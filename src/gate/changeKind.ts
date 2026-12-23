import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { CRITERIA_FILE, criteriaOf, isProductCode, specsFolderOf, type CodeLayout } from "./contract.ts";
import type { ChangeKind, RunRecord } from "./history.ts";
import { branchPoint, git } from "../git.ts";

function criteriaChange(root: string, base: string, specs: readonly string[]): "new" | "changed" | null {
    const at = (commit: string, file: string): Map<string, string> => criteriaOf(git(root, ["show", `${commit}:${file}`]) ?? "");
    let changed = false;
    for (const spec of specs) {
        const before = at(base, spec);
        const after = at("HEAD", spec);
        if ([...after.keys()].some((id) => !before.has(id))) return "new";
        changed ||= [...before].some(([id, text]) => after.get(id) !== text);
    }
    return changed ? "changed" : null;
}

function redBefore(root: string, base: string, runs: readonly RunRecord[]): boolean {
    const firstCommit = (git(root, ["log", "--reverse", "--format=%cI", `${base}..HEAD`]) ?? "").split("\n")[0] ?? "";
    if (firstCommit === "") return false;
    return runs.some(
        (run) =>
            !run.ci &&
            run.mode === "step" &&
            run.verdict === "red" &&
            run.branch === "HEAD" &&
            run.clean === false &&
            run.commit === base &&
            Date.parse(run.at) >= Date.parse(firstCommit),
    );
}

function kindOf(criteria: "new" | "changed" | null, redBeforeTheChange: () => boolean, productLines: number): ChangeKind {
    if (criteria === "new") return "feature";
    if (criteria === "changed") return "behaviour change";
    if (redBeforeTheChange()) return "bug fix";
    return productLines === 0 ? "no code" : "refactor";
}

export function changedSpecs(root: string, files: readonly string[]): string[] {
    const criteria = path.join(root, CRITERIA_FILE);
    const folder = `${specsFolderOf(existsSync(criteria) ? readFileSync(criteria, "utf8") : null)}/`;
    return files.filter((file) => file.startsWith(folder) && !file.slice(folder.length).includes("/") && file.endsWith(".html"));
}

export function changeOf(root: string, layout: CodeLayout, runs: readonly RunRecord[]): { kind: ChangeKind; productLines: number } | null {
    const base = branchPoint(root);
    if (base === null) return null;
    const changes = (git(root, ["diff", "--numstat", "--no-renames", "-z", base, "HEAD"]) ?? "")
        .split("\0")
        .filter((entry) => entry !== "")
        .map((entry) => {
            const [added = "", deleted = "", file = ""] = entry.split("\t");
            return { file, lines: (Number(added) || 0) + (Number(deleted) || 0) };
        });
    const productLines = changes.filter((change) => isProductCode(change.file, layout)).reduce((sum, change) => sum + change.lines, 0);
    const specs = changedSpecs(
        root,
        changes.map((change) => change.file),
    );
    return { kind: kindOf(criteriaChange(root, base, specs), () => redBefore(root, base, runs), productLines), productLines };
}
