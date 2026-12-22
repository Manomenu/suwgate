import type { MergedPull } from "./dashboardSpeed.ts";
import { git, isAncestor } from "../git.ts";

const DOTNET_TEST = /^[\w.]+\.(\w+)(?:\(.*)?$/;
const NETWORK_TIMEOUT_MS = 15_000;

interface Failure {
    at: string;
    commit: string;
}

export type FixedBy = (test: string, failures: readonly Failure[]) => number | null;

function fileOf(root: string, ref: string, test: string): string | null {
    const method = DOTNET_TEST.exec(test)?.[1];
    const pattern = method === undefined ? ["-F", "-e", test] : ["-w", "-F", "-e", method];
    const [file, ...others] = (git(root, ["grep", "-l", "-z", ...pattern, ref]) ?? "").split("\0").filter((one) => one !== "");
    return file === undefined || others.length > 0 ? null : file.slice(ref.length + 1);
}

function lacks(root: string, fix: string, commit: string, online: boolean): boolean {
    const known = () => git(root, ["cat-file", "-e", `${commit}^{commit}`]) !== null;
    if (!known() && online) git(root, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", commit], NETWORK_TIMEOUT_MS);
    return known() && !isAncestor(root, fix, commit);
}

export function fixedBy(
    root: string,
    ref: string,
    merged: readonly (MergedPull & { files: readonly string[] })[],
    online: boolean,
): FixedBy {
    return (test, failures) => {
        const file = fileOf(root, ref, test);
        if (file === null) return null;
        const fix = merged.findLast((pull) => pull.bugFix && pull.files.includes(file));
        const commit = fix?.mergeCommit;
        if (fix === undefined || commit === undefined) return null;
        const later = failures.filter((failure) => Date.parse(failure.at) > Date.parse(fix.mergedAt));
        return later.every((failure) => lacks(root, commit, failure.commit, online)) ? fix.number : null;
    };
}
