import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { agentsShared, READ_SHARED_RULES, SHARED_RULES, sharedRules, sharedRulesFindings, writeSharedRules } from "./stackRules.ts";
import { findingsOf } from "./testRepository.ts";

const RULES = "# Shared rules\n\nOne rule.\n";
const AGENTS = `# AGENTS.md\n\n${READ_SHARED_RULES}\n\nOwn rule.\n`;

function findings(files: Readonly<Record<string, string>>) {
    return sharedRulesFindings(Object.keys(files), (file) => files[file] ?? "", RULES).map((finding) => finding.target);
}

describe("agents-shared", () => {
    it("passes the current copy and an AGENTS.md that points to it", () => {
        expect(findings({ [SHARED_RULES]: RULES, "AGENTS.md": AGENTS })).toEqual([]);
    });

    it("finds a missing copy and a copy edited by hand", () => {
        expect(findings({ "AGENTS.md": AGENTS })).toEqual([SHARED_RULES]);
        expect(findings({ [SHARED_RULES]: `${RULES}My own rule.\n`, "AGENTS.md": AGENTS })).toEqual([SHARED_RULES]);
    });

    it("finds an AGENTS.md that does not send agents to the shared rules", () => {
        expect(findings({ [SHARED_RULES]: RULES, "AGENTS.md": "# AGENTS.md\n\nOwn rule.\n" })).toEqual(["AGENTS.md"]);
        expect(findings({ [SHARED_RULES]: RULES, "AGENTS.md": "Read AGENTS.shared.md first.\n" })).toEqual(["AGENTS.md"]);
    });

    it("does not count the sentence inside a code block, where Claude Code does not import", () => {
        expect(findings({ [SHARED_RULES]: RULES, "AGENTS.md": `\`\`\`\n${READ_SHARED_RULES}\n\`\`\`\n` })).toEqual(["AGENTS.md"]);
    });

    it("compares the repository's copy with the one this suwgate ships", async () => {
        expect(await findingsOf(agentsShared, { [SHARED_RULES]: sharedRules(), "AGENTS.md": AGENTS })).toEqual([]);
    });

    it("writes the copy, and leaves a current one alone", () => {
        const root = mkdtempSync(path.join(tmpdir(), "agents-shared-"));
        expect(writeSharedRules(root)).toBe("written");
        expect(readFileSync(path.join(root, SHARED_RULES), "utf8")).toBe(sharedRules());
        expect(writeSharedRules(root)).toBe("current");
        writeFileSync(path.join(root, SHARED_RULES), "edited\n");
        expect(writeSharedRules(root)).toBe("written");
    });

    it("ships a shared copy that sends every reader to AGENTS.md for the rest", () => {
        expect(sharedRules()).toContain("`AGENTS.md` adds what is only its own");
    });

    it("AC-test-bindings-5: the shared rules delete a merged branch with commands that leave the main checkout where it was, also when its master is behind", () => {
        const rule = /- A branch merged into `master` is deleted[\s\S]*?(?=\n- )/.exec(sharedRules())?.[0].replace(/\s+/g, " ") ?? "";
        const steps = [
            "git fetch --prune origin",
            "git worktree remove <path>",
            "git branch -d <branch>",
            "git merge-base --is-ancestor <branch> origin/master",
            "git branch -D <branch>",
        ];
        for (const step of steps) expect(rule).toContain(`\`${step}\``);
        expect(rule).toContain("`gh pr view <branch> --json state`");
        expect(rule).not.toMatch(/`git\b[^`]*\b(pull|checkout|switch|merge|reset|rebase)\b(?!-)/);

        const folder = mkdtempSync(path.join(tmpdir(), "branch-cleanup-"));
        onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
        const git = (cwd: string, ...args: string[]) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
        const main = path.join(folder, "main");
        const worktree = path.join(folder, "worktree");
        git(folder, "init", "-q", "--bare", "-b", "master", "origin.git");
        git(folder, "init", "-q", "-b", "master", "main");
        git(main, "remote", "add", "origin", path.join(folder, "origin.git"));
        git(main, "commit", "-q", "--allow-empty", "-m", "start");
        git(main, "push", "-q", "origin", "master");
        git(main, "worktree", "add", "-q", "-b", "feature/x", worktree);
        git(worktree, "commit", "-q", "--allow-empty", "-m", "change");
        git(worktree, "push", "-q", "-u", "origin", "feature/x");
        git(folder, "clone", "-q", "origin.git", "github");
        git(path.join(folder, "github"), "merge", "-q", "--no-ff", "origin/feature/x", "-m", "Merge pull request");
        git(path.join(folder, "github"), "push", "-q", "origin", "master", ":feature/x");
        const before = git(main, "rev-parse", "HEAD");

        const results = steps.map((step) => {
            const args = step
                .replace("<path>", worktree)
                .replace(/<branch>/g, "feature/x")
                .split(" ")
                .slice(1);
            return spawnSync("git", args, { cwd: main }).status;
        });

        expect(results).toEqual([0, 0, 1, 0, 0]);
        expect(git(main, "rev-parse", "HEAD")).toBe(before);
        expect(git(main, "branch", "--list", "feature/x")).toBe("");
    });
});
