import { describe, expect, it } from "vitest";

import { chanceOfTogether } from "./coupling.ts";

describe("the chance that two files change together", () => {
    it("is the hypergeometric tail: the share of ways to place one file's commits that share at least so many with the other's", () => {
        expect(chanceOfTogether(10, 3, 3, 3)).toBeCloseTo(1 / 120, 10);
        expect(chanceOfTogether(4, 2, 2, 1)).toBeCloseTo(5 / 6, 10);
        expect(chanceOfTogether(5, 5, 2, 2)).toBeCloseTo(1, 10);
    });
});
