import { describe, expect, it } from "vitest";

import { csharpGraph, structureOf, typescriptGraph, type Graph } from "./structure.ts";

const graph = (edges: Record<string, string[]>): Graph => new Map(Object.entries(edges));
const reader =
    (texts: Record<string, string>) =>
    (file: string): string =>
        texts[file] ?? "";

describe("the structure of a part of the code", () => {
    it("measures the reach of a change as the mean share of files that depend on a file, the file itself included", () => {
        expect(structureOf(graph({ a: ["b"], b: ["c"], c: [] })).reach).toBe(0.6667);
        expect(structureOf(graph({ a: [], b: [], c: [], d: [] })).reach).toBe(0.25);
        expect(structureOf(graph({ a: ["b"], b: ["a"] })).reach).toBe(1);
    });

    it("names the files of the largest tangle, in which every file depends on every other through dependencies", () => {
        const measured = structureOf(graph({ a: ["b"], b: ["c"], c: ["a"], d: ["e"], e: ["d"], f: ["a"] }));

        expect(measured.tangle).toEqual(["a", "b", "c"]);
        expect(measured.files).toBe(6);
    });

    it("has no tangle when no two files depend on each other", () => {
        expect(structureOf(graph({ a: ["b"], b: [] })).tangle).toEqual([]);
    });

    it("lists at most ten worst files: the tangle's first, with what keeps each in it, then those with the most dependencies", () => {
        const leaves = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`leaf${String(index).padStart(2, "0")}`, []]));
        const fans = Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [`fan${String(index).padStart(2, "0")}`, Object.keys(leaves).slice(0, index + 1)]),
        );
        const measured = structureOf(graph({ ...leaves, ...fans, x: ["y", "leaf00"], y: ["x"] }));

        expect(measured.worst).toHaveLength(10);
        expect(measured.worst.slice(0, 3)).toEqual([
            { file: "x", dependencies: 2, tangledWith: ["y"] },
            { file: "y", dependencies: 1, tangledWith: ["x"] },
            { file: "fan11", dependencies: 12, tangledWith: [] },
        ]);
        expect(measured.worst.at(-1)?.file).toBe("fan04");
    });
});

describe("the dependencies of TypeScript files", () => {
    it("follows relative imports with or without an extension, a .js written for a .ts and an index, and ignores packages", () => {
        const files = ["src/a.ts", "src/b.ts", "src/c/index.tsx", "src/d.ts", "src/e.ts"];
        const texts = {
            "src/a.ts": 'import { b } from "./b.ts";\nimport x from "react";\nexport * from "./c";\nconst d = await import("./d.js");',
            "src/b.ts": "import './e';",
            "src/e.ts": 'const text = "nothing imported here";',
        };

        expect(Object.fromEntries(typescriptGraph(files, reader(texts)))).toEqual({
            "src/a.ts": ["src/b.ts", "src/c/index.tsx", "src/d.ts"],
            "src/b.ts": ["src/e.ts"],
            "src/c/index.tsx": [],
            "src/d.ts": [],
            "src/e.ts": [],
        });
    });

    it("follows the path mapping of the part's tsconfig", () => {
        const files = ["web/src/a.ts", "web/src/lib/b.ts"];
        const texts = { "web/src/a.ts": 'import { b } from "@/lib/b";' };

        const mapped = typescriptGraph(files, reader(texts), { base: "web", paths: { "@/*": ["./src/*"] } });

        expect(mapped.get("web/src/a.ts")).toEqual(["web/src/lib/b.ts"]);
    });
});

describe("the dependencies of C# files", () => {
    it("links a file to the files that declare the types it names, where its namespace and usings see them", () => {
        const files = ["Domain/Company.cs", "Domain/Ticker.cs", "Api/Endpoint.cs", "Other/Ticker.cs", "Jobs/Job.cs"];
        const texts = {
            "Domain/Company.cs": "namespace App.Domain;\npublic sealed record Company(Ticker Ticker);",
            "Domain/Ticker.cs": "namespace App.Domain;\npublic readonly record struct Ticker(string Value);",
            "Other/Ticker.cs": "namespace App.Other;\npublic sealed class Ticker { }",
            "Api/Endpoint.cs": "using App.Domain;\nnamespace App.Api;\npublic static class Endpoint { static Company? company; }",
            "Jobs/Job.cs": 'namespace App.Jobs;\npublic sealed class Job { App.Other.Ticker? ticker; string text = "Company"; }',
        };

        expect(Object.fromEntries(csharpGraph(files, reader(texts)))).toEqual({
            "Domain/Company.cs": ["Domain/Ticker.cs"],
            "Domain/Ticker.cs": [],
            "Other/Ticker.cs": [],
            "Api/Endpoint.cs": ["Domain/Company.cs"],
            "Jobs/Job.cs": ["Other/Ticker.cs"],
        });
    });

    it("sees the types of enclosing namespaces and of global usings, and not a name only a comment mentions", () => {
        const files = ["Root.cs", "Deep/Child.cs", "Deep/Timer.cs", "Usings.cs", "Shared/Clock.cs"];
        const texts = {
            "Root.cs": "namespace App;\npublic interface IRoot { }",
            "Usings.cs": "global using App.Shared;",
            "Shared/Clock.cs": "namespace App.Shared;\npublic enum Clock { Wall }",
            "Deep/Child.cs": "namespace App.Deep.Down\n{\n    // a Clock was here\n    sealed class Child : IRoot { }\n}",
            "Deep/Timer.cs": "namespace App.Deep;\nsealed class Timer { Clock clock; }",
        };

        const linked = csharpGraph(files, reader(texts));

        expect(linked.get("Deep/Child.cs")).toEqual(["Root.cs"]);
        expect(linked.get("Deep/Timer.cs")).toEqual(["Shared/Clock.cs"]);
    });

    it("sees a type named in the hole of an interpolated string, and not one named in its text", () => {
        const files = ["Prompt.cs", "Tools.cs", "Note.cs"];
        const texts = {
            "Prompt.cs": "namespace App;\npublic static class Prompt { }",
            "Note.cs": "namespace App;\npublic static class Note { }",
            "Tools.cs":
                'namespace App;\nsealed class Tools { string a = $"the Note facts {Prompt.Listed(x)} and {{Note}}"; string b = $@"Note {Prompt.Of()}"; }',
        };

        expect(csharpGraph(files, reader(texts)).get("Tools.cs")).toEqual(["Prompt.cs"]);
    });

    it("sees a type in a hole that holds a string of its own, and reads a raw string's holes by its count of $", () => {
        const files = ["Prompt.cs", "Note.cs", "Case.cs", "Registry.cs", "Raw.cs"];
        const texts = {
            "Prompt.cs": "namespace App;\npublic static class Prompt { }",
            "Note.cs": "namespace App;\npublic static class Note { }",
            "Case.cs": "namespace App;\npublic static class Case { }",
            "Registry.cs":
                'namespace App;\nsealed class Registry { string a = $"unknown: {string.Join(", ", wrong.Select(Case.Of))}. Note"; char b = \'{\'; }',
            "Raw.cs": 'namespace App;\nsealed class Raw { string a = $$"""x {Note} {{Prompt.Of()}} y"""; }',
        };

        const linked = csharpGraph(files, reader(texts));

        expect(linked.get("Registry.cs")).toEqual(["Case.cs"]);
        expect(linked.get("Raw.cs")).toEqual(["Prompt.cs"]);
    });
});
