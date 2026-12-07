import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { quickGreen } from "./quickGreen.ts";

let root = "";
let runs = 0;

const green = () => {
    runs++;
    return Promise.resolve({ exitCode: 0, text: "PASS" });
};

function git(...args: string[]): void {
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
}

beforeEach(() => {
    runs = 0;
    root = mkdtempSync(path.join(tmpdir(), "suwgate-quick-green-"));
    git("init", "-q");
    writeFileSync(path.join(root, "a.txt"), "one");
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe("the quick gate shared by the Stop and pre-commit hooks", () => {
    it("does not run again when the files it passed on are committed unchanged", async () => {
        await quickGreen(root, green);
        git("add", "a.txt");
        git("commit", "-q", "-m", "one");
        await quickGreen(root, green);

        expect(runs).toBe(1);
    });

    it("runs again after a tracked or an untracked file changed", async () => {
        await quickGreen(root, green);
        writeFileSync(path.join(root, "a.txt"), "two");
        await quickGreen(root, green);
        writeFileSync(path.join(root, "b.txt"), "new");
        await quickGreen(root, green);

        expect(runs).toBe(3);
    });

    it("runs again after a staged file was rewritten at the same size in the same second", async () => {
        for (let round = 0; round < 20; round++) {
            writeFileSync(path.join(root, "b.txt"), "p");
            git("add", "b.txt");
            writeFileSync(path.join(root, "b.txt"), "q");
            await quickGreen(root, green);
            writeFileSync(path.join(root, "b.txt"), "p");
            await quickGreen(root, green);
        }

        expect(runs).toBe(40);
    });

    it("keeps no mark of a red run, so the next one checks again", async () => {
        const red = await quickGreen(root, () => Promise.resolve({ exitCode: 1, text: "FAIL lint" }));
        await quickGreen(root, green);

        expect(red).toEqual({ exitCode: 1, text: "FAIL lint" });
        expect(runs).toBe(1);
    });
});
