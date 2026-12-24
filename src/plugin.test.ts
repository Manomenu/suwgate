import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CI_ARTIFACT, CI_ARTIFACT_FILE, RETENTION_DAYS } from "./gate/ciHistory.ts";
import { dashboardJson } from "./gate/dashboardJson.ts";
import { collected } from "./gate/dashboardTesting.ts";
import { HISTORY_FILE } from "./gate/history.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const PLUGIN = path.join(ROOT, "claude-plugin");
const SKILLS = ["dashboard", "dashboard-open", "doctor", "garden", "insights", "ship", "suwgate", "update"];
const AGENTS = ["shipper"];

function read(...parts: string[]): string {
    return readFileSync(path.join(ROOT, ...parts), "utf8");
}

function json(...parts: string[]): Record<string, unknown> {
    return JSON.parse(read(...parts)) as Record<string, unknown>;
}

function frontmatter(text: string): Record<string, string> {
    const block = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
    return Object.fromEntries(
        block.split("\n").flatMap((line) => {
            const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
            return match === null ? [] : [[match[1] ?? "", match[2] ?? ""]];
        }),
    );
}

function skill(name: string): string {
    return read("claude-plugin", "skills", name, "SKILL.md");
}

function usage(): string {
    return spawnSync(process.execPath, [path.join(ROOT, "src", "cli.ts"), "--help"], { encoding: "utf8" }).stdout;
}

function commandsOf(help: string): string[] {
    return [...new Set([...help.matchAll(/suwgate ([a-z][a-z-]*)/g)].map((match) => match[1] ?? ""))];
}

interface HookCommand {
    command: string;
    args: string[];
    timeout?: number;
    async?: boolean;
}
type HookEntries = Record<string, { matcher?: string; hooks: HookCommand[] }[]>;
const LAUNCHER = "${CLAUDE_PLUGIN_ROOT}/context/hook.ts";

function pluginHooks(): HookEntries {
    return (json("claude-plugin", "context", "hooks.json") as { hooks: HookEntries }).hooks;
}

function launch(hook: HookCommand, input: object, projectDir: string): { status: number | null; stdout: string; stderr: string } {
    const args = hook.args.map((arg) => arg.replace("${CLAUDE_PLUGIN_ROOT}", PLUGIN));
    return spawnSync(hook.command, args, {
        env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
        input: JSON.stringify(input),
        encoding: "utf8",
    });
}

describe("the suwgate plugin", () => {
    it("has a marketplace and a plugin manifest that name suwgate and point at a folder that exists", () => {
        const marketplace = json(".claude-plugin", "marketplace.json") as {
            name: string;
            owner: unknown;
            plugins: { name: string; source: string }[];
        };
        const manifest = json("claude-plugin", ".claude-plugin", "plugin.json") as { name: string; description: string; version?: string };

        expect(marketplace.name).toBe("suwgate");
        expect(marketplace.owner).toBeDefined();
        expect(marketplace.plugins.map((entry) => entry.name)).toEqual(["suwgate"]);
        expect(marketplace.plugins[0]?.source).toBe("./claude-plugin");
        expect(existsSync(path.join(ROOT, marketplace.plugins[0]?.source ?? "missing"))).toBe(true);
        expect(manifest.name).toBe("suwgate");
        expect(manifest.description).not.toBe("");
        expect(manifest.version).toBeUndefined();
    });

    it("has exactly the expected skills, each in a folder of its name with a name and a description", () => {
        const folders = readdirSync(path.join(PLUGIN, "skills")).toSorted();

        expect(folders).toEqual(SKILLS);
        for (const folder of folders) {
            const fields = frontmatter(skill(folder));
            expect(fields["name"], folder).toBe(folder);
            expect(fields["description"]?.length ?? 0, folder).toBeGreaterThan(40);
        }
    });

    it("has exactly one agent, the shipper the ship skill runs in, with a name, a description and tools", () => {
        expect(readdirSync(path.join(PLUGIN, "agents")).toSorted()).toEqual(AGENTS.map((name) => `${name}.md`));
        const fields = frontmatter(read("claude-plugin", "agents", "shipper.md"));
        expect([fields["name"], (fields["tools"] ?? "") !== "", (fields["description"] ?? "") !== ""]).toEqual(["shipper", true, true]);
        expect(frontmatter(skill("ship"))["agent"]).toBe("suwgate:shipper");
    });
    it("the gate workflow keeps no recordings of the e2e tests for a PR proof", () => {
        expect(read(".github", "workflows", "gate.yml")).not.toContain("proof-media");
    });

    it("AC-dashboard-22: the gate workflow keeps the record of every run, green or red, as the artifact the dashboard reads, for 90 days", () => {
        const workflow = read(".github", "workflows", "gate.yml");
        const upload = /- name: Keep the record of this run[\s\S]*?(?=\n {6}- name:)/.exec(workflow)?.[0] ?? "";
        const copy = /- name: Copy the record of this run[\s\S]*?(?=\n {6}- name:)/.exec(workflow)?.[0] ?? "";

        expect(upload).toContain(`name: ${CI_ARTIFACT}-\${{ github.run_attempt }}`);
        expect(upload).toContain(`/${CI_ARTIFACT}/${CI_ARTIFACT_FILE}`);
        expect(upload).toContain(`retention-days: ${RETENTION_DAYS}`);
        expect(upload).toContain("if: always()");
        expect(copy).toContain("if: always()");
        expect(copy).toContain(HISTORY_FILE);
        const gateJob = workflow.slice(workflow.indexOf("\n  gate:"));
        const steps = [...gateJob.matchAll(/\n {6}- name: (.*)/g)].map((match) => match[1] ?? "");
        expect(steps[steps.findIndex((step) => step.startsWith("actions/checkout")) + 1]).toContain("Start the record of this run empty");
    });

    it("AC-dashboard-60: has a ship skill that writes the findings of every review, fixed or left with its reason, in a fixed section of the pull request description", () => {
        const step =
            skill("ship").split("7. **Push and open the pull request**")[1]?.split("8. **Wait for CI**")[0]?.replace(/\s+/g, " ") ?? "";

        expect(step).toContain("pull request description");
        expect(step).toContain("`## Review findings`");
        expect(step).toContain("fixed or not");
        expect(step).toContain("`- <kind> · <severity> · <guard> · <finding> (<file:line>) · fixed`");
        expect(step).toContain("`- <kind> · <severity> · <guard> · <finding> (<file:line>) · left: <why>`");
        expect(skill("ship")).toContain("`suwgate review-kinds`");
        expect(step).toContain("`none`");
    });

    it("has a ship skill that takes the size and the kind from the plan, and records and looks for faults before the push", () => {
        const text = skill("ship");
        const order = [
            "**Simplify**",
            "**Record**",
            "**Review**",
            "**`suwgate ship`.**",
            "**Push and open",
            "**Wait for CI**",
            "**PR proof.**",
        ];

        expect(text).toContain("`suwgate ship --plan`");
        expect(order.map((step) => text.indexOf(step))).toEqual(order.map((step) => text.indexOf(step)).toSorted((a, b) => a - b));
        expect(order.filter((step) => !text.includes(step))).toEqual([]);
        expect(text).toContain("`/suwagent:pr-proof record`");
    });

    it("has a garden skill that reads the review findings from that section of the merged pull requests, never from a page", () => {
        const heading =
            /`(## [^`]+)`/.exec(skill("ship").split("7. **Push and open the pull request**")[1] ?? "")?.[1] ?? "no heading in ship";
        const step = skill("garden").split("**What was recorded.**")[1]?.split("## Fix")[0]?.replace(/\s+/g, " ") ?? "";

        expect(step).toContain(`\`${heading}\``);
        for (const name of ["ship", "garden"]) expect(skill(name), name).toContain("`## What got in the way`");
        expect(step).toContain("pulls?state=closed&sort=updated");
        expect(skill("garden")).toContain("`garden.since`");
        expect(step).not.toMatch(/PR proof|docs\/visual|\bpage/);
    });

    it("starts on request only the skills that say so", () => {
        for (const name of ["dashboard", "dashboard-open", "update", "garden"]) {
            expect(frontmatter(skill(name))["description"], name).toMatch(/only when the user|never on your own initiative/);
        }
        expect(frontmatter(skill("insights"))["description"]).not.toMatch(/never on your own initiative/);
    });

    it("runs every hook through its launcher, which judges the repository of the call and does nothing where there is no suwgate", () => {
        const hooks = pluginHooks();

        expect((json("claude-plugin", ".claude-plugin", "plugin.json") as { hooks: string }).hooks).toBe("./context/hooks.json");
        for (const [event, entries] of Object.entries(hooks)) {
            for (const hook of entries.flatMap((entry) => entry.hooks))
                expect([hook.command, hook.args[0]], event).toEqual(["node", LAUNCHER]);
        }
        expect(hooks["SessionStart"]?.[0]?.matcher).toBe("startup|clear|compact");
        const start = hooks["SessionStart"]?.[0]?.hooks[0];
        expect([start?.args.slice(1), start?.timeout]).toEqual([["context"], 10]);
        const outside = mkdtempSync(path.join(tmpdir(), "suwgate-hook-"));
        writeFileSync(path.join(outside, "suwgate.yml"), "profiles: [library]\n");
        for (const cwd of [outside, tmpdir()]) {
            const result = launch(start ?? { command: "", args: [] }, { cwd }, tmpdir());
            expect([result.status, result.stdout], cwd).toEqual([0, ""]);
        }
        rmSync(outside, { recursive: true, force: true });
        const here = launch(start ?? { command: "", args: [] }, { cwd: path.join(ROOT, "src") }, tmpdir());
        expect(here.status).toBe(0);
        expect(here.stdout).toContain("/suwgate:ship");
    });

    it("records timing with every other hook, in the background, and records nothing where there is no suwgate", () => {
        const hooks = pluginHooks();
        const timed = [
            "UserPromptSubmit",
            "PermissionRequest",
            "PostToolUse",
            "PostToolUseFailure",
            "SubagentStart",
            "SubagentStop",
            "Stop",
        ];

        expect(Object.keys(hooks).sort()).toEqual(["PreToolUse", "SessionStart", ...timed].sort());
        for (const event of timed) {
            const [entry] = hooks[event] ?? [];
            expect([entry?.matcher, entry?.hooks[0]?.args.slice(1), entry?.hooks[0]?.async], event).toEqual([
                undefined,
                ["hook", "timing"],
                true,
            ]);
        }
        const result = launch(
            hooks["Stop"]?.[0]?.hooks[0] ?? { command: "", args: [] },
            { hook_event_name: "Stop", session_id: "s", cwd: tmpdir() },
            tmpdir(),
        );
        expect([result.status, result.stdout, result.stderr]).toEqual([0, "", ""]);
    });

    it("runs the gate's own hooks for the repository a call works in, also in a session started above several checkouts", () => {
        const hooks = pluginHooks();
        const [editEntry, bashEntry] = hooks["PreToolUse"] ?? [];
        const stopHook = hooks["Stop"]?.[0]?.hooks.find((hook) => hook.args.includes("stop"));

        expect([editEntry?.matcher, editEntry?.hooks[0]?.args.slice(1)]).toEqual([
            "Edit|Write|MultiEdit|NotebookEdit",
            ["hook", "guard-edit"],
        ]);
        expect([bashEntry?.matcher, bashEntry?.hooks[0]?.args.slice(1)]).toEqual(["Bash", ["hook", "guard-pr"]]);
        expect([stopHook?.args.slice(1), stopHook?.timeout, stopHook?.async]).toEqual([["hook", "stop"], 600, undefined]);
        const edit = { tool_name: "Edit", tool_input: { file_path: path.join(ROOT, "pnpm-lock.yaml") }, cwd: path.dirname(ROOT) };
        const above = launch(editEntry?.hooks[0] ?? { command: "", args: [] }, edit, path.dirname(ROOT));
        expect(above.status).toBe(2);
        expect(above.stderr).toContain("pnpm-lock.yaml is a generated lockfile");
        const wired = launch(editEntry?.hooks[0] ?? { command: "", args: [] }, edit, ROOT);
        expect([wired.status, wired.stderr]).toEqual([0, ""]);
        const outside = launch(
            editEntry?.hooks[0] ?? { command: "", args: [] },
            { tool_input: { file_path: path.join(tmpdir(), "pnpm-lock.yaml") }, cwd: ROOT },
            tmpdir(),
        );
        expect([outside.status, outside.stderr]).toEqual([0, ""]);
    });

    it("runs the gate's hooks of the checkout a command moves to, and the stop hook of every checkout under a folder above them", () => {
        const hooks = pluginHooks();
        const above = mkdtempSync(path.join(tmpdir(), "suwgate-above-"));
        for (const name of ["one", "two"]) {
            const checkout = path.join(above, name);
            mkdirSync(path.join(checkout, "node_modules", ".bin"), { recursive: true });
            spawnSync("git", ["init", "-q"], { cwd: checkout });
            writeFileSync(path.join(checkout, "suwgate.yml"), "profiles: [library]\n");
            writeFileSync(path.join(checkout, "node_modules", ".bin", "suwgate"), `#!/bin/sh\necho "${name} $*" >&2\nexit 2\n`, {
                mode: 0o755,
            });
        }
        const guardPr = hooks["PreToolUse"]?.[1]?.hooks[0] ?? { command: "", args: [] };
        const stopHook = hooks["Stop"]?.[0]?.hooks.find((hook) => hook.args.includes("stop")) ?? { command: "", args: [] };

        const moved = launch(guardPr, { tool_input: { command: "cd two && gh pr create --fill" }, cwd: above }, above);
        expect([moved.status, moved.stderr]).toEqual([2, "two hook guard-pr\n"]);
        const stayed = launch(guardPr, { tool_input: { command: "ls" }, cwd: above }, above);
        expect([stayed.status, stayed.stderr]).toEqual([0, ""]);
        const stopped = launch(stopHook, { hook_event_name: "Stop", cwd: above }, above);
        expect([stopped.status, stopped.stderr.split("\n").sort().join(" ").trim()]).toEqual([2, "one hook stop two hook stop"]);
        rmSync(above, { recursive: true, force: true });
    });

    it("AC-dashboard-69: records the branch of the worktree a call works in, and an event without a clue takes the branch of the same agent's last event", () => {
        const timing = pluginHooks()["Stop"]?.[0]?.hooks[0] ?? { command: "", args: [] };
        const above = mkdtempSync(path.join(tmpdir(), "suwgate-worktree-"));
        const main = path.join(above, "main");
        const worktree = path.join(above, "wt");
        const git = (...args: string[]) => spawnSync("git", args, { cwd: main, encoding: "utf8" });
        mkdirSync(main);
        git("init", "-q", "-b", "master");
        writeFileSync(path.join(main, "suwgate.yml"), "profiles: [library]\n");
        git("add", "suwgate.yml");
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "start");
        git("worktree", "add", "-q", "-b", "feature/w", worktree);
        for (const checkout of [main, worktree]) {
            mkdirSync(path.join(checkout, "node_modules", ".bin"), { recursive: true });
            writeFileSync(
                path.join(checkout, "node_modules", ".bin", "suwgate"),
                `#!/bin/sh\nexec "${process.execPath}" "${path.join(ROOT, "src", "cli.ts")}" "$@"\n`,
                { mode: 0o755 },
            );
        }
        const send = (input: object) => launch(timing, { session_id: "s", cwd: main, ...input }, main);

        send({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: `cd ${worktree} && git commit -m x` } });
        send({ hook_event_name: "PostToolUse", tool_name: "Skill", tool_input: { skill: "suwgate:ship" } });
        send({ hook_event_name: "Stop" });
        send({ hook_event_name: "UserPromptSubmit", session_id: "other" });
        send({ hook_event_name: "SubagentStart", agent_id: "a", agent_type: "worker" });
        send({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: `cd ${main} && git push` } });
        send({ hook_event_name: "Stop" });
        const written = readFileSync(path.join(main, ".git", "suwgate-timing.jsonl"), "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line) as { event: string; branch?: string });
        rmSync(above, { recursive: true, force: true });

        expect(written.map((event) => [event.event, event.branch])).toEqual([
            ["PostToolUse", "feature/w"],
            ["PostToolUse", "feature/w"],
            ["Stop", "feature/w"],
            ["UserPromptSubmit", "master"],
            ["SubagentStart", "master"],
            ["PostToolUse", "master"],
            ["Stop", "master"],
        ]);
    }, 60_000);

    it("stays out of the npm package", () => {
        expect((json("package.json") as { files: string[] }).files).not.toContain("claude-plugin");
    });

    it("has skills that name no suwgate command the CLI does not have", () => {
        const commands = commandsOf(usage());

        expect(commands).toEqual(expect.arrayContaining(["check", "step", "ship", "stats", "doctor", "dashboard"]));
        const named = SKILLS.flatMap((name) =>
            [...skill(name).matchAll(/`suwgate ([a-z][a-z-]*)/g)].map((match) => `${name}: ${match[1]}`),
        );
        const unknown = named.filter((entry) => !commands.includes(entry.split(": ")[1] ?? ""));
        expect(unknown, `skills name commands the CLI does not have: ${unknown.join(", ")}`).toEqual([]);
    });
    it("keeps the main skill on the version of the package, and the update skill with it", () => {
        const version = (json("package.json") as { version: string }).version;

        expect(skill("suwgate")).toContain(`Describes suwgate ${version}.`);
        expect(skill("update")).toContain(`suwgate ${version}`);
    });

    it("has an insights skill that names every top-level field of the --json output and no field that does not exist", () => {
        const fields = Object.keys(dashboardJson(collected()));
        const text = skill("insights");
        const rows = text.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| :-"));
        const tabled = rows.flatMap((row) =>
            [...(row.split(" | ")[1] ?? "").matchAll(/`([A-Za-z]+)(?:\.[\w.]+)?`/g)].map((match) => match[1] ?? ""),
        );

        const missing = fields.filter((field) => !text.includes(`\`${field}\``));
        expect(missing, `insights does not name: ${missing.join(", ")}`).toEqual([]);
        const invented = tabled.filter((field) => !fields.includes(field));
        expect(invented, `insights names fields the JSON does not have: ${invented.join(", ")}`).toEqual([]);
    });

    it("has an update skill that names the right marketplace and plugin and the auto-update step", () => {
        const text = skill("update");

        for (const phrase of [
            "claude plugin marketplace update suwgate",
            "claude plugin update suwgate@suwgate",
            "suwgate@suwgate",
            "/reload-plugins",
            "Enable auto-update",
            "autoUpdate",
            "extraKnownMarketplaces",
        ]) {
            expect(text).toContain(phrase);
        }
    });

    it("has a README section that is a complete install instruction and names every skill and no skill that does not exist", () => {
        const readme = read("README.md");
        const section = /## Claude Code plugin\n([\s\S]*?)\n## /.exec(readme)?.[1] ?? "";

        for (const phrase of [
            "/plugin marketplace add Manomenu/suwgate",
            "/plugin install suwgate@suwgate",
            "claude plugin marketplace add Manomenu/suwgate",
            "claude plugin install suwgate@suwgate",
            "extraKnownMarketplaces",
            '"autoUpdate": true',
            "known_marketplaces.json",
            "claude plugin list",
            "/reload-plugins",
            "/suwgate:update",
            "claude plugin install suwagent@suwalski-agent-plugin",
            "/plugin install suwagent@suwalski-agent-plugin",
            "https://github.com/Manomenu/suwalski-agent-plugin",
            '"suwalski-agent-plugin"',
        ]) {
            expect(section, phrase).toContain(phrase);
        }
        const rows = (section.split("| Agent")[0] ?? "")
            .split("\n")
            .filter((line) => line.startsWith("| `"))
            .map((line) => /^\| `(?:\/suwgate:)?([a-z-]+)`/.exec(line)?.[1] ?? "");
        expect(rows.toSorted()).toEqual(SKILLS);
        const named = [...section.matchAll(/\/suwgate:([a-z-]+)/g)].map((match) => match[1] ?? "");
        expect(named.filter((name) => !SKILLS.includes(name))).toEqual([]);
    });

    it("leaves no reference to the ship and garden skills of the suwagent plugin", () => {
        const files = [
            "AGENTS.shared.md",
            "README.md",
            "docs/usage.md",
            "docs/architecture.md",
            "src/session/prePush.ts",
            "src/session/guardPr.ts",
            "src/gate/dashboardPage.ts",
            ...SKILLS.map((name) => `claude-plugin/skills/${name}/SKILL.md`),
            ...AGENTS.map((name) => `claude-plugin/agents/${name}.md`),
        ];

        expect(files.filter((file) => /suwagent:(ship|garden)/.test(read(file)))).toEqual([]);
    });
});
