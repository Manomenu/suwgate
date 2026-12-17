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

function problemsAt(html: string, width: number): string[] {
    const chrome = browser();
    if (chrome === null)
        throw new Error(
            "no Chrome or Chromium found for the dashboard's layout test: install Google Chrome or Chromium, or a Playwright chromium (pnpm dlx playwright install chromium)",
        );
    const page = html.replace("</body>", `<script>${MEASURE}</script></body>`);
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
    if (!out.startsWith("[")) throw new Error(`the browser did not measure the page: ${result.stderr.slice(0, 400)}`);
    return JSON.parse(
        out
            .replace(/&quot;/g, '"')
            .replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">"),
    ) as string[];
}

function crowded(): DashboardData {
    const long = "src/a/very/long/path/without/any/place/to/break/the/line/of/the/file/name/dashboardSomethingRatherLong.ts";
    const data = collected({
        ...withPulls(
            [
                ...many(12, 0, { kind: "feature", lines: 50, workMinutes: 20, kinds: [{ step: "gate: suwgate ship", minutes: 5 }] }),
                ...[20, 25, 18, 40, 60, 30].map((minutes, index) =>
                    shipped(40 + index, `feature/q${index}`, 40 + index, { kind: "feature", lines: 50, workMinutes: minutes }),
                ),
            ],
            [gardenPull(30)],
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
});
