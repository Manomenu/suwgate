import { readFileSync } from "node:fs";

import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import { isNode, LineCounter, parseDocument, type Document } from "yaml";

import { GARDEN_FILE, type Finding, type GardenRegistry, type Guard } from "../../gate/contract.ts";

const SCHEMA_FILE = new URL("../../../schema/suwgate-garden.schema.json", import.meta.url);

const validate = new Ajv2020({ allErrors: true, strict: true }).compile<Partial<GardenRegistry>>(
    JSON.parse(readFileSync(SCHEMA_FILE, "utf8")) as object,
);

type Path = readonly (string | number)[];

interface Parsed {
    registry: GardenRegistry | null;
    problems: Finding[];
    lineOf: (path: Path) => number | undefined;
}

function pathOf(error: ErrorObject): Path {
    return error.instancePath
        .split("/")
        .slice(1)
        .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

function shown(path: Path): string {
    return path.reduce<string>(
        (text, part) => (typeof part === "number" ? `${text}[${part}]` : text === "" ? part : `${text}.${part}`),
        "",
    );
}

function problemOf(error: ErrorObject): string {
    const where = shown(pathOf(error)) || "the file";
    const params = error.params as Record<string, unknown>;
    switch (error.keyword) {
        case "required":
            return `${where} has no "${String(params["missingProperty"])}": every entry gives every field of its kind (schema/suwgate-garden.schema.json)`;
        case "additionalProperties":
            return `${where} has an unknown key "${String(params["additionalProperty"])}": check its spelling against schema/suwgate-garden.schema.json`;
        case "enum":
            return `${where} must be one of ${JSON.stringify(params["allowedValues"])}`;
        case "pattern":
            return where.endsWith("since") || where.endsWith("checked")
                ? `${where} is not a day: write it as YYYY-MM-DD`
                : where.endsWith("symbol")
                  ? `${where} is not a name of the code: give the one function or class name the workaround lives in`
                  : `${where} is empty or not valid: write it in plain words, or a path relative to the root`;
        default:
            return `${where} ${error.message ?? "is not valid"}`;
    }
}

function finding(message: string, line: number | undefined): Finding {
    return line === undefined ? { target: GARDEN_FILE, message } : { target: GARDEN_FILE, line, message };
}

function parse(text: string): Parsed {
    const lineCounter = new LineCounter();
    const document: Document = parseDocument(text, { lineCounter });
    const lineOf = (path: Path): number | undefined => {
        for (let length = path.length; length >= 0; length--) {
            const node: unknown = length === 0 ? document.contents : document.getIn(path.slice(0, length), true);
            if (isNode(node) && node.range !== undefined && node.range !== null) return lineCounter.linePos(node.range[0]).line;
        }
        return undefined;
    };
    if (document.errors.length > 0) {
        return {
            registry: null,
            lineOf,
            problems: document.errors.map((error) =>
                finding(`is not valid YAML: ${error.message.split("\n")[0] ?? ""}`, error.linePos?.[0].line),
            ),
        };
    }
    const value: unknown = document.toJS() ?? {};
    if (!validate(value)) {
        return {
            registry: null,
            lineOf,
            problems: (validate.errors ?? []).map((error) => finding(problemOf(error), lineOf(pathOf(error)))),
        };
    }
    return {
        registry: { workarounds: value.workarounds ?? [], numbers: value.numbers ?? [], promises: value.promises ?? [] },
        lineOf,
        problems: [],
    };
}

export function readGardenRegistry(text: string): GardenRegistry | null {
    return parse(text).registry;
}

const escaped = (symbol: string): string => symbol.replaceAll("$", "\\$");

export const gardenRegistry: Guard = {
    id: "garden-registry",
    description: `${GARDEN_FILE}, where /suwgate:garden writes the exceptions to the rules, follows its schema, and every workaround it names is still in its file`,
    profiles: "every",
    check: (context) => {
        if (!context.files.includes(GARDEN_FILE)) return [];
        const { registry, problems, lineOf } = parse(context.read(GARDEN_FILE));
        if (registry === null) return problems;
        return registry.workarounds.flatMap((workaround, index) => {
            const there =
                context.files.includes(workaround.file) &&
                new RegExp(`(?<![\\w$])${escaped(workaround.symbol)}(?![\\w$])`).test(context.read(workaround.file));
            if (there) return [];
            return [
                finding(
                    `the workaround ${workaround.symbol} is no longer in ${workaround.file}: remove the entry`,
                    lineOf(["workarounds", index]),
                ),
            ];
        });
    },
};
