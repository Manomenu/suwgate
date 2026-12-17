import { execFileSync } from "node:child_process";

import { isProductCode, type CodeLayout, type Finding, type Guard, type Profile } from "../../gate/contract.ts";
import { isRecord, matchesAny, stringList } from "./text.ts";

const NODE_GATE = [
    "**/eslint.config.{js,mjs,ts}",
    "**/eslint.config.test.js",
    "**/tsconfig*.json",
    "**/vitest.config.ts",
    "**/playwright.config.ts",
    "**/knip.json",
    "**/knip.config.{ts,js}",
    "**/.prettierrc.json",
    "**/prettier.config.{js,mjs,ts}",
];

const GATE_FILES: Readonly<Record<Profile | "every", readonly string[]>> = {
    every: ["suwgate.yml", "criteria.json", ".claude/settings.json", ".github/workflows/**", ".githooks/**", "**/.editorconfig"],
    web: NODE_GATE,
    library: [...NODE_GATE, ".changeset/config.json", "**/.storybook/**"],
    dotnet: ["**/Directory.Build.props", "**/Directory.Build.targets", "**/BannedSymbols.txt", "**/layers.json"],
    database: [],
};

const MAIN_BRANCHES = ["master", "origin/master"];
const SHOWN = 3;

export interface GateLayout extends CodeLayout {
    files: readonly string[];
}

interface BranchMix {
    gate: string[];
    product: string[];
}

export function isGate(file: string, layout: GateLayout): boolean {
    return matchesAny(file, [...GATE_FILES.every, ...layout.profiles.flatMap((profile) => GATE_FILES[profile]), ...layout.files]);
}

function git(root: string, args: readonly string[]): string | null {
    try {
        return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
        return null;
    }
}

function branchChanges(root: string): string[] {
    const mains = MAIN_BRANCHES.filter((branch) => git(root, ["rev-parse", "--verify", "-q", branch]) !== null);
    const base = mains.length === 0 ? "" : (git(root, ["merge-base", "HEAD", ...mains])?.trim() ?? "");
    if (base === "") return [];
    const changed = [git(root, ["diff", "--name-only", "--no-renames", base]), git(root, ["ls-files", "--others", "--exclude-standard"])];
    return [...new Set(changed.flatMap((output) => (output ?? "").split("\n").filter((line) => line !== "")))].sort();
}

function branchMix(root: string, layout: GateLayout): BranchMix {
    const files = branchChanges(root);
    const gate = files.filter((file) => isGate(file, layout));
    return { gate, product: files.filter((file) => !gate.includes(file) && isProductCode(file, layout)) };
}

function some(files: readonly string[]): string {
    return files.length > SHOWN ? `${files.slice(0, SHOWN).join(", ")} and ${files.length - SHOWN} more` : files.join(", ");
}

function mixedMessage(product: readonly string[]): string {
    return `this branch also changes product code (${some(product)}): move the gate change to a branch and pull request of its own, with the reason of each gate change under "## Gate changes" in its description, and never change the gate to let product code through`;
}

export function editNotice(root: string, layout: GateLayout, file: string): string | null {
    if (isGate(file, layout)) {
        const product = branchMix(root, layout).product.filter((changed) => changed !== file);
        return product.length === 0 ? null : `${file} is part of the gate, and ${mixedMessage(product)}.`;
    }
    if (!isProductCode(file, layout)) return null;
    const gate = branchMix(root, layout).gate;
    return gate.length === 0
        ? null
        : `${file} is product code, and this branch changes the gate (${some(gate)}): move the gate change to a branch and pull request of its own, with the reason of each gate change under "## Gate changes" in its description, before this branch is shipped; the gate-changes guard refuses a branch with both.`;
}

export function gateFilesOf(settings: unknown): string[] {
    const files = isRecord(settings) ? settings["files"] : undefined;
    return Array.isArray(files) ? files.filter((file): file is string => typeof file === "string") : [];
}

export const gateChanges: Guard = {
    id: "gate-changes",
    description:
        "A branch that changes the gate (suwgate.yml, the hooks, the CI workflows, the lint, type and build configs) changes no product code, so a change of the gate is its own pull request with its reason",
    profiles: "every",
    settingsSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
            files: { ...stringList, description: "More files of this repository's gate (globs, relative to the root)." },
        },
    },
    check(context): Finding[] {
        const mix = branchMix(context.root, {
            profiles: context.profiles,
            directories: context.directories,
            files: gateFilesOf(context.settings),
        });
        if (mix.gate.length === 0 || mix.product.length === 0) return [];
        return mix.gate.map((file) => ({ target: file, message: mixedMessage(mix.product) }));
    },
};
