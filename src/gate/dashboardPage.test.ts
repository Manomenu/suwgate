import { describe, expect, it } from "vitest";

import type { DashboardInput, GardenView } from "./dashboard.ts";
import { collected, many, START, withPulls } from "./dashboardTesting.ts";
import { renderDashboard } from "./dashboardPage.ts";

const SECTIONS = ["cost", "work", "rounds", "asked", "parallel", "structure", "findings", "exceptions"];
const DAY = 24 * 3_600_000;
const garden: GardenView = { at: new Date(START + 30 * DAY).toISOString(), branch: "chore/garden-1", found: {} };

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
        ...many(12, 0, { kind: "feature", lines: 50, workMinutes: 20, kinds: [{ step: "gate: suwgate ship", minutes: 5 }] }),
        ...many(5, 40, { kind: "feature", lines: 50, workMinutes: 60, kinds: [{ step: "gate: suwgate ship", minutes: 5 }] }),
    ]),
    gardens: [garden],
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
        expect(html).not.toMatch(/<script|<link|src="http|href="http/);
    });

    it("AC-dashboard-2: has no button, form or script: the only inputs choose which chart is open", () => {
        const html = page(busy());

        expect(html).not.toMatch(/<button|<form|<script/);
        expect([...html.matchAll(/<input [^>]*>/g)].every(([input]) => input.includes('type="radio"'))).toBe(true);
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
            if (id !== "parallel") expect(tip.indexOf(">counts<")).toBeLessThan(tip.indexOf("trend: does it grow"));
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
        expect(section(html, "cost")).toMatch(/<td class="num">20 min<\/td><td class="d"><\/td><td class="sp">/);
    });

    it("AC-dashboard-15: uses colour only through the state variables on marks, changes and chart dots, and follows the system theme", () => {
        const html = page(busy());
        const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
        const rules = css.split("}").map((rule) => rule.replace(/^@media[^{]*\{/, "").trim());
        const colourful = rules.filter((rule) => /var\(--(worse|better)\)/.test(rule) && !rule.startsWith(":root"));

        expect(colourful.length).toBeGreaterThan(0);
        expect(colourful.every((rule) => /^(\.mark|\.better|svg \.dot|svg \.broke)/.test(rule))).toBe(true);
        expect(css.replace(/:root[^{]*\{[^}]*\}/g, "").replace(/rgba\(0,0,0,\.12\)/, "")).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsl/i);
        expect(css).toContain("prefers-color-scheme:dark");
        expect(html).toContain('<meta name="color-scheme" content="light dark">');
    });

    it("AC-dashboard-38: opens the big chart of one number by its small line, with a title and ✕, all closed at the start, one at a time per question", () => {
        const html = page(busy());
        const cost = section(html, "cost");

        expect(cost).toMatch(/<label class="pick" for="cost-d0"[^>]*><svg class="spark"/);
        expect(cost).toContain('<input class="pickin" type="radio" name="cost-d" id="cost-none" checked>');
        expect(cost.match(/ checked>/g)).toHaveLength(1);
        expect(cost).toMatch(
            /<div class="cr cr-cost-d0"><div class="crhead"><span>Agent work per pull request · feature · small<\/span><label class="crclose" for="cost-none" aria-label="close">✕<\/label><\/div><svg class="chart"/,
        );
        expect(html).toContain("#cost:has(#cost-d0:checked) .cr-cost-d0{display:block}");
        expect(cost).toContain(">garden</text>");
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
        expect(text(section(page(busy()), "cost"))).not.toMatch(/17|PRs/);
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

    it("lists the two parts with their sections and the number of ⚠ of each", () => {
        const html = page(busy());
        const nav = html.slice(html.indexOf('<nav class="grail">'), html.indexOf("</nav>"));

        expect(text(nav)).toContain("Speed ⓘ 1 Cost of a change ⚠ 1 2 Where the agent's time goes ⚠ 1");
        expect(text(nav)).toContain("Quality ⓘ 6 Structure of the code 7 Mistakes 8 Exceptions to the rules");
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
