import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

interface CustomManager {
    managerFilePatterns: string[];
    matchStrings: string[];
    depNameTemplate: string;
    datasourceTemplate: string;
}

const PRESET = path.resolve(import.meta.dirname, "..", "renovate", "default.json");
const preset = JSON.parse(readFileSync(PRESET, "utf8")) as { customManagers: CustomManager[] };

function slashRegex(pattern: string): RegExp {
    return new RegExp(/^\/(.*)\/$/.exec(pattern)?.[1] ?? "(?!)");
}

describe("the Renovate preset", () => {
    it("bumps corepack pinned by hand in the web image of an application", () => {
        const line = "RUN npm install -g corepack@0.36.0 && corepack enable && pnpm install --frozen-lockfile";
        const manager = preset.customManagers.find((each) => each.depNameTemplate === "corepack");

        expect(manager?.datasourceTemplate).toBe("npm");
        expect(manager?.managerFilePatterns.some((pattern) => slashRegex(pattern).test("Myapp.Web/Dockerfile"))).toBe(true);
        expect(manager?.matchStrings.map((pattern) => new RegExp(pattern).exec(line)?.groups?.["currentValue"])).toContain("0.36.0");
    });
});
