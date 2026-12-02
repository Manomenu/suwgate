import path from "node:path";

interface SuwagentSkill {
    name: string;
    summary: string;
    onlyWhenAsked: boolean;
}

interface SuwagentHook {
    event: string;
    matcher: string;
    script: string;
}

interface SuwagentAgent {
    name: string;
    description: string;
    tools: string;
}

export interface SuwagentInfo {
    version: string;
    skills: SuwagentSkill[];
    hookDescription: string;
    hooks: SuwagentHook[];
    agents: SuwagentAgent[];
}

export interface PluginFiles {
    read: (file: string) => string | null;
    list: (folder: string) => string[];
}

type Json = Record<string, unknown>;

const PLUGIN_PREFIX = "suwagent@";
const ONLY_ON_REQUEST = /only when the user (?:explicitly )?asks|never on your own initiative/i;

function record(value: unknown): Json | null {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function text(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function parseJson(source: string | null): Json | null {
    if (source === null) return null;
    try {
        return record(JSON.parse(source));
    } catch {
        return null;
    }
}

function frontmatter(source: string | null): Record<string, string> {
    const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source ?? "")?.[1];
    if (block === undefined) return {};
    const fields: Record<string, string> = {};
    let key = "";
    for (const line of block.split(/\r?\n/)) {
        const start = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
        if (start !== null) {
            key = start[1] ?? "";
            fields[key] = (start[2] ?? "").replace(/^(["'])(.*)\1$/, "$2");
        } else if (key !== "" && /^\s+\S/.test(line)) {
            fields[key] = `${fields[key] ?? ""} ${line.trim()}`.trim();
        }
    }
    return fields;
}

function firstSentence(description: string): string {
    return /^(.+?[.!?])(?:\s|$)/s.exec(description)?.[1] ?? description;
}

function installedEntry(configDir: string, root: string, files: PluginFiles): { installPath: string; version: string } | null {
    const plugins = record(parseJson(files.read(path.join(configDir, "plugins", "installed_plugins.json")))?.["plugins"]);
    if (plugins === null) return null;
    const entries = Object.entries(plugins)
        .filter(([key]) => key.startsWith(PLUGIN_PREFIX))
        .flatMap(([, list]) => (Array.isArray(list) ? (list as unknown[]) : []))
        .flatMap((entry): Json[] => {
            const own = record(entry);
            return own === null ? [] : [own];
        });
    const here = entries.find(
        (entry) => text(entry["projectPath"]) !== "" && path.resolve(text(entry["projectPath"])) === path.resolve(root),
    );
    const chosen = here ?? entries.find((entry) => entry["scope"] === "user");
    if (chosen === undefined || text(chosen["installPath"]) === "") return null;
    return { installPath: text(chosen["installPath"]), version: text(chosen["version"]) || "unknown" };
}

function hooksOf(source: Json | null): SuwagentHook[] {
    return Object.entries(record(source?.["hooks"]) ?? {}).flatMap(([event, groups]) =>
        (Array.isArray(groups) ? groups : []).flatMap((group) => {
            const own = record(group);
            return (Array.isArray(own?.["hooks"]) ? own["hooks"] : []).flatMap((hook) => {
                const command = record(hook);
                if (command === null) return [];
                const args = Array.isArray(command["args"]) ? command["args"].map(text) : [];
                const script = path.basename(args.at(-1) ?? text(command["command"]));
                return [{ event, matcher: text(own?.["matcher"]) || "any", script }];
            });
        }),
    );
}

export function findSuwagent(configDir: string, root: string, files: PluginFiles): SuwagentInfo | null {
    const entry = installedEntry(configDir, root, files);
    if (entry === null) return null;
    const inside = (...parts: string[]) => path.join(entry.installPath, ...parts);
    const skills = files
        .list(inside("skills"))
        .toSorted()
        .flatMap((folder) => {
            const source = files.read(inside("skills", folder, "SKILL.md"));
            if (source === null) return [];
            const fields = frontmatter(source);
            const description = fields["description"] ?? "";
            return [
                { name: fields["name"] ?? folder, summary: firstSentence(description), onlyWhenAsked: ONLY_ON_REQUEST.test(description) },
            ];
        });
    const agents = files
        .list(inside("agents"))
        .filter((file) => file.endsWith(".md"))
        .toSorted()
        .map((file) => {
            const fields = frontmatter(files.read(inside("agents", file)));
            return {
                name: fields["name"] ?? file.replace(/\.md$/, ""),
                description: fields["description"] ?? "",
                tools: fields["tools"] ?? "",
            };
        });
    const hookFile = parseJson(files.read(inside("hooks", "hooks.json")));
    return { version: entry.version, skills, hookDescription: text(hookFile?.["description"]), hooks: hooksOf(hookFile), agents };
}
