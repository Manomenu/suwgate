import { beforeEach, describe, expect, it } from "vitest";

import { commit, repository } from "../testRepository.ts";
import { prePush } from "./prePush.ts";
import { treeOf, writeShipRecord } from "./shipRecord.ts";

const ZEROS = "0".repeat(40);
let root = "";

const committed = (file: string): string => commit(root, { [file]: file });

beforeEach(() => {
    root = repository();
});

describe("the pre-push hook", () => {
    it("refuses a branch whose tree has no ship record", () => {
        const sha = committed("a.txt");

        const verdict = prePush(`refs/heads/feature/x ${sha} refs/heads/feature/x ${ZEROS}\n`, root);

        expect(verdict.exitCode).toBe(1);
        expect(verdict.message).toBe(
            "pre-push: refs/heads/feature/x has no ship record for its tree: run /suwgate:ship (an agent) or `suwgate ship`, then push again; push refused",
        );
    });

    it("lets a branch through whose tree is recorded", () => {
        const sha = committed("a.txt");
        writeShipRecord(root, treeOf(root, sha));

        expect(prePush(`refs/heads/feature/x ${sha} refs/heads/feature/x ${ZEROS}\n`, root)).toEqual({ exitCode: 0, message: "" });
    });

    it("refuses once a later commit changed the tree", () => {
        writeShipRecord(root, treeOf(root, committed("a.txt")));
        const later = committed("b.txt");

        expect(prePush(`refs/heads/feature/x ${later} refs/heads/feature/x ${ZEROS}\n`, root).exitCode).toBe(1);
    });

    it("lets the cloud's records through, which the sender pushes as a commit with no branch of its own", () => {
        const sha = committed("a.txt");

        expect(prePush(`${sha} ${sha} refs/heads/suwgate-history ${ZEROS}\n`, root).exitCode).toBe(0);
    });

    it("lets tags and deletions through", () => {
        const sha = committed("a.txt");

        expect(prePush(`refs/tags/v1 ${sha} refs/tags/v1 ${ZEROS}\nrefs/heads/old ${ZEROS} refs/heads/old ${sha}\n`, root).exitCode).toBe(
            0,
        );
    });
});
