import { describe, expect, it } from "vitest";

import { collected, wiredHooks, history, run } from "./dashboardTesting.ts";
const demo = (number: number): string => ["AC", "demo", String(number)].join("-");

import type { DashboardInput } from "./dashboard.ts";
import { renderDashboard } from "./dashboardPage.ts";

function page(overrides: Partial<DashboardInput> = {}): string {
    return renderDashboard(collected(overrides));
}

function text(html: string): string {
    return html
        .replace(/<style[\s\S]*?<\/style>/g, "")
        .replace(/<svg[\s\S]*?<\/svg>/g, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
        .replace(/\s+/g, " ");
}

function partOf(html: string, slug: string): string {
    return html.slice(html.indexOf(`id="part-${slug}"`)).split('<details class="part"')[0] ?? "";
}

const PARTS = ["wall", "runs", "broken", "branches", "have", "criteria", "suwagent", "cleaning", "timing"];

const plugin = {
    version: "abc123",
    skills: [
        { name: "garden", summary: "One weekly gardening run.", onlyWhenAsked: true },
        { name: "visual-spec", summary: "Write a visual specification.", onlyWhenAsked: false },
    ],
    hookDescription: "Ask before a merge into the main branch",
    hooks: [{ event: "PreToolUse", matcher: "Bash", script: "guard-merge.py" }],
    agents: [{ name: "reviewer", description: "Reads the diff of a finished change.", tools: "Read, Grep" }],
};

describe("the dashboard page", () => {
    it("AC-dashboard-1: is one page with all nine parts that asks for nothing outside itself", () => {
        const html = page();

        for (const slug of PARTS) expect(html).toContain(`id="part-${slug}"`);
        expect(html.startsWith("<!doctype html>")).toBe(true);
        expect(html).not.toMatch(/<link|<script|<img|<iframe|@import|url\(|\bsrc=|https?:\/\//);
    });

    it("AC-dashboard-2: has no control that runs anything", () => {
        const html = page({ plugin, garden: { at: "2026-11-30T10:00:00.000Z", branch: "master", found: { docs: 1 } } });

        expect(html).not.toMatch(/<script|<form|<button|<input|<select|<textarea|\son[a-z]+=/i);
        expect([...html.matchAll(/href="([^"]*)"/g)].every((match) => (match[1] ?? "").startsWith("#"))).toBe(true);
    });

    it("AC-dashboard-3: shows each stopper with its runs, last date and branches", () => {
        const broken = text(partOf(page(), "broken"));

        expect(broken).toContain("repository-layout guard on feature/x 1 run last 1 Dec");
        expect(broken).toContain("unit-tests step on feature/y 1 run last 2 Dec");
        expect(broken.indexOf("unit-tests")).toBeLessThan(broken.indexOf("repository-layout"));
    });

    it("AC-dashboard-4: shows each branch with its runs, red runs, last red date and cause", () => {
        const branches = text(partOf(page(), "branches"));

        expect(branches).toContain("feature/y last red: unit-tests 1 run 1 red last red 2 Dec");
        expect(branches).toContain("feature/x last red: repository-layout 1 run 1 red last red 1 Dec");
    });

    it("AC-dashboard-5: prints the numbers of suwgate stats in the runs part", () => {
        const runs = text(partOf(page(), "runs"));

        expect(runs).toContain("quick 3 runs 2 red (67%)");
        expect(runs).toContain("Slowest quick run 25 s");
        expect(runs).toContain("unit-tests 12 s");
    });

    it("AC-dashboard-6: shows steps, guards with their set and state, exceptions and hooks", () => {
        const have = text(partOf(page(), "have"));

        expect(have).toContain("repository-layout stack set not taken");
        expect(have).toContain("skipped-guard not needed here core skipped");
        expect(have).toContain("core-guard docs/a.md");
        expect(have).toContain("the doc names files of another repository");
        expect(have).toContain("guard-edit .claude/settings.json not wired");
        expect(have).toContain("Guards with no finding in 30 days");
    });

    it("AC-dashboard-7: shows every wall check as holds, broken with its fix, or not checked with the reason", () => {
        const wall = text(
            partOf(
                page({
                    wall: [
                        { name: "check one", state: "holds", detail: "" },
                        { name: "check two", state: "broken", detail: "open https://github.com/o/r/settings/rules and enable it" },
                        { name: "check three", state: "unchecked", detail: "gh is not logged in" },
                    ],
                }),
                "wall",
            ),
        );

        expect(wall).toContain("check one holds");
        expect(wall).toContain("check two open https://github.com/o/r/settings/rules and enable it broken");
        expect(wall).toContain("check three gh is not logged in not checked");
    });

    it("AC-dashboard-8: shows the installed version, skills with how they start, hooks and agents, or one sentence", () => {
        const suwagent = text(partOf(page({ plugin }), "suwagent"));

        expect(suwagent).toContain("version abc123 · 2 skills · 1 hook · 1 agent");
        expect(suwagent).toContain("garden One weekly gardening run. only when you ask");
        expect(suwagent).toContain("visual-spec Write a visual specification. the agent may start it");
        expect(suwagent).toContain("guard-merge.py PreToolUse Bash");
        expect(suwagent).toContain("Ask before a merge into the main branch");
        expect(suwagent).toContain("reviewer Reads the diff of a finished change. Read, Grep");
        expect(text(partOf(page(), "suwagent"))).toContain("The suwagent plugin is not installed here.");
    });

    it("AC-dashboard-27: shows each shipping step nested under its agent with times, total, median and share, the waiting for a person apart and a background step as not measured", () => {
        const minute = 60_000;
        const timing = {
            work: [
                { path: ["suwgate:shipper"], times: 2, totalMs: 40 * minute, medianMs: 20 * minute },
                { path: ["suwgate:shipper", "ci: wait"], times: 2, totalMs: 10 * minute, medianMs: 5 * minute },
                { path: ["suwgate:shipper", "own work"], times: 2, totalMs: 30 * minute, medianMs: 15 * minute },
            ],
            workMs: 40 * minute,
            waiting: { permission: { times: 1, totalMs: 9 * minute }, turn: { times: 3, totalMs: 125 * minute } },
            background: { "ci: wait": 1 },
        };
        const html = partOf(page({ timing }), "timing");
        const shown = text(html);

        expect(shown).toContain("40m 00s of work · the most: suwgate:shipper, 100%");
        expect(shown).toContain("suwgate:shipper 2 times 40m 00s median 20m 00s 100%");
        expect(shown).toContain("ci: wait 2 times 10m 00s median 5m 00s 25%");
        expect(html).toMatch(/padding-inline-start:1\.25em">ci: wait/);
        expect(shown).toContain("Waiting for a person Permission prompts 1 time 9m 00s Between turns 3 times 2h 05m");
        expect(shown).toContain("Started in the background, time not measured ci: wait 1 time");
        expect(text(partOf(page(), "timing"))).toContain("Nothing recorded yet");
    });

    it("AC-dashboard-9: shows the date and the items per kind of the last cleaning, and no next date", () => {
        const cleaning = text(
            partOf(page({ garden: { at: "2026-11-30T10:00:00.000Z", branch: "master", found: { docs: 3, guards: 2 } } }), "cleaning"),
        );

        expect(cleaning).toContain("last run 30 Nov · 5 items found");
        expect(cleaning).toContain("docs 3");
        expect(cleaning).toContain("guards 2");
        expect(cleaning).not.toMatch(/next/i);
        expect(text(partOf(page(), "cleaning"))).toContain("The cleaning has not run here yet.");
    });

    it("AC-dashboard-10: says there are no runs in parts 2 to 4 and names the commands that record one", () => {
        const html = page({ runs: [] });

        for (const slug of ["runs", "broken", "branches"]) {
            expect(text(partOf(html, slug))).toContain(
                "No runs recorded in the last 30 days. Commands that record a run: suwgate check, suwgate ship, suwgate step, the Stop hook and the pre-commit hook.",
            );
        }
        expect(text(partOf(html, "have"))).toContain("Guards");
    });

    it("AC-dashboard-11: names the repository, the period, the generation time and the machine; --days changes the period", () => {
        expect(text(page())).toContain("suwgate · owner/repo last 30 days · this machine · 2 Dec 2026 10:40 UTC");
        expect(text(page({ days: 7 }))).toContain("last 7 days · this machine");
        expect(partOf(page({ days: 1 }), "runs")).toContain("1 run");
    });

    it("AC-dashboard-24: counts the runs of CI with the local ones and says how many of each row came from CI", () => {
        const runs = [
            ...history,
            run({
                at: "2026-12-02T08:00:00.000Z",
                mode: "full",
                ci: true,
                verdict: "red",
                branch: "feature/y",
                guards: { "repository-layout": 1 },
            }),
        ];
        const html = page({ runs, ci: { state: "synced", syncedTo: "2026-12-02T08:05:00Z", reason: "" } });

        expect(text(html)).toContain("last 30 days · this machine and CI up to 2 Dec 2026 08:05 UTC · 2 Dec 2026 10:40 UTC");
        expect(text(partOf(html, "broken"))).toContain("2 runs (1 in CI) last 2 Dec");
        expect(text(partOf(html, "branches"))).toContain("2 runs (1 in CI) 2 red");
        expect(text(partOf(html, "runs"))).toContain("full");
    });

    it("AC-dashboard-25: says in the first line that CI was not read and why, and still shows the runs of this machine", () => {
        const html = page({ ci: { state: "unavailable", syncedTo: null, reason: "gh: To get started, run gh auth login" } });

        expect(text(html)).toContain("this machine · CI not read: gh: To get started, run gh auth login");
        expect(text(partOf(html, "broken"))).toContain("repository-layout");
        expect(text(page({ ci: { state: "off", syncedTo: null, reason: "" } }))).toContain("last 30 days · this machine · 2 Dec");
    });

    it("AC-dashboard-12: opens with one sentence and a panel of links to the parts, or with one sentence alone", () => {
        const html = page();

        expect(text(html)).toContain("8 things need you");
        expect(html).toContain('href="#part-wall"');
        expect(html).toContain('href="#part-broken"');
        expect(html).toContain('href="#part-have"');
        const quiet = page({ ...wiredHooks, wall: [], runs: [] });
        expect(text(quiet)).toContain("Nothing needs you");
        expect(quiet).not.toContain('href="#part-');
    });

    it("AC-dashboard-13: closes every part and cuts every list at five rows with show more", () => {
        const many = Array.from({ length: 7 }, (_, index) => ({ name: `check ${index}`, state: "holds" as const, detail: "" }));
        const html = page({ wall: many });

        expect(html.match(/<details class="part"/g)).toHaveLength(9);
        expect(html).not.toMatch(/<details[^>]*\sopen/);
        const wall = partOf(html, "wall");
        expect(wall.match(/<li class="row">/g)).toHaveLength(7);
        expect(wall.split('<details class="more"')[0]?.match(/<li class="row">/g)).toHaveLength(5);
        expect(wall).toContain("show 2 more checks");
    });

    it("AC-dashboard-20: explains every part in a sentence shown on hover while closed and at its top once opened", () => {
        const html = page();

        expect(html.match(/<span class="tip" role="tooltip">[^<]{20,}<\/span>/g)).toHaveLength(9);
        expect(html.match(/<p class="about">[^<]{20,}<\/p>/g)).toHaveLength(9);
        expect(partOf(html, "wall")).toContain("Can the gate be bypassed?");
        expect(html).toContain("details.part:not([open])>summary:hover .tip");
    });

    it("AC-dashboard-14: puts the red share, the quick median and the overruns beside the previous period with a trend", () => {
        const runs = partOf(page(), "runs");

        expect(text(runs)).toContain("Red share 67% was 0%");
        expect(text(runs)).toContain("Quick gate, median 7 s was 4 s");
        expect(text(runs)).toContain("Over the budget 1 was 0");
        expect(runs.match(/<svg class="spark"/g)).toHaveLength(3);
        expect(runs).toContain("<polyline");
    });

    it("AC-dashboard-15: uses colour only on state marks and follows the system theme", () => {
        const html = page();
        const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
        const rules = css.split("}").map((rule) => rule.trim());
        const colourful = rules.filter((rule) => /var\(--(holds|broken|unchecked)\)/.test(rule));

        expect(colourful.length).toBeGreaterThan(0);
        expect(colourful.every((rule) => rule.startsWith(".mark"))).toBe(true);
        expect(css.replace(/:root[^{]*\{[^}]*\}/g, "")).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsl/i);
        expect(css).toContain("prefers-color-scheme:dark");
        expect(html).toContain('<meta name="color-scheme" content="light dark">');
    });

    it("AC-dashboard-16: marks a criterion no test names and says so when there is no spec", () => {
        const withSpec = page({
            files: ["docs/visual/spec/demo.html", "a.test.ts"],
            read: (file) =>
                file === "a.test.ts"
                    ? `"${demo(1)}: x"`
                    : `<section data-role="acceptance"><code>${demo(1)}</code><code>${demo(2)}</code></section>`,
            criterionIds: (spec) => [...spec.matchAll(new RegExp(`${demo(0).slice(0, -1)}\\d`, "g"))].map((match) => match[0]),
        });

        expect(text(partOf(withSpec, "criteria"))).toContain(`${demo(1)} a.test.ts (unit) 1 test`);
        expect(text(partOf(withSpec, "criteria"))).toContain(`${demo(2)} no test`);
        expect(partOf(withSpec, "criteria")).toContain('class="mark broken"');
        expect(text(partOf(page(), "criteria"))).toContain("No specification in the specs folder.");
    });

    it("AC-dashboard-18: gives every show-more list a stable key and carries a script only in live mode", () => {
        const many = Array.from({ length: 7 }, (_, index) => ({ name: `check ${index}`, state: "holds" as const, detail: "" }));
        const live = renderDashboard(collected({ wall: many, live: true }));

        expect(live).toContain('<details class="more" data-key="wall-0">');
        expect(live).toContain('<span class="live">live</span>');
        expect(live.match(/<script>/g)).toHaveLength(1);
        expect(page({ wall: many })).not.toMatch(/<script|class="live"/);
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
