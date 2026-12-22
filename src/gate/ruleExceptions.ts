import { isMap, isSeq, LineCounter, parseDocument } from "yaml";

import { CONFIG_FILE } from "./config.ts";
import type { GardenRegistry, UnbackedNumber } from "./contract.ts";
import { filesAt, textsAt } from "./mainCode.ts";
import { git } from "../git.ts";

type RuleExceptionStatus =
    | { status: "yes, at garden"; at: string }
    | { status: "not changed since the garden"; at: string }
    | { status: "its code changed: garden checks" }
    | { status: "ask you" }
    | { status: "remove it" }
    | { status: "back it" }
    | { status: "waits for"; guard: string };

export interface RuleException {
    what: string;
    place: string;
    reason: string | null;
    since: string;
    status: RuleExceptionStatus;
}

export interface RuleExceptions {
    workarounds: RuleException[] | null;
    disabledGuards: RuleException[];
    unbackedNumbers: RuleException[] | null;
    unguardedPromises: RuleException[] | null;
}

export interface RuleExceptionsInput {
    root: string;
    ref: string;
    registry: GardenRegistry | null;
    lastGarden: string | null;
    now: Date;
}

interface Directive {
    files: RegExp;
    pattern: RegExp;
    reason: RegExp | null;
    outsideStrings?: true;
}

const JS_TEST = /\.(test|spec|e2e)\.[cm]?[jt]sx?$|(^|\/)e2e\/.+\.[cm]?[jt]sx?$/;
const FIXTURE = /(^|\/)(fixtures?|__fixtures__)\//;
const QUOTES = new Set(["'", '"', "`"]);

function withoutStrings(source: string): string[] {
    let quote: string | null = null;
    let code = "";
    for (let index = 0; index < source.length; index++) {
        const char = source[index] ?? "";
        if (quote === null) {
            if (QUOTES.has(char)) quote = char;
            code += char;
        } else if (char === "\\" && index + 1 < source.length && source[index + 1] !== "\n") {
            code += "  ";
            index++;
        } else if (char === quote || (char === "\n" && quote !== "`")) {
            quote = null;
            code += char;
        } else code += char === "\n" ? char : " ";
    }
    return code.split("\n");
}

function argumentsFrom(source: string, start: number): string {
    let depth = 0;
    let quote: string | null = null;
    for (let index = start; index < source.length; index++) {
        const char = source[index] ?? "";
        if (quote !== null) {
            if (char === "\\" && source[index - 1] !== "@") index++;
            else if (char === quote) quote = null;
        } else if (QUOTES.has(char)) quote = char;
        else if (char === "(") depth++;
        else if (char === ")" && --depth <= 0) return source.slice(start, index + 1);
    }
    return source.slice(start);
}

const DIRECTIVES: readonly Directive[] = [
    {
        files: JS_TEST,
        pattern: /\b(?:it|test|describe)(?:\.(?:describe|concurrent|serial|parallel))*\.(?:skip|skipIf|fixme)\b/,
        reason: /\.(?:skip|fixme)\s*\(\s*[^\s"'`][^,]*,\s*(["'`])(?<reason>(?:(?!\1).)+)\1/,
        outsideStrings: true,
    },
    { files: /\.cs$/, pattern: /\bSkip\s*=\s*"/, reason: /\bSkip\s*=\s*"(?<reason>(?:[^"\\]|\\.)+)"/ },
    {
        files: /\.cs$/,
        pattern: /\[\s*(?:assembly:\s*|module:\s*)?(?:Unconditional)?SuppressMessage(?:Attribute)?\s*\(/,
        reason: /\bJustification\s*=\s*@?"(?<reason>(?:[^"\\]|\\.)+)"/,
    },
    { files: /\.(sh|bash)$|(^|\/)[^./]+$/, pattern: /^\s*#\s*shellcheck\s+disable=\S+/, reason: null },
];

const PROPOSALS: Readonly<Record<UnbackedNumber["proposal"], RuleExceptionStatus>> = {
    ask: { status: "ask you" },
    remove: { status: "remove it" },
    back: { status: "back it" },
};

function day(time: Date): string {
    return time.toISOString().slice(0, 10);
}

function endOfDay(text: string): Date {
    return new Date(`${text}T23:59:59.999Z`);
}

interface Main {
    root: string;
    ref: string;
    files: readonly string[];
}

function lastCommitted({ root, ref }: Main, target: string): Date | null {
    const seconds = git(root, ["log", "-1", "--format=%ct", ref, "--", target])?.trim() ?? "";
    return seconds === "" ? null : new Date(Number(seconds) * 1000);
}

function lineWritten({ root, ref }: Main, file: string, line: number, now: Date): Date {
    const blame = git(root, ["blame", "--porcelain", "-L", `${line},${line}`, ref, "--", file]) ?? "";
    const seconds = /^committer-time (\d+)$/m.exec(blame)?.[1];
    return seconds === undefined ? now : new Date(Number(seconds) * 1000);
}

function sinceGarden(lastGarden: Date | null, written: Date, touched: readonly string[], main: Main): RuleExceptionStatus {
    if (lastGarden === null || written > lastGarden) return { status: "its code changed: garden checks" };
    const changed = touched.some((target) => (lastCommitted(main, target) ?? new Date(0)) > lastGarden);
    return changed ? { status: "its code changed: garden checks" } : { status: "not changed since the garden", at: day(lastGarden) };
}

interface ConfigEntry {
    what: string;
    reason: string;
    line: number;
    target: string | null;
}

function configEntries({ root, ref }: Main): ConfigEntry[] {
    const source = textsAt(root, ref, [CONFIG_FILE]).get(CONFIG_FILE);
    if (source === undefined) return [];
    const lineCounter = new LineCounter();
    const document = parseDocument(source, { lineCounter });
    const entries = (keys: readonly string[], describe: (entry: Record<string, unknown>) => string) => {
        const list = document.getIn(keys, true);
        if (!isSeq(list)) return [];
        return list.items.flatMap((item): ConfigEntry[] => {
            if (!isMap(item) || item.range === undefined || item.range === null) return [];
            const entry = item.toJSON() as Record<string, unknown>;
            const reason = entry["reason"];
            if (typeof reason !== "string") return [];
            const named = entry["target"];
            return [
                {
                    what: describe(entry),
                    reason,
                    line: lineCounter.linePos(item.range[0]).line,
                    target: typeof named === "string" ? named : null,
                },
            ];
        });
    };
    return [
        ...entries(["exceptions"], (entry) => `${String(entry["guard"])} lets ${String(entry["target"])} through`),
        ...entries(["guards", "skip"], (entry) => `the guard ${String(entry["guard"])} is skipped`),
        ...entries(["steps", "skip"], (entry) => `the step ${String(entry["step"])} is skipped`),
    ];
}

const holds = ({ files }: Main, target: string): boolean => files.some((file) => file === target || file.startsWith(`${target}/`));

function disabledGuards(main: Main, lastGarden: Date | null, now: Date): RuleException[] {
    const configured = configEntries(main).map((entry): RuleException => {
        const written = lineWritten(main, CONFIG_FILE, entry.line, now);
        const touched = entry.target !== null && holds(main, entry.target) ? [entry.target] : [];
        return {
            what: entry.what,
            place: `${CONFIG_FILE}:${entry.line}`,
            reason: entry.reason,
            since: day(written),
            status: sinceGarden(lastGarden, written, touched, main),
        };
    });
    const directivesOf = (file: string) => (FIXTURE.test(file) ? [] : DIRECTIVES.filter((directive) => directive.files.test(file)));
    const sources = textsAt(
        main.root,
        main.ref,
        main.files.filter((file) => directivesOf(file).length > 0),
    );
    const scanned = [...sources].flatMap(([file, source]) => {
        const directives = directivesOf(file);
        const lines = source.split("\n");
        const code = directives.some((directive) => directive.outsideStrings) ? withoutStrings(source) : lines;
        const lineStarts = lines.reduce<number[]>((starts, line, index) => [...starts, (starts[index] ?? 0) + line.length + 1], [0]);
        return lines.flatMap((text, index) => {
            const directive = directives.find((candidate) => candidate.pattern.test(candidate.outsideStrings ? (code[index] ?? "") : text));
            if (directive === undefined) return [];
            const matchAt = directive.pattern.exec(directive.outsideStrings ? (code[index] ?? "") : text)?.index ?? 0;
            const statement = argumentsFrom(source, (lineStarts[index] ?? 0) + matchAt);
            const written = lineWritten(main, file, index + 1, now);
            return [
                {
                    what: text.trim(),
                    place: `${file}:${index + 1}`,
                    reason: directive.reason?.exec(statement)?.groups?.["reason"] ?? null,
                    since: day(written),
                    status: sinceGarden(lastGarden, written, [file], main),
                },
            ];
        });
    });
    return [...configured, ...scanned];
}

export function ruleExceptions(input: RuleExceptionsInput): RuleExceptions {
    const { root, ref, registry, now } = input;
    const main: Main = { root, ref, files: filesAt(root, ref) };
    const lastGarden = input.lastGarden === null ? null : new Date(input.lastGarden);
    if (registry === null)
        return { workarounds: null, disabledGuards: disabledGuards(main, lastGarden, now), unbackedNumbers: null, unguardedPromises: null };
    return {
        workarounds: registry.workarounds.map((workaround) => {
            const changed = (lastCommitted(main, workaround.file) ?? new Date(0)) > endOfDay(workaround.checked);
            return {
                what: workaround.symbol,
                place: workaround.file,
                reason: workaround.reason,
                since: workaround.since,
                status: changed ? { status: "its code changed: garden checks" } : { status: "yes, at garden", at: workaround.checked },
            };
        }),
        disabledGuards: disabledGuards(main, lastGarden, now),
        unbackedNumbers: registry.numbers.map((entry) => ({
            what: entry.number,
            place: entry.file,
            reason: entry.context,
            since: entry.since,
            status: PROPOSALS[entry.proposal],
        })),
        unguardedPromises: registry.promises.map((entry) => ({
            what: entry.promise,
            place: entry.file,
            reason: entry.context,
            since: entry.since,
            status: { status: "waits for", guard: entry.waitsFor },
        })),
    };
}
