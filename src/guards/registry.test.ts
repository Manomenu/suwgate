import { describe, expect, it } from "vitest";

import { PROFILES } from "../gate/contract.ts";
import { guards } from "./index.ts";
import { isPath } from "./repository/docsPaths.ts";

describe("the registry of guards", () => {
    it("gives every guard a unique kebab-case id that cannot be mistaken for a .NET guard's", () => {
        const ids = guards.map((guard) => guard.id);

        expect(ids.filter((id) => !/^[a-z][a-z0-9-]*$/.test(id))).toEqual([]);
        expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
    });

    it("gives no guard an id that docs-paths would read as a path", () => {
        expect(guards.map((guard) => guard.id).filter(isPath)).toEqual([]);
    });

    it("names only real profiles and describes every guard", () => {
        expect(
            guards
                .filter(
                    (guard) =>
                        guard.description.trim() === "" ||
                        (guard.profiles !== "every" && !guard.profiles.every((profile) => PROFILES.includes(profile))),
                )
                .map((guard) => guard.id),
        ).toEqual([]);
    });

    it("puts a guard in no set or in the stack set, the one set there is", () => {
        expect(guards.filter((guard) => guard.set !== undefined && guard.set !== "stack").map((guard) => guard.id)).toEqual([]);
    });

    it("keeps the guards that keep the gate honest in no set", () => {
        const mechanism = [
            "agents-shared",
            "agents-file",
            "hooks",
            "gate-changes",
            "required-files",
            "config-contents",
            "docs-paths",
            "criteria-kinds",
            "migrations-unchanged",
            "test-timing",
        ];

        expect(guards.filter((guard) => mechanism.includes(guard.id) && guard.set !== undefined).map((guard) => guard.id)).toEqual([]);
    });
});
