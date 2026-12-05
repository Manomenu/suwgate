import { describe, expect, it } from "vitest";

import { mediaRecipes } from "./mediaRecipes.ts";
import { findingsOf } from "./testRepository.ts";

describe("media-recipes", () => {
    it("runs for a web app only", () => {
        expect(mediaRecipes.profiles).toEqual(["web"]);
    });

    it("passes a justfile with both recipes, with or without arguments", async () => {
        const justfile = "[positional-arguments]\nrecord *args:\n    @node record.ts\n\n@screenshot name:\n    node shot.ts\n";
        expect(await findingsOf(mediaRecipes, { justfile })).toEqual([]);
    });

    it.each([
        ["record", "screenshot *args:\n    @true\n"],
        ["screenshot", "record *args:\n    @true\n"],
    ])("finds the missing recipe %s and says how the tool is built and what it is for", async (name, justfile) => {
        const findings = await findingsOf(mediaRecipes, { justfile });

        expect(findings).toHaveLength(1);
        expect(findings[0]?.target).toBe("justfile");
        expect(findings[0]?.message).toContain(`the justfile has no recipe ${name}`);
        for (const part of [
            "built from blocks",
            "running locally",
            "It is not a test",
            "a PR proof, a recap",
            "--help",
            "proposal for the developer",
            "guards.skip",
        ]) {
            expect(findings[0]?.message).toContain(part);
        }
    });

    it("finds both when there is no justfile, and is not fooled by a variable or a longer name", async () => {
        expect(await findingsOf(mediaRecipes, {})).toHaveLength(2);
        expect(await findingsOf(mediaRecipes, { justfile: 'record := "x"\nrecorder:\n    @true\nscreenshots:\n    @true\n' })).toHaveLength(
            2,
        );
    });
});
