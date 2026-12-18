import { readFileSync } from "node:fs";
import path from "node:path";

import { isProductCode, type Profile } from "./contract.ts";

const MEASURED = ["web", "library", "dotnet"] as const;
export type MeasuredProfile = (typeof MEASURED)[number];

const WORST_FILES = 10;

interface TangledFile {
    file: string;
    dependencies: number;
    tangledWith: string[];
}

export interface PartStructure {
    profile: MeasuredProfile;
    files: number;
    reach: number;
    tangle: string[];
    worst: TangledFile[];
}

export type Graph = ReadonlyMap<string, readonly string[]>;
export type Read = (file: string) => string;

const TYPESCRIPT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TS_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const JS_TO_TS: Readonly<Record<string, readonly string[]>> = {
    ".js": [".ts", ".tsx"],
    ".jsx": [".tsx"],
    ".mjs": [".mts"],
    ".cjs": [".cts"],
};
const SPECIFIER = /\b(?:from|import|require)\s*\(?\s*["']([^"'\n]+)["']/g;

export interface PartGraph {
    profile: MeasuredProfile;
    graph: Graph;
}

export function partGraphs(
    read: Read,
    profiles: readonly Profile[],
    directories: Readonly<Partial<Record<Profile, string>>>,
    files: readonly string[],
): PartGraph[] {
    return MEASURED.filter((profile) => profiles.includes(profile)).map((profile) => {
        const directory = directories[profile] ?? "";
        const inside = files.filter((file) => isProductCode(file, { profiles: [profile], directories }));
        const graph =
            profile === "dotnet"
                ? csharpGraph(
                      inside.filter((file) => file.endsWith(".cs")),
                      read,
                  )
                : typescriptGraph(
                      inside.filter((file) => TYPESCRIPT.test(file)),
                      read,
                      pathsOf(read, directory),
                  );
        return { profile, graph };
    });
}

export function measureStructure(
    root: string,
    profiles: readonly Profile[],
    directories: Readonly<Partial<Record<Profile, string>>>,
    files: readonly string[],
): PartStructure[] {
    const read: Read = (file) => readFileSync(path.join(root, file), "utf8");
    return partGraphs(read, profiles, directories, files).map(({ profile, graph }) => ({ profile, ...structureOf(graph) }));
}

interface PathMapping {
    base: string;
    paths: Readonly<Record<string, readonly string[]>>;
}

function pathsOf(read: Read, directory: string): PathMapping {
    try {
        const config = JSON.parse(read(path.posix.join(directory, "tsconfig.json"))) as {
            compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
        };
        return {
            base: path.posix.join(directory, config.compilerOptions?.baseUrl ?? "."),
            paths: config.compilerOptions?.paths ?? {},
        };
    } catch {
        return { base: directory, paths: {} };
    }
}

function mapped(specifier: string, mapping: PathMapping): string[] {
    return Object.entries(mapping.paths).flatMap(([pattern, targets]) => {
        const star = pattern.indexOf("*");
        const matched =
            star === -1
                ? specifier === pattern
                    ? ""
                    : null
                : specifier.startsWith(pattern.slice(0, star)) && specifier.endsWith(pattern.slice(star + 1))
                  ? specifier.slice(star, specifier.length - (pattern.length - star - 1))
                  : null;
        return matched === null ? [] : targets.map((target) => path.posix.join(mapping.base, target.replace("*", matched)));
    });
}

function candidates(target: string): string[] {
    const extension = path.posix.extname(target);
    const swapped = (JS_TO_TS[extension] ?? []).map((replacement) => target.slice(0, -extension.length) + replacement);
    return [
        target,
        ...swapped,
        ...TS_EXTENSIONS.map((added) => target + added),
        ...TS_EXTENSIONS.map((added) => `${target}/index${added}`),
    ];
}

export function typescriptGraph(files: readonly string[], read: Read, mapping: PathMapping = { base: "", paths: {} }): Graph {
    const known = new Set(files);
    return new Map(
        files.map((file) => {
            const targets = [...read(file).matchAll(SPECIFIER)].flatMap(([, specifier = ""]) =>
                specifier.startsWith(".") ? [path.posix.join(path.posix.dirname(file), specifier)] : mapped(specifier, mapping),
            );
            const resolved = targets.flatMap((target) => candidates(target).find((candidate) => known.has(candidate)) ?? []);
            return [file, unique(resolved.filter((dependency) => dependency !== file))];
        }),
    );
}

const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y;
const CHARACTER = /'(?:[^'\\\n]|\\.)*'/y;
const STRING_START = /(\$*)(@?)(\$*)("{3,}|")/y;

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
    pattern.lastIndex = at;
    return pattern.exec(text);
}

function codeOf(text: string, from: number, inHole: boolean): { code: string; end: number } {
    let code = "";
    let depth = 0;
    let at = from;
    while (at < text.length) {
        const skipped = matchAt(COMMENT, text, at) ?? matchAt(CHARACTER, text, at);
        const string = matchAt(STRING_START, text, at);
        if (skipped) {
            code += " ";
            at += skipped[0].length;
        } else if (string) {
            const [opening, before = "", verbatim = "", after = "", quotes = ""] = string;
            const literal = holesOf(text, at + opening.length, before.length + after.length, verbatim !== "", quotes);
            code += `"" ${literal.holes} `;
            at = literal.end;
        } else {
            const character = text.charAt(at);
            if (character === "{") depth += 1;
            if (character === "}" && inHole && depth === 0) return { code, end: at };
            if (character === "}") depth -= 1;
            code += character;
            at += 1;
        }
    }
    return { code, end: at };
}

function holesOf(text: string, from: number, dollars: number, verbatim: boolean, quotes: string): { holes: string; end: number } {
    const raw = quotes.length >= 3;
    const escapes = !raw && !verbatim;
    let holes = "";
    let at = from;
    while (at < text.length) {
        const character = text.charAt(at);
        if (raw && text.startsWith(quotes, at)) return { holes, end: at + quotes.length };
        if (!raw && character === '"' && verbatim && text.charAt(at + 1) === '"') at += 2;
        else if (!raw && character === '"') return { holes, end: at + 1 };
        else if (escapes && character === "\\") at += 2;
        else if (escapes && character === "\n") return { holes, end: at };
        else if (dollars > 0 && character === "{") {
            const braces = /\{+/y;
            braces.lastIndex = at;
            const run = braces.exec(text)?.[0].length ?? 1;
            const opens = raw ? run >= dollars : run % 2 === 1;
            at += run;
            if (opens) {
                const hole = codeOf(text, at, true);
                holes += ` ${hole.code}`;
                at = hole.end + (raw ? dollars : 1);
            }
        } else at += 1;
    }
    return { holes, end: at };
}
const NAMESPACE = /\bnamespace\s+([\w.]+)/;
const USING = /^\s*(?:global\s+)?using\s+(?!static\b)([\w.]+)\s*;/gm;
const GLOBAL_USING = /^\s*global\s+using\s+(?!static\b)([\w.]+)\s*;/gm;
const DECLARATION = /\b(?:class|struct|interface|enum|record)\s+(?:class\s+|struct\s+)?([A-Za-z_]\w*)/g;
const DELEGATE = /\bdelegate\s+[\w<>[\],.?\s]+?\s([A-Za-z_]\w*)\s*[<(]/g;
const IDENTIFIER = /\b[A-Za-z_]\w*\b/g;
const NOT_A_TYPE = new Set(["where", "new"]);

interface CsharpFile {
    file: string;
    text: string;
    namespace: string;
    visible: ReadonlySet<string>;
}

function enclosing(namespace: string): string[] {
    const parts = namespace.split(".");
    return parts.map((_, index) => parts.slice(0, index + 1).join("."));
}

export function csharpGraph(files: readonly string[], read: Read): Graph {
    const parsed = files.map((file) => {
        const text = codeOf(read(file), 0, false).code;
        const namespace = NAMESPACE.exec(text)?.[1] ?? "";
        const usings = [...text.matchAll(USING)].map(([, name = ""]) => name);
        return { file, text, namespace, usings };
    });
    const globalUsings = parsed.flatMap(({ text }) => [...text.matchAll(GLOBAL_USING)].map(([, name = ""]) => name));
    const declared = new Map<string, CsharpFile[]>();
    const sources: CsharpFile[] = parsed.map(({ file, text, namespace, usings }) => {
        const source = { file, text, namespace, visible: new Set(["", ...enclosing(namespace), ...usings, ...globalUsings]) };
        for (const [, name = ""] of [...text.matchAll(DECLARATION), ...text.matchAll(DELEGATE)]) {
            if (NOT_A_TYPE.has(name)) continue;
            const declaring = declared.get(name) ?? [];
            if (!declaring.includes(source)) declaring.push(source);
            declared.set(name, declaring);
        }
        return source;
    });
    return new Map(
        sources.map((source) => {
            const names = new Set(source.text.match(IDENTIFIER));
            const dependencies = [...names].flatMap((name) => {
                const declaring = (declared.get(name) ?? []).filter((other) => other !== source);
                return declaring
                    .filter((other) => source.visible.has(other.namespace) || source.text.includes(`${other.namespace}.${name}`))
                    .map((other) => other.file);
            });
            return [source.file, unique(dependencies)];
        }),
    );
}

function unique(values: readonly string[]): string[] {
    return [...new Set(values)].sort();
}

function components(files: readonly string[], dependencies: readonly (readonly number[])[]): number[][] {
    const index = new Array<number>(files.length).fill(-1);
    const low = new Array<number>(files.length).fill(0);
    const onStack = new Array<boolean>(files.length).fill(false);
    const stack: number[] = [];
    const found: number[][] = [];
    let counter = 0;
    for (let start = 0; start < files.length; start++) {
        if (index[start] !== -1) continue;
        const work: { node: number; next: number }[] = [{ node: start, next: 0 }];
        index[start] = low[start] = counter++;
        stack.push(start);
        onStack[start] = true;
        while (work.length > 0) {
            const frame = work[work.length - 1];
            if (frame === undefined) break;
            const edges = dependencies[frame.node] ?? [];
            const to = edges[frame.next];
            if (to !== undefined) {
                frame.next++;
                if (index[to] === -1) {
                    index[to] = low[to] = counter++;
                    stack.push(to);
                    onStack[to] = true;
                    work.push({ node: to, next: 0 });
                } else if (onStack[to] === true) {
                    low[frame.node] = Math.min(low[frame.node] ?? 0, index[to] ?? 0);
                }
                continue;
            }
            work.pop();
            const parent = work[work.length - 1];
            if (parent !== undefined) low[parent.node] = Math.min(low[parent.node] ?? 0, low[frame.node] ?? 0);
            if (low[frame.node] !== index[frame.node]) continue;
            const component: number[] = [];
            let member: number | undefined;
            do {
                member = stack.pop();
                if (member === undefined) break;
                onStack[member] = false;
                component.push(member);
            } while (member !== frame.node);
            found.push(component);
        }
    }
    return found;
}

function bitCount(word: number): number {
    let bits = word - ((word >>> 1) & 0x55555555);
    bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
    return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function reachOf(count: number, dependencies: readonly (readonly number[])[], found: readonly (readonly number[])[]): number {
    if (count === 0) return 0;
    const words = Math.ceil(count / 32);
    const componentOf = new Array<number>(count).fill(0);
    found.forEach((members, component) => {
        for (const member of members) componentOf[member] = component;
    });
    const reached: Uint32Array[] = [];
    let pairs = 0;
    found.forEach((members, component) => {
        const bits = new Uint32Array(words);
        for (const member of members) {
            bits[member >>> 5] = (bits[member >>> 5] ?? 0) | (1 << (member & 31));
            for (const to of dependencies[member] ?? []) {
                const other = reached[componentOf[to] ?? 0];
                if (other === undefined || componentOf[to] === component) continue;
                for (let word = 0; word < words; word++) bits[word] = (bits[word] ?? 0) | (other[word] ?? 0);
            }
        }
        reached.push(bits);
        let size = 0;
        for (const word of bits) size += bitCount(word);
        pairs += members.length * size;
    });
    return Math.round((pairs / (count * count)) * 10000) / 10000;
}

export function tangledWith(graph: Graph): Map<string, string[]> {
    return new Map(structureOf(graph, Number.POSITIVE_INFINITY).worst.map((file) => [file.file, file.tangledWith]));
}

export function structureOf(graph: Graph, listed = WORST_FILES): Omit<PartStructure, "profile"> {
    const files = [...graph.keys()].sort();
    const position = new Map(files.map((file, index) => [file, index]));
    const dependencies = files.map((file) => (graph.get(file) ?? []).flatMap((to) => position.get(to) ?? []));
    const found = components(files, dependencies);
    const componentOf = new Map<string, number>();
    found.forEach((members, component) => {
        for (const member of members) componentOf.set(files[member] ?? "", component);
    });
    const tangles = found
        .filter((members) => members.length > 1)
        .map((members) => members.map((member) => files[member] ?? "").sort())
        .sort((a, b) => b.length - a.length || (a[0] ?? "").localeCompare(b[0] ?? ""));
    const tangle = tangles[0] ?? [];
    const inTangle = new Set(tangle);
    const described = files.map((file) => ({
        file,
        dependencies: graph.get(file)?.length ?? 0,
        tangledWith:
            (found[componentOf.get(file) ?? 0]?.length ?? 0) > 1
                ? (graph.get(file) ?? []).filter((to) => componentOf.get(to) === componentOf.get(file))
                : [],
    }));
    const worst = [
        ...described
            .filter(({ file }) => inTangle.has(file))
            .sort((a, b) => b.tangledWith.length - a.tangledWith.length || a.file.localeCompare(b.file)),
        ...described
            .filter(({ file, dependencies: count }) => !inTangle.has(file) && count > 0)
            .sort((a, b) => b.dependencies - a.dependencies || a.file.localeCompare(b.file)),
    ].slice(0, listed);
    return { files: files.length, reach: reachOf(files.length, dependencies, found), tangle, worst };
}
