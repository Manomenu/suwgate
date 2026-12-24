import { rmSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import type { GuardContext } from "../../gate/contract.ts";
import { commit, git, repository, write } from "../../testRepository.ts";
import { migrationsUnchanged } from "./migrationsUnchanged.ts";

const UP = "App/Database/Migrations/up";
let root = "";

async function findings(settings?: unknown) {
    const context: GuardContext = { root, files: [], profiles: ["database"], directories: {}, exceptions: [], settings, read: () => "" };
    return await migrationsUnchanged.check(context);
}

beforeEach(() => {
    root = repository();
    commit(root, {
        [`${UP}/0001_create_notes.sql`]: "create table notes ();",
        [`${UP}/0002_add_index.sql`]: "create index i on notes ();",
        "README.md": "x",
    });
    git(root, "checkout", "-q", "-b", "feature/x");
});

describe("migrations-unchanged", () => {
    it("passes a new script and a change elsewhere", async () => {
        write(root, { [`${UP}/0003_add_tags.sql`]: "create table tags ();" });
        write(root, { "README.md": "y" });
        git(root, "add", ".");
        git(root, "commit", "-q", "-m", "new");

        expect(await findings()).toEqual([]);
    });

    it("fails a changed script, committed or not, with the fix", async () => {
        write(root, { [`${UP}/0001_create_notes.sql`]: "create table notes (id int);" });

        const found = await findings();

        expect(found).toHaveLength(1);
        expect(found[0]?.target).toBe(`${UP}/0001_create_notes.sql`);
        expect(found[0]?.message).toContain("add a new numbered script");

        git(root, "commit", "-q", "-am", "edit");
        expect(await findings()).toHaveLength(1);
    });

    it("fails a deleted script", async () => {
        rmSync(path.join(root, UP, "0002_add_index.sql"));

        const found = await findings();

        expect(found.map((finding) => finding.target)).toEqual([`${UP}/0002_add_index.sql`]);
        expect(found[0]?.message).toContain("restore it");
    });

    it("looks only in the configured folders when the setting names them", async () => {
        write(root, { [`${UP}/0001_create_notes.sql`]: "changed" });
        write(root, { "db/sql/0001_x.sql": "new" });

        expect(await findings({ folders: ["db/sql"] })).toEqual([]);
        expect(await findings({ folders: [UP] })).toHaveLength(1);
    });

    it("passes where there is no master to compare with", async () => {
        git(root, "branch", "-m", "feature/x", "other");
        git(root, "branch", "-D", "master");
        write(root, { [`${UP}/0001_create_notes.sql`]: "changed" });

        expect(await findings()).toEqual([]);
    });
});
