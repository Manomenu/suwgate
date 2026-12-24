import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { commit, git, repository, write } from "../testRepository.ts";
import { formatStaged, PRETTIER_WRITE } from "./formatStaged.ts";
import type { RunTool } from "./preCommit.ts";

let root = "";

const upperCasing =
    (calls: string[][]): RunTool =>
    (command, args, cwd) => {
        calls.push([command, path.relative(root, cwd), ...args]);
        for (const file of args.slice(PRETTIER_WRITE.length)) {
            const full = path.join(cwd, file);
            writeFileSync(full, readFileSync(full, "utf8").toUpperCase());
        }
        return Promise.resolve({ missing: false, exitCode: 0, text: "" });
    };

beforeEach(() => {
    root = repository();
    commit(root, { "seed.md": "seed\n" });
});

describe("formatting the staged files on commit", () => {
    it("formats each fully staged file in the format step's folder and stages the result", async () => {
        write(root, { "App.Web/a.ts": "a\n" });
        write(root, { "other/b.ts": "b\n" });
        git(root, "add", "-A");
        const calls: string[][] = [];

        const formatted = await formatStaged(root, ["App.Web"], upperCasing(calls));

        expect(formatted).toEqual(["App.Web/a.ts"]);
        expect(calls).toEqual([["pnpm", "App.Web", ...PRETTIER_WRITE, "a.ts"]]);
        expect(git(root, "show", ":App.Web/a.ts")).toBe("A");
        expect(git(root, "show", ":other/b.ts")).toBe("b");
    });

    it("leaves a partly staged file alone, so the commit never takes changes that were not staged", async () => {
        write(root, { "a.ts": "a\n" });
        git(root, "add", "-A");
        write(root, { "a.ts": "a\nnot staged\n" });

        expect(await formatStaged(root, [""], upperCasing([]))).toEqual([]);
        expect(git(root, "show", ":a.ts")).toBe("a");
    });

    it("stages nothing when the formatter fails, and leaves the report to the gate", async () => {
        write(root, { "a.ts": "a\n" });
        git(root, "add", "-A");
        const failing: RunTool = () => Promise.resolve({ missing: false, exitCode: 2, text: "SyntaxError" });

        expect(await formatStaged(root, [""], failing)).toEqual([]);
        expect(git(root, "show", ":a.ts")).toBe("a");
    });
});
