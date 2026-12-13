import { describe, expect, it } from "vitest";

import type { DashboardInput } from "./dashboard.ts";
import { collected, many, noTiming, run, shipped, withPulls } from "./dashboardTesting.ts";
import { renderDashboard } from "./dashboardPage.ts";
import type { TimingSummary } from "./timing.ts";

const QUESTIONS = ["pull-time", "work", "rounds", "asked", "parallel", "flaky"];
const MINUTE = 60_000;

const timing: TimingSummary = {
    ...noTiming,
    workMs: 60 * MINUTE,
    permission: { times: 3, totalMs: 40 * MINUTE },
    kinds: [
        { kind: "own work", times: 0, totalMs: 30 * MINUTE, medianMs: null },
        { kind: "ci", times: 3, totalMs: 20 * MINUTE, medianMs: 6 * MINUTE },
        { kind: "gate", times: 2, totalMs: 10 * MINUTE, medianMs: 5 * MINUTE },
    ],
    asked: [
        { asked: "git push", times: 2, totalMs: 30 * MINUTE, longestMs: 20 * MINUTE },
        { asked: "Bash (command not recorded)", times: 1, totalMs: 10 * MINUTE, longestMs: 10 * MINUTE },
    ],
};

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

function section(html: string, id: string): string {
    return html.slice(html.indexOf(`<section id="${id}"`)).split("</section>")[0] ?? "";
}

const full = { ...withPulls([...many(5, 0, "0.1.0"), ...many(5, 6, "0.2.0")]), timing };

describe("the dashboard page", () => {
    it("AC-dashboard-1: is one page with the attention panel and the six questions that asks for nothing outside itself", () => {
        const html = page(full);

        expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
        for (const id of ["attention", ...QUESTIONS]) expect(html).toContain(`<section id="${id}"`);
        expect(html).not.toMatch(/<link|<script|<img|<iframe|@import|url\(|\bsrc=|https?:\/\//);
    });

    it("AC-dashboard-2: has no control that runs anything", () => {
        expect(page(full)).not.toMatch(/<script|<form|<button|<input|<select|<textarea|\son[a-z]+=/i);
    });

    it("AC-dashboard-11: names the repository, the period, the time and the sources in the header", () => {
        const header = text(
            page({ ci: { state: "synced", syncedTo: "2026-12-02T09:00:00.000Z", reason: "" } }).split("</header>")[0] ?? "",
        );

        expect(header).toContain("suwgate · owner/repo");
        expect(header).toContain("last 30 days");
        expect(header).toContain("this machine · CI up to 2 Dec 2026 09:00 UTC · pull requests from GitHub");
        expect(header).toContain("2 Dec 2026 10:40 UTC");
    });

    it("AC-dashboard-25: says in the header that CI and the pull requests were not read, and why", () => {
        const html = text(
            page({
                ci: { state: "unavailable", syncedTo: null, reason: "gh is not logged in" },
                pulls: { state: "unavailable", reason: "gh is not logged in", pulls: [] },
            }),
        );

        expect(html).toContain("CI not read: gh is not logged in · pull requests not read: gh is not logged in");
    });

    it("AC-dashboard-12: opens with one sentence on whether anything needs the owner, then each item with what to do", () => {
        expect(text(section(page(), "attention")).trim()).toBe("Nothing needs you");

        const panel = text(
            section(
                page({ garden: null, mainChanges: 60, wall: [{ name: "force pushes blocked", state: "broken", detail: "enable it" }] }),
                "attention",
            ),
        );
        expect(panel).toContain("2 things need you");
        expect(panel).toContain("wall force pushes blocked is not in place enable it");
        expect(panel).toContain("cleaning 60 pull requests merged into master and the cleaning has never run here run /suwgate:garden");
    });

    it("AC-dashboard-10: says no data in every question and names what records it", () => {
        const html = page({ runs: [], pulls: { state: "read", reason: "", pulls: [] } });

        for (const id of QUESTIONS) expect(text(section(html, id))).toContain("No data");
        expect(text(section(html, "pull-time"))).toContain("suwgate check, suwgate ship");
        expect(text(section(html, "work"))).toContain("the suwgate plugin's timing hook");
    });

    it("AC-dashboard-37: shows the median time of a pull request with its count and the three stages", () => {
        const part = text(section(page(full), "pull-time"));

        expect(part).toContain("A pull request takes 3 h from the first run of the gate on its branch to the merge (median of 10).");
        expect(part).toContain("building, up to the first ship 60 min");
        expect(part).toContain("shipping, up to the pull request 30 min");
        expect(part).toContain("review and merge 1 h 30 min");
    });

    it("AC-dashboard-38: draws today by hour and the period by day, each point with its count", () => {
        const part = section(page(full), "pull-time");

        expect(part).toContain("Today, by hour");
        expect(part).toContain("Last 30 days, by day");
        expect(part).toContain("Last 30 days, by day: no point with at least five samples yet.");
        const crowded = section(
            page(withPulls(Array.from({ length: 5 }, (_, index) => shipped(0, `feature/c${index}`, index)))),
            "pull-time",
        );
        expect(crowded).toContain("<title>pull request, 10 Nov: 3 h, n=5</title>");
    });

    it("AC-dashboard-39: draws a line at each version change and gives the median before and after, or too few", () => {
        const onDay = (day: number, version: string) =>
            Array.from({ length: 5 }, (_, index) =>
                shipped(day, `feature/v${day}-${index}`, day * 10 + index, { version, openedHours: 0.5 + index * 0.5 }),
            );
        const html = page(withPulls([...onDay(0, "0.1.0"), ...onDay(6, "0.2.0")]));
        const part = section(html, "pull-time");

        expect(part).toContain('class="marker"');
        expect(text(part)).toContain("up to the pull request, before suwgate 0.2.0 (16 Nov) 1 h 30 min (n=5), from 30 min to 2 h 30 min");
        expect(text(part)).toContain("since then 1 h 30 min (n=5), from 30 min to 2 h 30 min");
        expect(text(section(page({ ...withPulls([...many(5, 0, "0.1.0"), ...many(2, 6, "0.2.0")]) }), "pull-time"))).toContain(
            "since then too few (n=2)",
        );
    });

    it("AC-dashboard-40: shows each kind of work and the waiting for permission with its total, share and median", () => {
        const part = text(section(page(full), "work"));

        expect(part).toContain("The most time goes to waiting for your permission: 40% of 1 h 40 min.");
        expect(part).toContain("waiting for CI 20% 20 min median 6 min");
        expect(part).toContain("the agent's own work 30% 30 min");
        expect(part).toContain("the gate 10% 10 min median 5 min");
    });

    it("AC-dashboard-41: shows the rounds per pull request and the rounds of each reason", () => {
        const part = text(section(page(full), "rounds"));

        expect(part).toContain("A pull request goes through ship 1 time (median of 10).");
        expect(part).toContain("first round of the branch 10 rounds");
    });

    it("AC-dashboard-41: says from when it counts the rounds and how many earlier ones it left out", () => {
        const items = [
            shipped(0, "feature/old", 0, { reasons: [undefined, undefined] }),
            shipped(1, "feature/new", 1, { reasons: ["first"] }),
        ];

        expect(text(section(page(withPulls(items)), "rounds"))).toContain(
            "Counted since 11 Nov, when ship began recording why it runs; 2 earlier rounds left out.",
        );
    });

    it("AC-dashboard-42: shows what agents asked for with the count, total and longest wait", () => {
        const part = text(section(page(full), "asked"));

        expect(part).toContain("git push 2 times 30 min longest 20 min");
        expect(part).toContain("Bash (command not recorded) 1 time 10 min longest 10 min");
    });

    it("AC-dashboard-43: draws one line per number of runs at once for the slowest step", () => {
        const e2e = (at: string, seconds: number) =>
            run({ at, seconds: 120, mode: "ship", steps: [{ id: "e2e", verdict: "pass", seconds }] });
        const runs = [
            ...Array.from({ length: 5 }, (_, index) => e2e(`2026-12-01T0${index}:00:00.000Z`, 40)),
            ...Array.from({ length: 5 }, (_, index) => [
                e2e(`2026-12-01T1${index}:00:00.000Z`, 60),
                e2e(`2026-12-01T1${index}:00:30.000Z`, 70),
            ]).flat(),
        ];
        const part = section(page({ runs }), "parallel");

        expect(text(part)).toContain("e2e takes 40 s alone and 65 s with 2 runs at once.");
        expect(part).toContain('<span class="key s0">1 at once</span>');
        expect(part).toContain('<span class="key s3">4 or more at once</span>');
    });

    it("AC-dashboard-44: lists the flaky tests, or says from how many pairs of runs none was found", () => {
        const full = (verdict: "pass" | "fail", commit = "abc") =>
            run({
                mode: "full",
                ci: true,
                commit,
                steps: [{ id: "unit-tests", verdict, seconds: 9, ...(verdict === "fail" ? { failed: ["adds two numbers"] } : {}) }],
            });

        expect(text(section(page({ runs: [full("fail"), full("pass")] }), "flaky"))).toContain("adds two numbers unit-tests 1 commit");
        expect(text(section(page({ runs: [full("pass"), full("pass")] }), "flaky"))).toContain(
            "No flaky test in 1 commit with two or more full runs.",
        );
    });

    it("AC-dashboard-45: is one column with nothing collapsed, and every question opens with its conclusion", () => {
        const html = page(full);

        expect(html).not.toMatch(/<details|<summary/);
        for (const id of QUESTIONS) expect(section(html, id)).toMatch(/<\/h2><p class="conclusion">[^<]+<\/p>/);
    });

    it("AC-dashboard-15: uses colour only on state marks and chart lines and follows the system theme", () => {
        const html = page(full);
        const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
        const rules = css.split("}").map((rule) => rule.trim());
        const colourful = rules.filter((rule) => /var\(--(broken|s[0-3])\)/.test(rule) && !rule.startsWith(":root"));

        expect(colourful.length).toBeGreaterThan(0);
        expect(colourful.every((rule) => /^(\.mark|polyline|circle|\.key)/.test(rule.replace(/^@media[^{]*\{/, "")))).toBe(true);
        expect(css.replace(/:root[^{]*\{[^}]*\}/g, "")).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsl/i);
        expect(css).toContain("prefers-color-scheme:dark");
        expect(html).toContain('<meta name="color-scheme" content="light dark">');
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
