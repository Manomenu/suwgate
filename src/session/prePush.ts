import { hasShipRecord, treeOf } from "./shipRecord.ts";

const NO_COMMIT = /^0+$/;

export interface PrePushVerdict {
    exitCode: 0 | 1;
    message: string;
}

export function prePush(input: string, root: string, historyRef: string): PrePushVerdict {
    const refused: string[] = [];
    for (const line of input.split("\n")) {
        const [localRef, localSha, remoteRef] = line.trim().split(/\s+/);
        if (
            localRef === undefined ||
            localSha === undefined ||
            !localRef.startsWith("refs/heads/") ||
            NO_COMMIT.test(localSha) ||
            remoteRef === historyRef
        )
            continue;
        if (!hasShipRecord(root, treeOf(root, localSha))) {
            refused.push(
                `pre-push: ${localRef} has no ship record for its tree: run /suwgate:ship (an agent) or \`suwgate ship\`, then push again; push refused`,
            );
        }
    }
    return { exitCode: refused.length === 0 ? 0 : 1, message: refused.join("\n") };
}
