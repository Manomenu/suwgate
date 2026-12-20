import { describe, expect, it } from "vitest";

import type { DashboardInput } from "./dashboard.ts";
import { collected, gardened, gardenPull, many, run, shipped, withPulls } from "./dashboardTesting.ts";
import { INFO_TOGGLE, renderDashboard } from "./dashboardPage.ts";

const SECTIONS = ["cost", "work", "rounds", "asked", "parallel", "structure", "findings", "exceptions", "garden"];

function page(overrides: Partial<DashboardInput> = {}): string {
    return renderDashboard(collected(overrides));
}

function text(html: string): string {
    return html
        .replace(/<style[\s\S]*?<\/style>/g, "")
        .replace(/<span class="tip">[\s\S]*?<\/span><\/span>/g, "")
        .replace(/<svg[\s\S]*?<\/svg>/g, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
        .replace(/\s+/g, " ");
}

function section(html: string, id: string): string {
    return html.slice(html.indexOf(`<section id="${id}"`)).split("</section>")[0] ?? "";
}

const busy = (): Partial<DashboardInput> => ({
    ...withPulls([
        ...many(12, 0, { kind: "feature", lines: 50, workMinutes: 20, wobble: 2, kinds: [{ step: "gate: suwgate ship", minutes: 5 }] }),
        ...many(5, 40, { kind: "feature", lines: 50, workMinutes: 60, kinds: [{ step: "gate: suwgate ship", minutes: 5 }] }),
        shipped(30, gardenPull(30).branch, 930, { kind: "refactor", lines: 50, workMinutes: 20 }),
    ]),
    exceptions: {
        workarounds: [
            {
                what: "retry when fetching prices",
                place: "a.ts",
                reason: "the provider refuses",
                since: "2026-11-01",
                status: { status: "its code changed: garden checks" },
            },
        ],
        disabledGuards: [
            {
                what: "test.skip(x)",
                place: "b.test.ts:3",
                reason: "a test cannot wait for a morning",
                since: "2026-11-02",
                status: { status: "ask you" },
            },
        ],
        unbackedNumbers: [],
        unguardedPromises: [],
    },
});

describe("the dashboard page", () => {
    it("AC-dashboard-1: is one page with the panel and every question that asks for nothing outside itself", () => {
        const html = page();

        for (const id of ["attention", ...SECTIONS]) expect(html).toContain(`<section id="${id}"`);
        expect(html).not.toMatch(/<script[^>]* src=|<link|src="http|href="http|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|import\(/);
    });

    it("AC-dashboard-2: has no button, form or script but the one that opens and closes ⓘ: the only inputs choose which chart or which row's items are open", () => {
        const html = page(busy());

        expect(html.split(INFO_TOGGLE)).toHaveLength(2);
        expect(html.replace(INFO_TOGGLE, "")).not.toMatch(/<button|<form|<script/);
        expect([...html.matchAll(/<input [^>]*>/g)].every(([input]) => /type="(radio|checkbox)"/.test(input))).toBe(true);
    });

    it("AC-dashboard-11: has the repository's name as the whole header, with the period, the time and the sources under its ⓘ", () => {
        const html = page({ ci: { state: "synced", syncedTo: "2026-12-02T09:00:00.000Z", reason: "" } });
        const header = html.slice(html.indexOf("<header>"), html.indexOf("</header>"));

        expect(text(header).trim()).toBe("owner/repo ⓘ");
        expect(header).toContain("last 90 days");
        expect(header).toContain("generated 2 Dec 2026 10:40 UTC");
        expect(header).toContain("this machine");
        expect(header).toContain("CI up to 2 Dec 2026 09:00 UTC");
        expect(header).toContain("pull requests from GitHub");
    });

    it("AC-dashboard-25: says under the header's ⓘ that --no-ci left CI and the pull requests out, and puts nothing in the panel for it", () => {
        const html = page({ pulls: { state: "off", reason: "", pulls: [] } });

        expect(html.slice(0, html.indexOf("</header>"))).toContain("CI not asked (--no-ci)");
        expect(text(section(html, "attention"))).not.toContain("not read");
    });

    it("AC-dashboard-12: says in one sentence that nothing needs the owner, or shows the items with what to do, in Now and Keep in mind", () => {
        const calm = text(section(page(), "attention"));
        const busyPanel = text(
            section(page({ wall: [{ name: "force pushes blocked", state: "broken", detail: "enable it" }] }), "attention"),
        );

        expect(calm.trim()).toBe("Nothing needs you now ⓘ");
        expect(busyPanel).toContain("Now ⓘ wall force pushes blocked is not in place enable it");
        expect(busyPanel).not.toContain("Keep in mind");
    });

    it("AC-dashboard-9: puts time for garden under Keep in mind", () => {
        const before = many(5, 0, { kind: "feature", lines: 50, workMinutes: 20 });
        const dear = many(2, 10, { kind: "feature", lines: 50, workMinutes: 60 });

        expect(text(section(page(withPulls([...before, ...dear])), "attention"))).toContain(
            "Keep in mind ⓘ garden time for garden: pull requests cost 4 PRs more than at the first measurements, and a garden costs 1 PR run /suwgate:garden",
        );
    });

    it("AC-dashboard-10: says no data in every question without runs, and its ⓘ says what records it", () => {
        const html = page({ runs: [] });

        for (const id of ["cost", "work", "rounds", "asked", "parallel", "structure"]) {
            expect(text(section(html, id))).toContain("No data:");
            expect(section(html, id)).toContain("recorded by");
        }
    });

    it("AC-dashboard-45: is one column with nothing collapsed, and the only sentence is the one of a question without data", () => {
        const html = page(busy());

        expect(html).not.toMatch(/<details|<summary/);
        expect(section(html, "cost")).not.toContain('<p class="empty">');
        expect(html).not.toContain('class="conclusion"');
    });

    it("AC-dashboard-50: gives every section one ⓘ at its title, none on a row, with the question first and the legend last", () => {
        const html = page(busy());

        for (const id of SECTIONS) {
            const own = section(html, id);
            const tips = own.match(/class="info"/g) ?? [];
            expect(tips).toHaveLength(1);
            expect(own.slice(0, own.indexOf("</h2>"))).toContain('class="info"');
            const tip = own.slice(own.indexOf('class="tip"'));
            expect(tip.indexOf("👁")).toBeLessThan(tip.indexOf(">counts<"));
            if (id !== "parallel" && id !== "garden") expect(tip.indexOf(">counts<")).toBeLessThan(tip.indexOf("trend: does it grow"));
        }
    });

    it("AC-dashboard-52: gives every table a header row and the same cells in every row, the change in its own column", () => {
        const html = page(busy());

        for (const id of SECTIONS) {
            const table = /<table class="rows">([\s\S]*?)<\/table>/.exec(section(html, id))?.[1];
            if (table === undefined) continue;
            const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, cells]) =>
                [...(cells ?? "").matchAll(/<t[hd]([^>]*)>/g)].reduce(
                    (sum, [, attributes]) => sum + Number(/colspan="(\d+)"/.exec(attributes ?? "")?.[1] ?? 1),
                    0,
                ),
            );
            expect(table.startsWith('<tr class="head">')).toBe(true);
            if (id !== "exceptions") expect(new Set(rows).size).toBe(1);
        }
        expect(section(html, "cost")).toMatch(/<td class="num">1<\/td><td class="d"><\/td><td class="sp">/);
    });

    it("AC-dashboard-15: uses colour only through the state variables on marks, changes and chart dots, and follows the system theme", () => {
        const html = page(busy());
        const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
        const rules = css.split("}").map((rule) => rule.replace(/^@media[^{]*\{/, "").trim());
        const colourful = rules.filter((rule) => /var\(--(worse|better)\)/.test(rule) && !rule.startsWith(":root"));

        expect(colourful.length).toBeGreaterThan(0);
        expect(colourful.every((rule) => /^(\.mark|\.better|svg \.dot|svg \.broke|svg (text)?\.threshold)/.test(rule))).toBe(true);
        expect(css.replace(/:root[^{]*\{[^}]*\}/g, "").replace(/rgba\(0,0,0,\.12\)/, "")).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsl/i);
        expect(css).toContain("prefers-color-scheme:dark");
        expect(html).toContain('<meta name="color-scheme" content="light dark">');
    });

    it("AC-dashboard-38: opens the big chart of one number by its small line, with a title and ✕, all closed at the start, one at a time per question", () => {
        const html = page(busy());
        const cost = section(html, "cost");

        expect(cost).toMatch(/<label class="opens pick" title="show its chart" for="cost-d0"[^>]*><svg class="spark"/);
        expect(cost).toContain('<input class="pickin" type="radio" name="cost-d" id="cost-none" checked>');
        expect(cost.match(/ checked>/g)).toHaveLength(1);
        expect(cost).toMatch(
            /<div class="cr cr-cost-d0"><div class="crhead"><span>Agent work per pull request · feature · small<\/span><label class="crclose" for="cost-none" aria-label="close">✕<\/label><\/div><svg class="chart"/,
        );
        expect(html).toContain("#cost:has(#cost-d0:checked) .cr-cost-d0{display:block}");
    });

    it("AC-dashboard-68: draws one event line a day, whose text names everything of that day", () => {
        const data = collected(busy());
        const garden = data.gardens[0]?.at ?? "";
        const later = (hours: number) => new Date(Date.parse(garden) + hours * 3_600_000).toISOString();
        const html = renderDashboard({
            ...data,
            versions: [
                { at: later(-1), version: "0.36.0" },
                { at: later(1), version: "0.38.0" },
                { at: later(2), version: "0.40.6" },
                { at: later(72), version: "0.41.0" },
            ],
        });
        const chart = section(html, "cost").slice(section(html, "cost").indexOf('<svg class="chart"'));
        const lines = chart.slice(0, chart.indexOf("</svg>")).match(/<g class="event"[\s\S]*?<\/g>/g) ?? [];
        const named = (date: string) =>
            `${new Date(date).getUTCDate()} ${new Date(date).toLocaleString("en", { month: "short", timeZone: "UTC" })}`;

        const label = (line: string) => text(/<text[^>]*>[^<]*<\/text>/.exec(line)?.[0] ?? "").trim();

        expect(lines.map(label)).toEqual([`${named(garden)}: suwgate 0.36.0–0.40.6 · garden`, `${named(later(72))}: suwgate 0.41.0`]);
        expect(lines.every((line) => line.match(/<line class="marker"/g)?.length === 1)).toBe(true);
    });

    it("AC-dashboard-53: writes a ⚠ line under the title for each number that grows faster than its trend, and a dashed line with the count when too few", () => {
        const html = page(busy());
        const few = page(withPulls(many(6, 0, { kind: "feature", lines: 50, workMinutes: 20 })));

        expect(text(section(html, "cost"))).toContain("⚠ feature · small · agent work: grows faster than its trend");
        expect(section(html, "cost")).toContain('<circle class="broke"');
        expect(section(few, "cost")).toMatch(/<polyline class="few"[^>]*\/><text class="few"[^>]*>6 PRs<\/text>/);
        expect(section(few, "cost")).not.toContain('class="warn"');
    });

    it("AC-dashboard-37: shows no number of pull requests beside a row", () => {
        expect(text(section(page(busy()), "cost"))).not.toMatch(/\b17\b|PRs/);
    });

    it("AC-dashboard-56: shows each group of exceptions with its count and each item with its reason, since and status", () => {
        const own = text(section(page(busy()), "exceptions"));

        expect(own).toContain("workarounds in the code · 1");
        expect(own).toContain("retry when fetching prices the provider refuses 1 Nov its code changed: garden checks");
        expect(own).toContain("guards switched off · 1");
        expect(own).toContain("a test cannot wait for a morning 2 Nov ask you");
        expect(own).toContain("promises without a guard · 0");
        expect(own).not.toContain("b.test.ts");
    });

    it("AC-dashboard-56: says a group of garden's registry is not checked yet instead of 0, and a guard untouched since the garden is not changed since it", () => {
        const own = text(
            section(
                page({
                    exceptions: {
                        workarounds: null,
                        disabledGuards: [
                            {
                                what: "test.skip(x)",
                                place: "b.test.ts:3",
                                reason: "a test cannot wait for a morning",
                                since: "2026-11-02",
                                status: { status: "not changed since the garden", at: "2026-11-20" },
                            },
                        ],
                        unbackedNumbers: null,
                        unguardedPromises: null,
                    },
                }),
                "exceptions",
            ),
        );

        expect(own).toContain("workarounds in the code · not checked yet");
        expect(own).toContain("numbers without a reason · not checked yet");
        expect(own).toContain("promises without a guard · not checked yet");
        expect(own).toContain("a test cannot wait for a morning 2 Nov not changed since the garden of 20 Nov");
        expect(own).not.toContain("yes, at garden");
    });

    it("AC-dashboard-61: counts an unmeasured garden cost as 1 PR and says so, and says no reference for a pull request with fewer than five to compare with", () => {
        const own = section(
            page(
                withPulls(
                    [
                        ...many(3, 0, { kind: "feature", lines: 50, workMinutes: 20 }),
                        shipped(20, "feature/late", 20, { kind: "feature", lines: 50, workMinutes: 20 }),
                    ],
                    [gardenPull(10)],
                ),
            ),
            "garden",
        );

        expect(text(own)).toContain("sum toward garden – of 1 PR · the last garden's cost was not measured");
        expect(own).toContain(
            "a last garden with a PR that has no work record or no usual work to compare is not measured, and counts as 1 PR",
        );
        expect(text(own)).toContain("#20 feature laptop 20 min no reference –");
    });

    it("AC-history-branch-5: shows the count of the unseen pull requests in the panel and their numbers only in a list opened by a click", () => {
        const html = page(
            gardened(withPulls([shipped(40, "feature/worked", 41, { workMinutes: 30 }), shipped(41, "feature/cloud", 43)]), 30),
        );
        const own = section(html, "attention");

        expect(own).toMatch(
            /<input class="pickin" type="checkbox" id="now-unseen"><label class="opens open" for="now-unseen"><span class="mark">unseen<\/span>1 pull request merged [^<]+<\/label>/,
        );
        expect(own).toMatch(/<tr class="gq now-unseen sub last"><td class="name">#43<\/td><\/tr>/);
        expect(html).toContain("#attention:has(#now-unseen:checked) tr.now-unseen{display:table-row}");
    });

    it("AC-dashboard-44, AC-dashboard-59: lists the tests of each flaky item with the first line of their error only behind a click, each item opening its own list", () => {
        const ci = (id: string, failed: string[], errors: Record<string, string>) =>
            run({
                mode: "full",
                ci: true,
                commit: id,
                run: id,
                verdict: "red",
                steps: [{ id: "e2e", verdict: "fail", seconds: 9, failed, passedOnRerun: failed, errors }],
            });
        const html = page({
            runs: [
                ci("r1", ["opens the list", "saves a note"], { "opens the list": "Timed out 5000ms" }),
                ci("r2", ["opens the list", "saves a note"], {}),
                ci("r3", ["reads a date"], { "reads a date": "Expected 2 <b>" }),
            ],
        });
        const own = section(html, "attention");

        expect(own).toMatch(/<input class="pickin" type="checkbox" id="now-flaky"><label class="opens open" for="now-flaky">/);
        expect(own).toMatch(/<input class="pickin" type="checkbox" id="now-flaky-2"><label class="opens open" for="now-flaky-2">/);
        expect(own).toContain(
            '<tr class="gq now-flaky sub"><td class="name">opens the list (last failed 2026-12-01) — Timed out 5000ms</td></tr>',
        );
        expect(own).toContain(
            '<tr class="gq now-flaky-2 sub last"><td class="name">reads a date (last failed 2026-12-01) — Expected 2 &#60;b&#62;</td></tr>',
        );
        expect(html).toContain("#attention:has(#now-flaky-2:checked) tr.now-flaky-2{display:table-row}");
        expect(html).toContain("tr.gq{display:none}");
    });

    it("AC-dashboard-61: shows the sum of question 9 against its threshold, with a small line that opens the sum after each pull request with the threshold and a table", () => {
        const html = page(busy());
        const own = section(html, "garden");

        expect(text(own)).toMatch(/sum toward garden \d+(\.\d)? of \d+(\.\d)? PRs?/);
        expect(own).toMatch(
            /<label class="opens pick" title="show its chart" for="garden-d0"[^>]*><svg class="spark"[^>]*><line class="threshold"/,
        );
        expect(own).toMatch(
            /<div class="cr cr-garden-d0"><div class="crhead"><span>Sum toward garden · each pull request since the garden of [^<]+<\/span>/,
        );
        expect(own).toMatch(/<text class="label threshold"[^>]*>threshold [\d.]+ · the last garden&#39;s cost<\/text>/);
        expect(text(own)).toContain("PR kind · size where work usual adds");
        expect(text(own)).toContain("#40 feature · small laptop 60 min 60 min 0");
    });

    it("AC-dashboard-61, AC-gate-changes-3: lists in question 9 one row per kind of work with its count and source, its items behind a click, and no row for a kind without work", () => {
        const own = section(
            page({
                ...busy(),
                gateChanges: [
                    { pull: 139, mergedAt: "2026-12-01T00:00:00Z", files: ["suwgate.yml", "ci.yml"], reason: "the cloud has no browser" },
                ],
            }),
            "garden",
        );

        expect(text(own)).toContain("gate changes to check 1 gate files");
        expect(text(own)).toContain("#139 · suwgate.yml, ci.yml · “the cloud has no browser”");
        expect(text(own)).toContain("exceptions whose code changed 1 question 8");
        expect(text(own)).toContain("retry when fetching prices · a.ts");
        expect(own).toContain('<input class="pickin" type="checkbox" id="gq-gateChanges"><label class="opens open" for="gq-gateChanges">');
        expect(own).toMatch(/<tr class="gq gq-gateChanges sub last">/);
        expect(text(own)).not.toMatch(/files to untangle|review noise, growing|other findings, growing/);
    });

    it("lists the two parts with their sections and the number of ⚠ of each", () => {
        const html = page(busy());
        const nav = html.slice(html.indexOf('<nav class="grail">'), html.indexOf("</nav>"));

        expect(text(nav)).toContain("Speed ⓘ 1 Cost of a change ⚠ 1 2 Where the agent's time goes ⚠ 1");
        expect(text(nav)).toContain("Quality ⓘ 6 Structure of the code 7 Mistakes 8 Exceptions to the rules");
        expect(text(nav)).toMatch(/Exceptions to the rules (⚠ \d+ )?9 What waits for garden $/);
    });

    it("escapes every data value", () => {
        const html = page({
            name: '<img src=x onerror=alert(1)>"',
            wall: [{ name: "<b>x</b>", state: "broken", detail: "<script>alert(1)</script>" }],
        });

        expect(html).not.toContain("<script>alert");
        expect(html).not.toContain("<img src=x");
        expect(html).toContain("&#60;img src=x onerror=alert(1)&#62;&#34;");
    });
});
