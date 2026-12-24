import { chmodSync } from "node:fs";
import path from "node:path";

import type { Finding, Guard, GuardContext } from "../../gate/contract.ts";
import { git, repository } from "../../testRepository.ts";

function contextOf(files: Readonly<Record<string, string>>, extra: Partial<GuardContext> = {}): GuardContext {
    return {
        root: "/repository",
        files: Object.keys(files),
        profiles: ["library"],
        directories: {},
        exceptions: [],
        settings: undefined,
        read: (file) => {
            const text = files[file];
            if (text === undefined) throw new Error(`${file} is not in the test repository`);
            return text;
        },
        ...extra,
    };
}

export async function findingsOf(
    guard: Guard,
    files: Readonly<Record<string, string>>,
    extra: Partial<GuardContext> = {},
): Promise<readonly Finding[]> {
    return guard.check(contextOf(files, extra));
}

export function shown(findings: readonly Finding[]): string[] {
    return findings.map((finding) => `${finding.target}${finding.line === undefined ? "" : `:${finding.line}`}`);
}

export function gitRepository(files: Readonly<Record<string, string>>, executable: readonly string[] = []): string {
    const root = repository(files);
    for (const file of executable) chmodSync(path.join(root, file), 0o755);
    git(root, "add", "-A");
    return root;
}
