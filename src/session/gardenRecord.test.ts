import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { lastGarden, parseFound, recordGarden } from "./gardenRecord.ts";

const folders: string[] = [];

function fileInTemp(): string {
    const folder = mkdtempSync(path.join(tmpdir(), "suwgate-garden-"));
    folders.push(folder);
    return path.join(folder, "suwgate-garden.jsonl");
}

afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the cleaning trace", () => {
    it("AC-dashboard-9: records one line per cleaning and reads the last one back", () => {
        const file = fileInTemp();

        recordGarden(file, { at: "2026-11-23T10:00:00.000Z", branch: "master", found: { docs: 1 } });
        recordGarden(file, { at: "2026-11-30T10:00:00.000Z", branch: "master", found: { docs: 3, "gate-config": 0 } });

        expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(2);
        expect(lastGarden(file)).toEqual({ at: "2026-11-30T10:00:00.000Z", branch: "master", found: { docs: 3, "gate-config": 0 } });
    });

    it("AC-dashboard-9: has no trace before the first cleaning, and skips lines that are not traces", () => {
        const file = fileInTemp();

        expect(lastGarden(file)).toBeNull();
        expect(lastGarden(null)).toBeNull();
        recordGarden(file, { at: "2026-11-30T10:00:00.000Z", branch: "master", found: { docs: 3 } });
        recordGarden(file, JSON.parse('{"at":"nope","branch":1,"found":[]}') as never);
        expect(lastGarden(file)?.found).toEqual({ docs: 3 });
    });

    it("AC-dashboard-9: takes kebab-case kinds with whole counts", () => {
        expect(parseFound(["docs=3", "gate-config=0"])).toEqual({ found: { docs: 3, "gate-config": 0 } });
    });

    it("AC-dashboard-9: refuses a kind that is not kebab-case, a count that is not a whole number, a repeat and no pairs", () => {
        for (const bad of [
            ["Docs=1"],
            ["docs=-1"],
            ["docs=1.5"],
            ["docs=x"],
            ["docs"],
            ["docs=1=2"],
            ["docs_x=1"],
            ["docs=1", "docs=2"],
            [],
        ]) {
            expect(parseFound(bad)).toHaveProperty("problem");
        }
    });
});
