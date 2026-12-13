import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { formatStaged, PRETTIER_WRITE } from "./formatStaged.ts";
import type { RunTool } from "./preCommit.ts";

let root = "";

function git(...args: string[]): string {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

function write(file: string, text: string): void {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
}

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
    root = mkdtempSync(path.join(tmpdir(), "suwgate-format-"));
    git("init", "-q");
    write("seed.md", "seed\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("formatting the staged files on commit", () => {
    it("formats each fully staged file in the format step's folder and stages the result", async () => {
        write("App.Web/a.ts", "a\n");
        write("other/b.ts", "b\n");
        git("add", "-A");
        const calls: string[][] = [];

        const formatted = await formatStaged(root, ["App.Web"], upperCasing(calls));

        expect(formatted).toEqual(["App.Web/a.ts"]);
        expect(calls).toEqual([["pnpm", "App.Web", ...PRETTIER_WRITE, "a.ts"]]);
        expect(git("show", ":App.Web/a.ts")).toBe("A\n");
        expect(git("show", ":other/b.ts")).toBe("b\n");
    });

    it("leaves a partly staged file alone, so the commit never takes changes that were not staged", async () => {
        write("a.ts", "a\n");
        git("add", "-A");
        write("a.ts", "a\nnot staged\n");

        expect(await formatStaged(root, [""], upperCasing([]))).toEqual([]);
        expect(git("show", ":a.ts")).toBe("a\n");
    });

    it("stages nothing when the formatter fails, and leaves the report to the gate", async () => {
        write("a.ts", "a\n");
        git("add", "-A");
        const failing: RunTool = () => Promise.resolve({ missing: false, exitCode: 2, text: "SyntaxError" });

        expect(await formatStaged(root, [""], failing)).toEqual([]);
        expect(git("show", ":a.ts")).toBe("a\n");
    });
});
