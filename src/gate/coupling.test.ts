import { describe, expect, it } from "vitest";

import { chanceOfTogether, hiddenCoupling } from "./coupling.ts";

describe("the chance that two files change together", () => {
    it("is the hypergeometric tail: the share of ways to place one file's commits that share at least so many with the other's", () => {
        expect(chanceOfTogether(10, 3, 3, 3)).toBeCloseTo(1 / 120, 10);
        expect(chanceOfTogether(4, 2, 2, 1)).toBeCloseTo(5 / 6, 10);
        expect(chanceOfTogether(5, 5, 2, 2)).toBeCloseTo(1, 10);
    });
});

describe("hidden coupling", () => {
    const graph = new Map(["a.ts", "b.ts", "c.ts", "busy.ts"].map((file) => [file, []]));
    const times = (count: number, from: number, files: string[]) =>
        Array.from({ length: count }, (_, index) => ({ at: `2026-12-${String(from + index).padStart(2, "0")}`, files }));

    it("skips the commit that creates a file for that file only: its pairs and its own count of changes", () => {
        const commits = [
            ...times(1, 1, ["a.ts", "b.ts", "busy.ts"]),
            ...times(3, 2, ["a.ts", "b.ts", "c.ts"]),
            ...times(10, 5, ["busy.ts"]),
        ];

        expect(hiddenCoupling(commits, graph, "2026-12-31")).toEqual([{ files: ["a.ts", "b.ts"], commits: 3 }]);
    });

    it("leaves a commit that only creates files out of the commits the chance is taken over", () => {
        const born = Array.from({ length: 30 }, (_, index) => `new${index}.ts`);
        const wide = new Map(["a.ts", "b.ts", "busy.ts", ...born].map((file) => [file, []]));
        const pairOf = (between: string[][]) =>
            hiddenCoupling(
                [
                    { at: "2026-11-01", files: ["a.ts", "b.ts", "busy.ts"] },
                    ...between.map((files) => ({ at: "2026-11-02", files })),
                    ...times(3, 1, ["a.ts", "b.ts"]),
                ],
                wide,
                "2026-12-31",
            );

        expect(pairOf(born.map((file) => [file]))).toEqual([]);
        expect(pairOf(born.map(() => ["busy.ts"]))).toEqual([{ files: ["a.ts", "b.ts"], commits: 3 }]);
    });
});
