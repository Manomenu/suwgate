import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prePush } from "./prePush.ts";
import { treeOf, writeShipRecord } from "./shipRecord.ts";

const ZEROS = "0".repeat(40);
let root = "";

function git(...args: string[]): string {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function commit(name: string): string {
    writeFileSync(path.join(root, name), name);
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", name);
    return git("rev-parse", "HEAD");
}

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "suwgate-prepush-"));
    git("init", "-q", "-b", "master");
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe("the pre-push hook", () => {
    it("refuses a branch whose tree has no ship record", () => {
        const sha = commit("a.txt");

        const verdict = prePush(`refs/heads/feature/x ${sha} refs/heads/feature/x ${ZEROS}\n`, root, "refs/heads/suwgate-history");

        expect(verdict.exitCode).toBe(1);
        expect(verdict.message).toBe(
            "pre-push: refs/heads/feature/x has no ship record for its tree: run /suwgate:ship (an agent) or `suwgate ship`, then push again; push refused",
        );
    });

    it("lets a branch through whose tree is recorded", () => {
        const sha = commit("a.txt");
        writeShipRecord(root, treeOf(root, sha));

        expect(prePush(`refs/heads/feature/x ${sha} refs/heads/feature/x ${ZEROS}\n`, root, "refs/heads/suwgate-history")).toEqual({
            exitCode: 0,
            message: "",
        });
    });

    it("refuses once a later commit changed the tree", () => {
        writeShipRecord(root, treeOf(root, commit("a.txt")));
        const later = commit("b.txt");

        expect(prePush(`refs/heads/feature/x ${later} refs/heads/feature/x ${ZEROS}\n`, root, "refs/heads/suwgate-history").exitCode).toBe(
            1,
        );
    });

    it("lets a push to suwgate-history through by its name, the cloud's records sent without a ship record", () => {
        const sha = commit("a.txt");

        expect(
            prePush(`refs/heads/feature/x ${sha} refs/heads/suwgate-history ${ZEROS}\n`, root, "refs/heads/suwgate-history").exitCode,
        ).toBe(0);
    });

    it("lets tags and deletions through", () => {
        const sha = commit("a.txt");

        expect(
            prePush(
                `refs/tags/v1 ${sha} refs/tags/v1 ${ZEROS}\nrefs/heads/old ${ZEROS} refs/heads/old ${sha}\n`,
                root,
                "refs/heads/suwgate-history",
            ).exitCode,
        ).toBe(0);
    });
});
