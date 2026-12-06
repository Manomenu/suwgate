import { describe, expect, it } from "vitest";

import { stoppers } from "./breakdown.ts";
import { history, NOW, run } from "./dashboardTesting.ts";

describe("the breakdown of the run history", () => {
    it("lists each guard and step that stopped the gate with its runs, last date and branches, newest first", () => {
        const found = stoppers(
            [
                ...history,
                run({ at: "2026-11-20T10:00:00.000Z", verdict: "red", branch: "feature/z", guards: { "repository-layout": 1 } }),
                run({ at: "2026-11-25T10:00:00.000Z", verdict: "red", branch: "feature/x", guards: { "repository-layout": 1 } }),
            ],
            30,
            NOW,
        );

        expect(found.map((stopper) => [stopper.kind, stopper.id])).toEqual([
            ["step", "unit-tests"],
            ["guard", "repository-layout"],
        ]);
        expect(found[1]).toEqual({
            kind: "guard",
            id: "repository-layout",
            runs: 3,
            last: "2026-12-01T10:00:00.000Z",
            branches: ["feature/x", "feature/z"],
        });
    });

    it("counts a red run once per stopper and leaves out green runs and runs before the period", () => {
        const found = stoppers(
            [run({ verdict: "green", guards: { late: 1 } }), run({ at: "2020-01-01T00:00:00.000Z", verdict: "red", guards: { old: 1 } })],
            30,
            NOW,
        );

        expect(found).toEqual([]);
    });
});
