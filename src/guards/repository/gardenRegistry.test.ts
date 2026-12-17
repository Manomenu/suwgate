import { describe, expect, it } from "vitest";

import type { GuardContext } from "../../gate/contract.ts";
import { gardenRegistry, readGardenRegistry } from "./gardenRegistry.ts";

const WORKAROUND = `workarounds:
  - symbol: retryLocked
    file: src/a.ts
    reason: the file is locked on Windows while the antivirus reads it
    since: 2026-12-05
    checked: 2026-12-09
`;

function check(files: Record<string, string>) {
    const context: GuardContext = {
        root: "/",
        files: Object.keys(files),
        profiles: ["library"],
        directories: {},
        exceptions: [],
        settings: undefined,
        read: (file) => files[file] ?? "",
    };
    return gardenRegistry.check(context);
}

describe("garden-registry", () => {
    it("passes a repository without the file, and a workaround whose symbol is still in its file", async () => {
        expect(await check({ "src/a.ts": "" })).toEqual([]);
        expect(await check({ "suwgate-garden.yml": WORKAROUND, "src/a.ts": "export function retryLocked() {}\n" })).toEqual([]);
    });

    it("asks to remove the entry of a workaround whose symbol left its file, or whose file is gone", async () => {
        const expected = [
            { target: "suwgate-garden.yml", line: 2, message: "the workaround retryLocked is no longer in src/a.ts: remove the entry" },
        ];

        expect(await check({ "suwgate-garden.yml": WORKAROUND, "src/a.ts": "export function retryLockedFile() {}\n" })).toEqual(expected);
        expect(await check({ "suwgate-garden.yml": WORKAROUND })).toEqual(expected);
    });

    it("names the line and the fix of an entry that breaks the schema", async () => {
        const broken = `numbers:
  - number: 5 MB
    file: src/gate/history.ts
    since: 12.05.2026
    proposal: keep
`;

        expect(await check({ "suwgate-garden.yml": broken })).toEqual([
            {
                target: "suwgate-garden.yml",
                line: 2,
                message: 'numbers[0] has no "context": every entry gives every field of its kind (schema/suwgate-garden.schema.json)',
            },
            { target: "suwgate-garden.yml", line: 4, message: "numbers[0].since is not a day: write it as YYYY-MM-DD" },
            { target: "suwgate-garden.yml", line: 5, message: 'numbers[0].proposal must be one of ["ask","remove","back"]' },
        ]);
        expect(readGardenRegistry(broken)).toBeNull();
    });

    it("reads an empty file as a registry with nothing in it", () => {
        expect(readGardenRegistry("")).toEqual({ workarounds: [], numbers: [], promises: [] });
        expect(readGardenRegistry(WORKAROUND)?.workarounds.map((entry) => entry.symbol)).toEqual(["retryLocked"]);
    });
});
