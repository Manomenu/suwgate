import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const AGENTS = ["shipper", "simplifier"];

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

function shipArtifactName(): string {
    return /gh run download <id> -n (\S+) -D <folder>\/after/.exec(skill("ship").replace(/\s+/g, " "))?.[1] ?? "none";
}

function hookScript(): string {
    const hooks = json("claude-plugin", "context", "hooks.json") as { hooks: { SessionStart: { hooks: { args: string[] }[] }[] } };
    return hooks.hooks.SessionStart[0]?.hooks[0]?.args[1] ?? "";
}

function skill(name: string): string {
    return read("claude-plugin", "skills", name, "SKILL.md");
}

function usage(): string {
    return spawnSync(process.execPath, [path.join(ROOT, "src", "cli.ts"), "--help"], { encoding: "utf8" }).stdout;
}

function commandsOf(help: string): { commands: string[]; subcommands: string[]; flags: string[] } {
    const commands = new Set<string>();
    const subcommands = new Set<string>();
    for (const match of help.matchAll(/suwgate ([a-z][a-z-]*)(?: <([a-z|-]+)>)?/g)) {
        commands.add(match[1] ?? "");
        if (["hook", "dev", "verdict"].includes(match[1] ?? ""))
            (match[2] ?? "")
                .split("|")
                .filter((word) => word !== "")
                .forEach((word) => subcommands.add(word));
    }
    for (const match of help.matchAll(/suwgate dev <([a-z|-]+)>/g)) (match[1] ?? "").split("|").forEach((word) => subcommands.add(word));
    return {
        commands: [...commands],
        subcommands: [...subcommands],
        flags: [
            ...new Set(
                help
                    .split("\n")
                    .filter((line) => /^(usage:| {2}suwgate| {2}--)/.test(line))
                    .join("\n")
                    .match(/--[a-z][a-z-]*/g) ?? [],
            ),
        ],
    };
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

    it("has exactly two agents, shipper and simplifier, with a name, a description and tools, and no reviewer", () => {
        expect(readdirSync(path.join(PLUGIN, "agents")).toSorted()).toEqual(["shipper.md", "simplifier.md"]);
        const tools = (name: string) => (frontmatter(read("claude-plugin", "agents", `${name}.md`))["tools"] ?? "").split(", ");
        for (const name of AGENTS) {
            const fields = frontmatter(read("claude-plugin", "agents", `${name}.md`));
            expect([fields["name"], tools(name).length > 0, (fields["description"] ?? "") !== ""], name).toEqual([name, true, true]);
        }
        expect(tools("simplifier")).not.toEqual(expect.arrayContaining(["Agent"]));
        expect(tools("simplifier")).not.toEqual(expect.arrayContaining(["Skill"]));
        expect(tools("shipper")).toContain("Agent");
        expect(frontmatter(skill("ship"))["agent"]).toBe("suwgate:shipper");
        expect(skill("ship")).toContain("suwgate:simplifier");
        expect(skill("ship")).not.toContain("suwgate:reviewer");
    });

    it("a ship never ends its turn to wait for the simplifier: the simplifier leaves its lines in a result file the shipper waits for", () => {
        const step = skill("ship").split("3. **Simplify**")[1]?.split("4. **`suwgate ship`.**")[0] ?? "";
        expect(step).toContain("suwgate-simplify-result");
        expect(step).toMatch(/do not end your turn/i);
        expect(step).toContain("until [ -f");
        expect(read("claude-plugin", "agents", "simplifier.md")).toContain("result file");
        expect(read("claude-plugin", "agents", "shipper.md")).toMatch(/never end your turn before/i);
    });

    it("the gate workflow keeps the recordings from where Playwright writes by default and from where the applications send them", () => {
        const workflow = read(".github", "workflows", "gate.yml");
        const upload = /- name: Keep the recordings of the e2e tests[\s\S]*?(?=\n {2}\w|\n {6}- name:)/.exec(workflow)?.[0] ?? "";

        expect(upload).toContain("name: proof-media");
        expect(upload).toContain("${{ inputs.working-directory }}/e2e/test-results");
        expect(upload).toMatch(/\n\s+\.artifacts\/e2e\/test-results\n/);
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

    it("has a ship skill that names the artifact and the status context the gate workflow really uses", () => {
        const workflow = read(".github", "workflows", "gate.yml");
        const uploaded = [...workflow.matchAll(/actions\/upload-artifact[\s\S]*?\n\s+name:\s*(\S+)/g)].map((match) => match[1] ?? "");
        const artifact = shipArtifactName();
        const context = /-f context=(\S+)/.exec(workflow)?.[1];
        const text = skill("ship").replace(/\s+/g, " ");

        expect(uploaded, `gate.yml uploads ${uploaded.join(", ")}`).toContain(artifact);
        expect(context).toBeDefined();
        expect(text).toContain(`gh run download <id> -n ${artifact} -D <folder>/after`);
        expect(text).toContain(`gh run download <id> -n ${artifact} -D <folder>/before`);
        expect(text).toContain(`the context ${context} and`);
        expect(text).toContain("the recordings are in <folder>/after and <folder>/before");
    });

    it("has a ship skill that uses the suwagent review and proof and stops before pushing when suwagent is missing", () => {
        const text = skill("ship").replace(/\s+/g, " ");

        for (const phrase of [
            "/suwagent:agent-review",
            "/suwagent:pr-proof",
            "suwagent is required for the review and the PR proof",
            "/plugin marketplace add Manomenu/suwalski-agent-plugin",
            "/plugin install suwagent@suwalski-agent-plugin",
            "ship without review",
            "before pushing",
        ]) {
            expect(text, phrase).toContain(phrase);
        }
    });

    it("has a ship skill that knows a bug fix: a test red on the merge-base, proven by one scenario whose before is the bug", () => {
        const kind = skill("ship").split("2. **Kind of change**")[1]?.split("3. **Simplify**")[0]?.replace(/\s+/g, " ") ?? "";
        const proof = skill("ship").split("8. **PR proof.**")[1]?.replace(/\s+/g, " ") ?? "";

        expect(kind).toMatch(/\| bug fix +\| one scenario, before and after, where before is the bug/);
        expect(kind).toContain("Red on the merge-base is proven by running only that test");
        expect(proof).toContain("bug fix");
        expect(read("AGENTS.shared.md").replace(/\s+/g, " ")).toContain(
            "a bug fix one scenario, before and after, where before is the bug",
        );
    });

    it("has a ship skill whose contradiction stop names the two ways out: the failing test or the promise in the spec", () => {
        const step = skill("ship").split("2. **Kind of change**")[1]?.split("3. **Simplify**")[0] ?? "";
        const stop =
            step
                .split("\n\n")
                .find((paragraph) => paragraph.includes("contradiction"))
                ?.replace(/\s+/g, " ") ?? "";

        expect(stop).toContain("failing test");
        expect(stop).toContain("put the missing promise into the spec");
    });

    it("has no ship text that mentions a review page: the review returns its findings as a list", () => {
        const texts = [
            "claude-plugin/skills/ship/SKILL.md",
            "claude-plugin/skills/garden/SKILL.md",
            "claude-plugin/agents/shipper.md",
            "README.md",
            "AGENTS.shared.md",
        ];

        expect(texts.filter((file) => /review page/i.test(read(file).replace(/\s+/g, " ")))).toEqual([]);
    });

    it("has a ship skill that writes the guards of every review, fixed or not, in a fixed section of the pull request description", () => {
        const step =
            skill("ship").split("6. **Push and open the pull request**")[1]?.split("7. **Wait for CI**")[0]?.replace(/\s+/g, " ") ?? "";

        expect(step).toContain("pull request description");
        expect(step).toContain("`## Guard candidates`");
        expect(step).toContain("fixed or not");
        expect(step).toContain("`- <guard> · <finding> (<file:line>)`");
        expect(step).toContain("`none`");
    });

    it("has a garden skill that reads the guard candidates from that section of the merged pull requests, never from a page", () => {
        const heading =
            /`(## [^`]+)`/.exec(skill("ship").split("6. **Push and open the pull request**")[1] ?? "")?.[1] ?? "no heading in ship";
        const step = skill("garden").split("3. **Guard candidates")[1]?.split("4. **Mistakes")[0]?.replace(/\s+/g, " ") ?? "";

        expect(step).toContain(`\`${heading}\``);
        expect(step).toContain("gh pr list --state merged");
        expect(step).toContain("`garden.at`");
        expect(step).not.toMatch(/PR proof|docs\/visual|page/);
    });

    it("has a ship skill that computes the size, names the overrides in both languages and never skips a phase silently", () => {
        const text = skill("ship").replace(/\s+/g, " ");

        for (const phrase of [
            "small",
            "normal",
            "careful",
            "50 changed lines",
            "git diff --numstat",
            "without review",
            "bez review",
            "z review",
            "without simplify",
            "bez upraszczania",
            "with simplify",
            "can not remove the review from a careful change",
            "A skipped phase is never silent",
            "small change (12 lines of code, no spec): no simplify, no review",
        ]) {
            expect(text, phrase).toContain(phrase);
        }
    });

    it("starts on request only the skills that say so", () => {
        for (const name of ["dashboard", "dashboard-open", "update", "garden"]) {
            expect(frontmatter(skill(name))["description"], name).toMatch(/only when the user|never on your own initiative/);
        }
        expect(frontmatter(skill("insights"))["description"]).not.toMatch(/never on your own initiative/);
    });

    it("has a SessionStart hook declared in the manifest that prints nothing where there is no suwgate", () => {
        const hooks = json("claude-plugin", "context", "hooks.json") as {
            hooks: Record<string, { matcher: string; hooks: { command: string; args: string[]; timeout: number }[] }[]>;
        };

        expect(hooks.hooks["SessionStart"]?.[0]?.matcher).toBe("startup|clear|compact");
        const hook = hooks.hooks["SessionStart"]?.[0]?.hooks[0];
        expect(hook?.timeout).toBe(10);
        expect((json("claude-plugin", ".claude-plugin", "plugin.json") as { hooks: string }).hooks).toBe("./context/hooks.json");
        const script = hook?.args[1] ?? "";
        expect(hook?.args[0]).toBe("-c");
        expect(script.length).toBeGreaterThan(50);
        const outside = mkdtempSync(path.join(tmpdir(), "suwgate-hook-"));
        writeFileSync(path.join(outside, "suwgate.yml"), "profiles: [library]\n");
        for (const project of [outside, tmpdir()]) {
            const result = spawnSync("sh", ["-c", script], { env: { ...process.env, CLAUDE_PROJECT_DIR: project }, encoding: "utf8" });
            expect([result.status, result.stdout]).toEqual([0, ""]);
        }
        rmSync(outside, { recursive: true, force: true });
        const here = spawnSync("sh", ["-c", script], { env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT }, encoding: "utf8" });
        expect(here.status).toBe(0);
        expect(here.stdout).toContain("/suwgate:ship");
    });

    it("finds the repository from the hook's cwd only where the project Claude Code names has no suwgate.yml, the nearest one up", () => {
        const hooks = json("claude-plugin", "context", "hooks.json") as { hooks: Record<string, { hooks: { args: string[] }[] }[]> };
        const parent = mkdtempSync(path.join(tmpdir(), "suwgate-hook-cwd-"));
        const record = path.join(parent, "record");
        const repository = (dir: string): string => {
            mkdirSync(path.join(dir, "node_modules", ".bin"), { recursive: true });
            mkdirSync(path.join(dir, "sub"), { recursive: true });
            writeFileSync(path.join(dir, "suwgate.yml"), "profiles: [library]\n");
            const bin = path.join(dir, "node_modules", ".bin", "suwgate");
            writeFileSync(bin, `#!/bin/sh\nprintf '%s|%s|%s\\n' "$PWD" "$CLAUDE_PROJECT_DIR" "$(cat)" >> "${record}"\necho context\n`);
            chmodSync(bin, 0o755);
            return dir;
        };
        const first = repository(path.join(parent, "first"));
        const second = repository(path.join(parent, "second"));
        const inner = repository(path.join(first, "inner"));
        const run = (event: string, projectDir: string, input: string): string => {
            rmSync(record, { force: true });
            const result = spawnSync("sh", hooks.hooks[event]?.[0]?.hooks[0]?.args ?? [], {
                cwd: parent,
                env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
                input,
                encoding: "utf8",
            });
            expect(result.status, event).toBe(0);
            return existsSync(record) ? readFileSync(record, "utf8") : "";
        };
        const compact = (cwd: string): string =>
            JSON.stringify({ session_id: "s", cwd, hook_event_name: "Stop", tool_input: { cwd: "/" } });
        const spaced = (cwd: string): string => JSON.stringify({ session_id: "s", cwd }, null, 1);

        const large = JSON.stringify({ session_id: "s", tool_response: "x".repeat(200_000) });
        const malformed = [`{"cwd":null}`, `{"cwd":"relative"}`, `{"cwd":"C:\\\\Users"}`, large];

        try {
            for (const event of Object.keys(hooks.hooks)) {
                for (const input of [compact(path.join(first, "sub")), compact(second), compact(parent), "", "{}"])
                    expect(run(event, first, input), `${event} local`).toBe(`${first}|${first}|${input}\n`);

                expect(run(event, parent, compact(path.join(first, "sub"))), `${event} cloud`).toBe(
                    `${first}|${first}|${compact(path.join(first, "sub"))}\n`,
                );
                expect(run(event, parent, spaced(second)), `${event} cloud`).toBe(`${second}|${second}|${spaced(second)}\n`);
                expect(run(event, parent, compact(path.join(inner, "sub"))), `${event} nearest`).toContain(`${inner}|${inner}|`);
                for (const input of [compact(parent), compact(tmpdir()), "", "{}", ...malformed])
                    expect(run(event, parent, input), `${event} none`).toBe("");
            }
        } finally {
            rmSync(parent, { recursive: true, force: true });
        }
    });

    it("records timing with every other hook, in the background, and records nothing where there is no suwgate", () => {
        const hooks = json("claude-plugin", "context", "hooks.json") as {
            hooks: Record<string, { matcher?: string; hooks: { command: string; args: string[]; async?: boolean }[] }[]>;
        };
        const timed = [
            "UserPromptSubmit",
            "PermissionRequest",
            "PostToolUse",
            "PostToolUseFailure",
            "SubagentStart",
            "SubagentStop",
            "Stop",
        ];

        expect(Object.keys(hooks.hooks).sort()).toEqual(["SessionStart", ...timed].sort());
        for (const event of timed) {
            const [entry] = hooks.hooks[event] ?? [];
            expect([entry?.matcher, entry?.hooks[0]?.command, entry?.hooks[0]?.args[0], entry?.hooks[0]?.async], event).toEqual([
                undefined,
                "sh",
                "-c",
                true,
            ]);
            expect(entry?.hooks[0]?.args[1], event).toContain("hook timing");
        }
        expect(new Set(timed.map((event) => hooks.hooks[event]?.[0]?.hooks[0]?.args[1])).size).toBe(1);
        const input = JSON.stringify({ hook_event_name: "Stop", session_id: "s" });
        const result = spawnSync("sh", hooks.hooks["Stop"]?.[0]?.hooks[0]?.args ?? [], {
            env: { ...process.env, CLAUDE_PROJECT_DIR: tmpdir() },
            input,
            encoding: "utf8",
        });
        expect([result.status, result.stdout, result.stderr]).toEqual([0, "", ""]);
    });

    it("says the ship rule and the three sizes in the same words in the context, the main skill and the shared rules", () => {
        const sizes = "a small change gets the gate only, a normal one also simplify and review, a careful one cannot drop the review";
        const context = spawnSync("sh", ["-c", hookScript()], {
            env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
            encoding: "utf8",
        }).stdout;

        for (const text of [context, skill("suwgate").replace(/\s+/g, " "), read("AGENTS.shared.md").replace(/\s+/g, " ")])
            expect(text).toContain(sizes);
    });

    it("stays out of the npm package", () => {
        expect((json("package.json") as { files: string[] }).files).not.toContain("claude-plugin");
    });

    it("keeps the main skill equal to the CLI: names every command, subcommand and flag of the usage, and no command that does not exist", () => {
        const { commands, subcommands, flags } = commandsOf(usage());
        const main = skill("suwgate");

        expect(commands).toEqual(
            expect.arrayContaining([
                "check",
                "step",
                "hook",
                "ship",
                "stats",
                "doctor",
                "dashboard",
                "garden-ran",
                "dev",
                "agents-shared",
                "verdict",
            ]),
        );
        const missing = [
            ...commands.filter((command) => !main.includes(`suwgate ${command}`)),
            ...subcommands.filter((word) => !new RegExp(`(?<![\\w-])${word}(?![\\w-])`).test(main)),
            ...flags.filter((flag) => !main.includes(flag)),
        ];
        expect(missing, `the suwgate skill is missing: ${missing.join(", ")}`).toEqual([]);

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

    it("covers guardSets, stats, doctor and holdout scenarios in the main skill", () => {
        const main = skill("suwgate");

        for (const word of ["guardSets", "suwgate stats", "suwgate doctor", "Holdout scenarios"]) expect(main).toContain(word);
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
