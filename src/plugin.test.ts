import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { dashboardJson } from "./gate/dashboardJson.ts";
import { collected } from "./gate/dashboardTesting.ts";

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

    it("ships no hooks and stays out of the npm package", () => {
        expect(existsSync(path.join(PLUGIN, "hooks"))).toBe(false);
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
