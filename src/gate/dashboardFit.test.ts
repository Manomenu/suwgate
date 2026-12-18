import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import type { DashboardData } from "./dashboard.ts";
import { collected, gardenPull, many, run, shipped, START, withPulls } from "./dashboardTesting.ts";
import { renderDashboard } from "./dashboardPage.ts";

const PHONE = 375;
const TABLET = 768;
const WIDE = 1440;
const HEIGHT = 900;
const TOUCH = 44;
const DAY = 24 * 3_600_000;
const CHROMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];
const PLAYWRIGHT_BINARIES = ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux64/chrome", "chrome-linux/chrome"];

const MEASURE = `
(() => {
    const SLACK = 0.5;
    const SHORT_WORD = 12;
    const problems = [];
    const inside = (rect, box) =>
        rect.left >= box.left - SLACK && rect.right <= box.right + SLACK && rect.top >= box.top - SLACK && rect.bottom <= box.bottom + SLACK;
    const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const texts = (root) => {
        const found = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            const text = node.textContent.trim();
            if (text === "") continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) if (rect.width > 0 && rect.height > 0) found.push({ node, text: text.slice(0, 40), rect });
        }
        return found;
    };
    const area = (scroller) => {
        const own = scroller.getBoundingClientRect();
        return { left: own.left - scroller.scrollLeft, top: own.top, right: own.left - scroller.scrollLeft + scroller.scrollWidth, bottom: own.bottom };
    };
    const fits = (where, box) => {
        const own = box.getBoundingClientRect();
        if (own.left < -SLACK || own.right > innerWidth + SLACK) problems.push(where + ": the box sticks out of the page");
        for (const scroller of box.querySelectorAll(".tw"))
            if (scroller.getClientRects().length > 0 && !inside(scroller.getBoundingClientRect(), own))
                problems.push(where + ": a table sticks out of its box");
        const found = texts(box);
        for (const one of found) {
            const scroller = one.node.parentElement.closest(".tw");
            const limit = scroller === null || !box.contains(scroller) ? own : area(scroller);
            if (!inside(one.rect, limit)) problems.push(where + ": '" + one.text + "' sticks out of its box");
        }
        const lines = new Map();
        for (const one of found) lines.set(one.node, (lines.get(one.node) ?? 0) + 1);
        for (const [node, count] of lines) {
            const word = node.textContent.trim();
            if (count > 1 && word.length <= SHORT_WORD && !/\\s/.test(word)) problems.push(where + ": '" + word + "' is broken inside the word");
        }
        for (let i = 0; i < found.length; i++)
            for (let j = i + 1; j < found.length; j++)
                if (overlap(found[i].rect, found[j].rect)) problems.push(where + ": '" + found[i].text + "' covers '" + found[j].text + "'");
    };
    document.querySelectorAll(".info").forEach((info, index) => {
        info.focus();
        const tip = info.querySelector(".tip");
        if (getComputedStyle(tip).display === "none") problems.push("ⓘ " + index + " did not open");
        else fits("ⓘ " + index, tip);
        info.blur();
    });
    fits("the list of questions", document.querySelector(".grail"));
    document.querySelectorAll("section").forEach((section) => {
        fits(section.id, section);
        section.querySelectorAll('input[type="radio"]').forEach((radio) => {
            radio.checked = true;
            fits(section.id + " with " + radio.id, section);
        });
        const rows = [...section.querySelectorAll('input[type="checkbox"]')];
        rows.forEach((row) => (row.checked = true));
        if (rows.length > 0) fits(section.id + " with every row open", section);
    });
    parent.document.getElementById("out").textContent = JSON.stringify(problems);
})();
`;

const OWN_SIGN = `{ ".info": "ⓘ", ".crclose": "✕" }`;

const CUES = `
(() => {
    const TOUCH = ${TOUCH};
    const OWN_SIGN = ${OWN_SIGN};
    const problems = [];
    const pointer = (element) => element !== null && getComputedStyle(element).cursor === "pointer";
    const clickables = new Set(document.querySelectorAll("a, button, label[for], [tabindex], [onclick], summary"));
    for (const element of document.body.querySelectorAll("*")) if (pointer(element) && !pointer(element.parentElement)) clickables.add(element);
    const name = (element) => "'" + (element.textContent.trim().replace(/\\s+/g, " ").slice(0, 50) || element.title || element.tagName) + "'";
    const chevron = (element) => {
        const before = getComputedStyle(element, "::before");
        const drawn = before.content !== "none" && parseFloat(before.borderRightWidth) > 0 && parseFloat(before.borderBottomWidth) > 0;
        return drawn && before.transform !== "none" ? new DOMMatrix(before.transform) : null;
    };
    const down = (matrix) => matrix.b > 0;
    const jumps = (element) => getComputedStyle(element, "::after").content.includes("↓");
    const shown = () => new Set([...document.body.querySelectorAll("*")].filter((element) => element.getClientRects().length > 0));
    const inputs = [...document.querySelectorAll("input")];
    const initial = inputs.map((input) => input.checked);
    const reset = () => inputs.forEach((input, index) => (input.checked = initial[index]));
    const focusShows = (element, target) => {
        target.focus();
        const seen = getComputedStyle(element).outlineStyle !== "none";
        target.blur();
        if (!seen) problems.push(name(element) + " shows no keyboard focus: render it with clickable() of dashboardPage.ts");
    };
    const tapped = (selector, shows, what) => {
        const all = [...document.querySelectorAll(selector)];
        const open = (one) => getComputedStyle(one.querySelector(shows)).display !== "none";
        const opened = () => all.filter(open).length;
        return (one) => {
            const label = what + " " + all.indexOf(one);
            const other = all.find((another) => another !== one);
            one.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            if (!open(one)) problems.push(label + " did not open on a tap");
            one.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            if (open(one)) problems.push(label + " did not close on a second tap");
            one.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            document.querySelector("h1").click();
            if (open(one)) problems.push(label + " did not close on a tap outside it");
            one.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
            if (open(one)) problems.push(label + " did not close on Esc");
            if (other !== undefined) {
                one.dispatchEvent(new MouseEvent("click", { bubbles: true }));
                other.dispatchEvent(new MouseEvent("click", { bubbles: true }));
                if (opened() !== 1) problems.push(label + " stayed open when another opened");
                other.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            }
            if (opened() !== 0) problems.push(label + " left its text open");
        };
    };
    const tapInfo = tapped(".info", ".tip", "ⓘ");
    const tapEvent = tapped(".event", "text", "the event line");
    const events = { lines: 0, focused: new Set() };
    const met = { opens: 0, jumps: 0 };
    const tried = new Set();
    for (const element of clickables) {
        tried.add(element);
        if (element.matches(".event")) {
            if (element.querySelector("line.marker") === null) problems.push(name(element) + " is an event with no line to tap");
            if (getComputedStyle(element.querySelector("text")).display !== "none") problems.push(name(element) + " shows its text before a tap");
            const band = getComputedStyle(element.querySelector(".hit"));
            if (band.vectorEffect !== "non-scaling-stroke" || parseFloat(band.strokeWidth) < TOUCH) problems.push(name(element) + " catches a tap in a band narrower than " + TOUCH + "px");
            tapEvent(element);
            events.lines++;
            continue;
        }
        const own = Object.entries(OWN_SIGN).find(([selector]) => element.matches(selector));
        if (own !== undefined) {
            if (!element.textContent.includes(own[1])) problems.push(name(element) + " lost its own sign " + own[1]);
            if (element.matches(".info")) tapInfo(element);
            continue;
        }
        if (element.matches('a[href^="#"]')) {
            if (!jumps(element)) problems.push(name(element) + " jumps to a section without ↓ after it: render it with clickable({ jumps }) of dashboardPage.ts");
            else if (document.getElementById(element.getAttribute("href").slice(1)) === null) problems.push(name(element) + " shows ↓ but jumps nowhere");
            else met.jumps++;
            focusShows(element, element);
            continue;
        }
        const closed = chevron(element);
        if (closed === null) {
            problems.push(name(element) + " can be clicked but shows no › before it: render it with clickable({ opens }) of dashboardPage.ts");
            continue;
        }
        if (down(closed)) problems.push(name(element) + " points down before anything is open");
        const before = shown();
        element.click();
        const fresh = [...shown()].filter((one) => !before.has(one));
        const opened = fresh.length > 0;
        for (const event of fresh.filter((one) => one.matches(".event"))) {
            event.focus({ focusVisible: true });
            if (getComputedStyle(event.querySelector("text")).display === "none") problems.push(name(event) + " shows no text on keyboard focus");
            else events.focused.add(event);
            event.blur();
        }
        const open = chevron(element);
        if (!opened) problems.push(name(element) + " shows › but opens nothing");
        else if (open === null || !down(open)) problems.push(name(element) + " opened something but its › did not turn down");
        else met.opens++;
        reset();
        if (element.control !== null && element.control !== undefined) focusShows(element, element.control);
    }
    for (const element of document.body.querySelectorAll("*"))
        if ((chevron(element) !== null || jumps(element)) && !tried.has(element)) problems.push(name(element) + " shows a cue but cannot be clicked");
    const outlined = () => [...shown()].some((element) => getComputedStyle(element).outlineStyle !== "none" && getComputedStyle(element).opacity !== "0");
    for (const input of inputs) {
        input.focus();
        if (!outlined()) problems.push("the keyboard reaches " + input.id + " but nothing on the page shows its focus");
        input.blur();
    }
    if (document.querySelector("form, button") !== null) problems.push("a click left a form or a button on the page");
    parent.document.getElementById("out").textContent = JSON.stringify({ problems, met, events: { lines: events.lines, focused: events.focused.size } });
})();
`;

function browser(): string | null {
    const cache = process.env["PLAYWRIGHT_BROWSERS_PATH"] ?? path.join(homedir(), ".cache/ms-playwright");
    const installed = existsSync(cache)
        ? readdirSync(cache)
              .filter((folder) => folder.startsWith("chromium"))
              .sort()
              .reverse()
              .flatMap((folder) => PLAYWRIGHT_BINARIES.map((binary) => path.join(cache, folder, binary)))
        : [];
    const onPath = (process.env["PATH"] ?? "").split(path.delimiter).flatMap((folder) => CHROMES.map((name) => path.join(folder, name)));
    return [...installed, ...onPath].find((file) => existsSync(file)) ?? null;
}

const attribute = (html: string): string => html.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

const work = mkdtempSync(path.join(tmpdir(), "suwgate-fit-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function measured(html: string, width: number, script: string): unknown {
    const chrome = browser();
    if (chrome === null)
        throw new Error(
            "no Chrome or Chromium found for the dashboard's layout test: install Google Chrome or Chromium, or a Playwright chromium (pnpm dlx playwright install chromium)",
        );
    const page = html.replace("</body>", `<script>${script}</script></body>`);
    const harness = path.join(work, `harness-${width}.html`);
    writeFileSync(
        harness,
        `<!DOCTYPE html><html><body style="margin:0"><pre id="out">not measured</pre><iframe style="border:0" width="${width}" height="${HEIGHT}" srcdoc="${attribute(page)}"></iframe></body></html>`,
    );
    const result = spawnSync(
        chrome,
        ["--headless", "--no-sandbox", "--disable-gpu", `--window-size=${WIDE + 100},${HEIGHT}`, "--dump-dom", `file://${harness}`],
        { encoding: "utf8" },
    );
    const out = /<pre id="out">([\s\S]*?)<\/pre>/.exec(result.stdout)?.[1] ?? "";
    if (!/^[[{]/.test(out)) throw new Error(`the browser did not measure the page: ${result.stderr.slice(0, 400)}`);
    return JSON.parse(
        out
            .replace(/&quot;/g, '"')
            .replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">"),
    );
}

const problemsAt = (html: string, width: number): string[] => measured(html, width, MEASURE) as string[];

function crowded(): DashboardData {
    const long = "src/a/very/long/path/without/any/place/to/break/the/line/of/the/file/name/dashboardSomethingRatherLong.ts";
    const data = collected({
        ...withPulls(
            [
                ...many(12, 0, {
                    kind: "feature",
                    lines: 50,
                    workMinutes: 20,
                    wobble: 2,
                    kinds: [{ step: "gate: suwgate ship", minutes: 5 }],
                }),
                ...[20, 25, 18, 40, 60, 30].map((minutes, index) =>
                    shipped(40 + index, `feature/q${index}`, 40 + index, { kind: "feature", lines: 50, workMinutes: minutes }),
                ),
            ],
            [gardenPull(30), shipped(52, "feature/cloud", 52).pull],
        ),
        gateChanges: [{ pull: 139, mergedAt: "2026-11-20T00:00:00Z", files: [long], reason: `the reason is long: ${long}` }],
        exceptions: {
            workarounds: [
                {
                    what: `a retry around ${long}`,
                    place: long,
                    reason: "the provider refuses",
                    since: "2026-11-01",
                    status: { status: "its code changed: garden checks" },
                },
            ],
            disabledGuards: [],
            unbackedNumbers: [],
            unguardedPromises: [],
        },
    });
    const versions = [38, 46].map((offset) => ({
        at: new Date(START + offset * DAY).toISOString(),
        version: `0.${30 + offset}.0`,
    }));
    const measured = run({
        at: new Date(START + 50 * DAY).toISOString(),
        mode: "full",
        branch: "master",
        structure: (["web", "dotnet"] as const).map((profile) => ({ profile, files: 10, reach: 0.3, tangle: ["a.ts", "b.ts"], worst: [] })),
    });
    const { structure } = collected({ runs: [measured] });
    return { ...data, name: `owner/${long}`, versions, structure };
}

describe("the dashboard page in a browser", () => {
    it.each([PHONE, TABLET, WIDE])(
        "AC-dashboard-63: at %ipx wide, with each ⓘ and each big chart open in turn, no text sticks out of its box, covers another or breaks inside a short word",
        (width) => {
            expect(problemsAt(renderDashboard(crowded()), width)).toEqual([]);
        },
    );

    it("AC-dashboard-64, AC-dashboard-65: every element you can click shows what it does: › before what opens in place, turning down once open, ↓ after a jump to a section, ⓘ and ✕ their own sign, each with a visible keyboard focus; a tap opens and closes ⓘ, a tap outside or Esc closes it, one open at a time; AC-dashboard-68 the same for the text of every event line, hidden before a tap, shown on keyboard focus, caught in a 44px band", () => {
        const result = measured(renderDashboard(crowded()), PHONE, CUES) as {
            problems: string[];
            met: { opens: number; jumps: number };
            events: { lines: number; focused: number };
        };

        expect(result.problems).toEqual([]);
        expect(result.met.opens).toBeGreaterThan(0);
        expect(result.met.jumps).toBeGreaterThan(0);
        expect(result.events.lines).toBeGreaterThan(0);
        expect(result.events.focused).toBe(result.events.lines);
    });
});
