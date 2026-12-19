import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { gateChanges } from "./gateChanges.ts";
import { findingsOf, gitRepository, shown } from "./testRepository.ts";

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(root: string, ...args: string[]): void {
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd: root, stdio: "ignore" });
}

function branchOf(changes: Readonly<Record<string, string>>): string {
    const root = gitRepository({ "suwgate.yml": "profiles: [web]\n", "web/src/app.ts": "export const app = 1;\n" });
    roots.push(root);
    git(root, "commit", "-q", "-m", "start");
    git(root, "branch", "-M", "master");
    git(root, "switch", "-q", "-c", "feature/change");
    for (const [file, text] of Object.entries(changes)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
    }
    return root;
}

async function findings(root: string, settings?: unknown) {
    return findingsOf(gateChanges, {}, { root, profiles: ["web"], directories: { web: "web" }, settings });
}

describe("the gate-changes guard", () => {
    it("AC-gate-changes-2: refuses a branch that changes the gate together with product code, and says to move the gate change", async () => {
        const root = branchOf({ "suwgate.yml": "profiles: [web]\nguards:\n  skip: []\n", "web/src/app.ts": "export const app = 2;\n" });
        git(root, "add", "-A");
        git(root, "commit", "-q", "-m", "both");
        writeFileSync(path.join(root, "web/eslint.config.js"), "export default [];\n");

        const found = await findings(root);

        expect(shown(found)).toEqual(["suwgate.yml", "web/eslint.config.js"]);
        expect(found[0]?.message).toContain("web/src/app.ts");
        expect(found[0]?.message).toContain("move the gate change to a branch and pull request of its own");
        expect(found[0]?.message).toContain("## Gate changes");
    });

    it("AC-gate-changes-2: lets a branch through that changes only the gate, or only product code and its tests", async () => {
        expect(await findings(branchOf({ "suwgate.yml": "profiles: [web]\n", ".github/workflows/ci.yml": "on: push\n" }))).toEqual([]);
        expect(await findings(branchOf({ "web/src/app.ts": "export const app = 3;\n", "web/src/app.test.ts": "x\n" }))).toEqual([]);
        expect(await findings(branchOf({ "suwgate.yml": "profiles: [web]\n", "web/src/app.test.ts": "x\n", "README.md": "x\n" }))).toEqual(
            [],
        );
    });

    it("counts the repository's own gate files from its settings as the gate, not as product code", async () => {
        const root = branchOf({ "web/gate/rule.ts": "x\n", "web/src/app.ts": "export const app = 4;\n" });

        expect(shown(await findings(root, { files: ["web/gate/**"] }))).toEqual(["web/gate/rule.ts"]);
        expect(await findings(branchOf({ "web/gate/rule.ts": "x\n" }), { files: ["web/gate/**"] })).toEqual([]);
    });

    it("compares with the newer of master and origin/master, so a gate change merged since the local master is not the branch's", async () => {
        const root = branchOf({});
        git(root, "switch", "-q", "master");
        writeFileSync(path.join(root, "suwgate.yml"), "profiles: [web]\nguards:\n  skip: []\n");
        git(root, "commit", "-q", "-am", "gate");
        git(root, "update-ref", "refs/remotes/origin/master", "HEAD");
        git(root, "switch", "-q", "-C", "feature/change", "origin/master");
        git(root, "branch", "-f", "master", "HEAD~1");
        writeFileSync(path.join(root, "web/src/app.ts"), "export const app = 5;\n");

        expect(await findings(root)).toEqual([]);
    });

    it("does not count a gate change that an unfinished merge of master brings in as the branch's", async () => {
        const root = branchOf({ "web/src/app.ts": "export const app = 6;\n" });
        git(root, "commit", "-q", "-am", "product");
        git(root, "switch", "-q", "master");
        writeFileSync(path.join(root, "suwgate.yml"), "profiles: [web]\nguards:\n  skip: []\n");
        writeFileSync(path.join(root, "web/src/app.ts"), "export const app = 7;\n");
        git(root, "commit", "-q", "-am", "gate and product");
        git(root, "switch", "-q", "feature/change");
        try {
            git(root, "merge", "-q", "master");
        } catch {
            writeFileSync(path.join(root, "web/src/app.ts"), "export const app = 8;\n");
            git(root, "add", "web/src/app.ts");
        }

        expect(await findings(root)).toEqual([]);
    });

    it("finds nothing without a master to compare with", async () => {
        const root = gitRepository({ "suwgate.yml": "x\n", "web/src/app.ts": "x\n" });
        roots.push(root);

        expect(await findings(root)).toEqual([]);
    });
});
