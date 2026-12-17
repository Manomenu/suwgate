import { readFileSync } from "node:fs";
import path from "node:path";

import type { Profile } from "./contract.ts";
import type { ChangeKind, RunRecord } from "./history.ts";
import { git, MAIN_BRANCHES } from "./repository.ts";

export interface CodeLayout {
    profiles: readonly Profile[];
    directories: Readonly<Partial<Record<Profile, string>>>;
}

const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte)$/;

const CODE: Readonly<Record<Profile, RegExp>> = { web: SCRIPT, library: SCRIPT, dotnet: /\.cs$/, database: /\.sql$/ };

const NOT_PRODUCT = /(?:^|\/)(?:[^/]*\.Tests?|tests?|__tests__|e2e)\/|\.(?:test|spec|e2e|stories|config)\.[^/]+$|(?:^|\/)\.[^/]*$/;

const CRITERION = /<li\b[^>]*>\s*<code>([A-Za-z][\w.]*(?:-[\w.]+)*-\d+)<\/code>([\s\S]*?)<\/li>/g;

const DEFAULT_SPECS = "docs/visual/spec";

export function isProductCode(file: string, layout: CodeLayout): boolean {
    if (NOT_PRODUCT.test(file)) return false;
    return layout.profiles.some((profile) => {
        const directory = layout.directories[profile]?.replace(/\/+$/, "");
        return CODE[profile].test(file) && (directory === undefined || directory === "." || file.startsWith(`${directory}/`));
    });
}

export function criteriaOf(spec: string): Map<string, string> {
    return new Map(
        [...spec.matchAll(CRITERION)].map((match) => [
            match[1] ?? "",
            (match[2] ?? "")
                .replace(/<[^>]*>/g, " ")
                .replace(/\s+/g, " ")
                .trim(),
        ]),
    );
}

function specsFolder(root: string): string {
    try {
        const specs = (JSON.parse(readFileSync(path.join(root, "criteria.json"), "utf8")) as { specs?: unknown }).specs;
        return typeof specs === "string" ? specs.replace(/\/+$/, "") : DEFAULT_SPECS;
    } catch {
        return DEFAULT_SPECS;
    }
}

function criteriaChange(root: string, base: string, specs: readonly string[]): "new" | "changed" | null {
    const at = (commit: string, file: string): Map<string, string> => criteriaOf(git(root, ["show", `${commit}:${file}`]) ?? "");
    let changed = false;
    for (const spec of specs) {
        const before = at(base, spec);
        const after = at("HEAD", spec);
        if ([...after.keys()].some((id) => !before.has(id))) return "new";
        changed ||= [...after].some(([id, text]) => before.has(id) && before.get(id) !== text);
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

function mergeBase(root: string): string | null {
    for (const main of MAIN_BRANCHES) {
        const base = git(root, ["merge-base", "HEAD", main])?.trim();
        if (base !== undefined && base !== "") return base;
    }
    return null;
}

function kindOf(criteria: "new" | "changed" | null, redBeforeTheChange: () => boolean, productLines: number): ChangeKind {
    if (criteria === "new") return "feature";
    if (criteria === "changed") return "behaviour change";
    if (redBeforeTheChange()) return "bug fix";
    return productLines === 0 ? "no code" : "refactor";
}

export function changeOf(root: string, layout: CodeLayout, runs: readonly RunRecord[]): { kind: ChangeKind; productLines: number } | null {
    const base = mergeBase(root);
    if (base === null) return null;
    const changes = (git(root, ["diff", "--numstat", "--no-renames", "-z", base, "HEAD"]) ?? "")
        .split("\0")
        .filter((entry) => entry !== "")
        .map((entry) => {
            const [added = "", deleted = "", file = ""] = entry.split("\t");
            return { file, lines: (Number(added) || 0) + (Number(deleted) || 0) };
        });
    const productLines = changes.filter((change) => isProductCode(change.file, layout)).reduce((sum, change) => sum + change.lines, 0);
    const folder = `${specsFolder(root)}/`;
    const specs = changes
        .map((change) => change.file)
        .filter((file) => file.startsWith(folder) && !file.slice(folder.length).includes("/") && file.endsWith(".html"));
    return { kind: kindOf(criteriaChange(root, base, specs), () => redBefore(root, base, runs), productLines), productLines };
}
