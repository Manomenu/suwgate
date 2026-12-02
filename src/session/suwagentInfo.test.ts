import { describe, expect, it } from "vitest";

import { findSuwagent, type PluginFiles } from "./suwagentInfo.ts";

const INSTALL = "/cfg/plugins/cache/suwagent/abc";

function files(entries: Record<string, string>): PluginFiles {
    return {
        read: (file) => entries[file] ?? null,
        list: (folder) => [
            ...new Set(
                Object.keys(entries)
                    .filter((file) => file.startsWith(`${folder}/`))
                    .map((file) => file.slice(folder.length + 1).split("/")[0] ?? ""),
            ),
        ],
    };
}

function installed(entries: unknown[]): Record<string, string> {
    return {
        "/cfg/plugins/installed_plugins.json": JSON.stringify({
            plugins: { "suwagent@market": entries, "other@market": [{ scope: "user", installPath: "/x" }] },
        }),
    };
}

const plugin = {
    ...installed([{ scope: "user", installPath: INSTALL, version: "abc" }]),
    [`${INSTALL}/skills/garden/SKILL.md`]:
        "---\nname: garden\ndescription: One weekly run: it fixes docs. Start it only when the user asks for it, never on your own initiative.\n---\nbody",
    [`${INSTALL}/skills/ship/SKILL.md`]: "---\nname: ship\ndescription: Take a change to a pull request. It runs the gate.\n---\n",
    [`${INSTALL}/skills/empty/notes.md`]: "no skill file",
    [`${INSTALL}/agents/reviewer.md`]: "---\nname: reviewer\ndescription: Reads a diff.\ntools: Read, Grep\n---\nbody",
    [`${INSTALL}/hooks/hooks.json`]: JSON.stringify({
        description: "Ask before a merge",
        hooks: {
            PreToolUse: [
                {
                    matcher: "Bash",
                    hooks: [{ type: "command", command: "python3", args: ["${CLAUDE_PLUGIN_ROOT}/scripts/guard-merge.py"] }],
                },
            ],
        },
    }),
};

describe("reading the installed suwagent", () => {
    it("AC-dashboard-8: reads the version, every skill with its first sentence and how it starts, every hook and every agent", () => {
        const info = findSuwagent("/cfg", "/repo", files(plugin));

        expect(info).toEqual({
            version: "abc",
            skills: [
                { name: "garden", summary: "One weekly run: it fixes docs.", onlyWhenAsked: true },
                { name: "ship", summary: "Take a change to a pull request.", onlyWhenAsked: false },
            ],
            hookDescription: "Ask before a merge",
            hooks: [{ event: "PreToolUse", matcher: "Bash", script: "guard-merge.py" }],
            agents: [{ name: "reviewer", description: "Reads a diff.", tools: "Read, Grep" }],
        });
    });

    it("AC-dashboard-8: lists a skill added to the plugin without any change here", () => {
        const added = { ...plugin, [`${INSTALL}/skills/new-one/SKILL.md`]: "---\nname: new-one\ndescription: A new skill.\n---\n" };

        expect(findSuwagent("/cfg", "/repo", files(added))?.skills.map((skill) => skill.name)).toEqual(["garden", "new-one", "ship"]);
    });

    it("AC-dashboard-8: is nothing when the plugin is not installed", () => {
        expect(findSuwagent("/cfg", "/repo", files({}))).toBeNull();
        expect(
            findSuwagent("/cfg", "/repo", files(installed([{ scope: "project", projectPath: "/other", installPath: INSTALL }]))),
        ).toBeNull();
    });

    it("prefers the entry installed for this repository over the user one", () => {
        const both = installed([
            { scope: "user", installPath: INSTALL, version: "user" },
            { scope: "project", projectPath: "/repo", installPath: INSTALL, version: "project" },
        ]);

        expect(findSuwagent("/cfg", "/repo", files({ ...plugin, ...both }))?.version).toBe("project");
    });
});
