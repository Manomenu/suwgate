import { bigChart, changeText, day, duration, escapeHtml, spark, sumChart, sumSpark, valueText, type Marker } from "./dashboardChart.ts";
import {
    EXCEPTION_LABEL,
    PART_LABEL,
    REASON_LABEL,
    SIZE_LABEL,
    WORK_LABEL,
    type AttentionItem,
    type DashboardData,
    type GardenQueue,
    type SectionId,
} from "./dashboard.ts";
import { headerInfo, info, panelInfo, partInfo, PARTS, sectionInfo } from "./dashboardInfo.ts";
import type { RuleException } from "./ruleExceptions.ts";
import type { Figure } from "./trend.ts";

const FOCUS = "outline:2px solid var(--ink);outline-offset:2px;border-radius:4px";

const STYLE = `
:root{--bg:#fafafa;--surface:#fff;--text:#1d1d1f;--muted:#6b6b70;--line:#e2e2e6;--band:#e6e6e1;--ink:#6f6f6b;--worse:#c62828;--better:#2e7d32}
@media (prefers-color-scheme:dark){:root{--bg:#121214;--surface:#1a1a1d;--text:#e8e8ea;--muted:#9a9aa0;--line:#2c2c31;--band:#2a2a2e;--ink:#a8a8ae;--worse:#ff7b72;--better:#6fcf86}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:28px 16px 64px}
h1{font-size:20px;margin:0 0 18px}
section{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:6px 20px 16px;margin-bottom:18px}
h2{font-size:16px;margin:12px 0 6px}
h3{font-size:13px;margin:14px 0 2px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.headline{font-weight:600;font-size:17px;margin:12px 0 6px}
.empty{color:var(--muted);margin:6px 0}
.note{display:block;color:var(--muted);font-size:13px}
.why{display:block;color:var(--muted);font-size:13px;margin-top:2px}
.mark{font-size:12px;font-weight:600;margin-right:6px}
.warn{margin:-2px 0 2px;font-size:13.5px;font-weight:500}
.worse{font-weight:600}
.better{font-weight:600}
.tw{overflow-x:auto}
table.rows{width:100%;border-collapse:collapse;margin-top:8px}
table.rows td,table.rows th{padding:6px 0 6px 14px;border-bottom:1px solid var(--line);vertical-align:baseline;text-align:left;font-weight:400}
table.rows tr:last-child td{border-bottom:0}
table.rows .name{padding-left:0;width:100%;min-width:5em;overflow-wrap:anywhere}
table.rows .num{text-align:right;white-space:nowrap;color:var(--muted);font-variant-numeric:tabular-nums}
table.rows .d{text-align:left;padding-left:8px;white-space:nowrap;font-size:13px}
table.rows .sp{vertical-align:middle;padding-left:8px}
table.rows td.lead,table.rows th.lead{padding-left:0;white-space:nowrap}
table.rows .lead + .name{padding-left:14px}
table.rows tr.head th{color:var(--muted);font-size:13px;font-weight:600}
table.rows th.grp{text-align:center}
table.rows th.grp span{display:block;border-bottom:1px solid var(--line);padding:0 4px}
table.rows td.trackcell{width:140px;min-width:140px;vertical-align:middle}
.track{display:block;width:140px;height:8px;background:var(--line);border-radius:4px;overflow:hidden}
.fill{display:block;height:100%;background:var(--muted)}
tr.grp td{border-bottom:0;padding-top:14px}
tr.sub td.name{padding-left:24px;position:relative}
tr.sub td.name::before{content:"";position:absolute;left:8px;top:0;bottom:0;border-left:2px solid var(--line)}
tr.sub.last td.name::before{bottom:50%}
tr.sub td.name::after{content:"";position:absolute;left:8px;top:50%;width:9px;border-top:2px solid var(--line)}
svg.spark{display:block}
svg .band{fill:var(--band);stroke:none}
svg .tick{stroke:var(--line);stroke-dasharray:2 2}
svg .carried{stroke:var(--muted);stroke-dasharray:3 2;fill:none}
svg .line{fill:none;stroke:var(--ink);stroke-width:1.6}
svg .few{fill:none;stroke:var(--muted);stroke-width:1.4;stroke-dasharray:3 2}
svg text.few{fill:var(--muted);stroke:none;font-size:10px}
svg .dot.flat{fill:var(--ink)}
svg .point{fill:var(--ink)}
svg .grid{stroke:var(--line)}
svg .marker{stroke:var(--muted);stroke-dasharray:3 3}
svg .event .hit{stroke:transparent;stroke-width:44px;vector-effect:non-scaling-stroke;pointer-events:stroke}
svg .event{cursor:pointer;outline:none}
svg .event text{display:none;paint-order:stroke;stroke:var(--surface);stroke-width:4px}
svg .event.on text,svg .event:focus-visible text{display:block}
svg .event.on .marker,svg .event:focus-visible .marker{stroke:var(--text)}
@media (hover:hover){body:not(:has(.event.on)) svg .event:hover text{display:block}body:not(:has(.event.on)) svg .event:hover .marker{stroke:var(--text)}}
svg .label{fill:var(--muted);font-size:11px}
svg.chart{width:100%;height:auto;display:block}
.pickin{position:absolute;opacity:0;pointer-events:none}
.opens{cursor:pointer}
.opens::before{content:"";display:inline-block;flex:none;width:6px;height:6px;border:solid var(--ink);border-width:0 2px 2px 0;transform:rotate(var(--turn,-45deg))}
label.pick{display:inline-flex;align-items:center;gap:6px;line-height:1}
table:has(label.open) td.name{position:relative;padding-left:18px}
table:has(label.open) tr.sub td.name{padding-left:42px}
table:has(label.open) tr.sub td.name::before,table:has(label.open) tr.sub td.name::after{left:26px}
label.open::before{position:absolute;left:2px;top:13px}
.jumps::after{content:" ↓";color:var(--ink);font-size:13px}
.jumps:focus-visible{${FOCUS}}
.cr{display:none;margin-top:10px}
.crhead{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;color:var(--muted)}
.crclose{cursor:pointer;padding:0 4px}
.info{position:relative;display:inline-block;margin-left:6px;color:var(--muted);font-size:13px;font-weight:400;cursor:help;outline:none;text-transform:none;letter-spacing:0}
.info .tip{display:none;position:absolute;left:-8px;top:22px;z-index:5;width:max-content;max-width:420px;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:13px;line-height:1.45;box-shadow:0 4px 16px rgba(0,0,0,.12)}
.info.on .tip,.info:focus-visible .tip{display:block}
@media (hover:hover){.info:hover .tip{display:block}}
.info .tip .t-r{margin:0 0 8px}.info .tip .t-r:last-child{margin:0}
.t-w{font-weight:600;display:flex;gap:6px;align-items:baseline}.t-i{font-size:12px}
.t-fl{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.t-b,.t-k{display:inline-block;border:1px solid var(--line);border-radius:6px;padding:1px 7px;background:var(--bg);white-space:normal;max-width:100%;overflow-wrap:anywhere}
.t-ar{color:var(--muted);padding:0 2px}
.t-mp{display:grid;grid-template-columns:auto auto 1fr;gap:3px 6px;align-items:baseline}
.t-mp>span:nth-child(3n+1){font-weight:600}
.t-ch{display:flex;flex-wrap:wrap;gap:4px}
.t-s{color:var(--muted);font-size:12px;margin-top:3px}
.t-q{color:var(--muted);font-size:11px;letter-spacing:.04em;text-transform:uppercase;margin-top:8px}
.t-lg{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
.lg-band{display:inline-block;width:18px;height:8px;background:var(--band)}
.lg-dash{display:inline-block;width:18px;border-top:1px dashed var(--muted)}
.lg-thick{display:inline-block;width:18px;border-top:2px solid var(--ink)}
.grail{display:grid;grid-template-columns:1fr 1fr;gap:0 24px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:8px 20px 12px;margin-bottom:18px;font-size:14px}
.grail .rname{font-weight:700;font-size:15px;margin:6px 0 4px}
.grail ol{list-style:none;margin:0;padding:0}
.grail li{padding:2px 8px;border-radius:6px;display:flex;gap:6px;align-items:baseline}
.grail a{color:inherit;text-decoration:none;min-width:0}
.grail .rn{color:var(--muted);width:14px;flex:none}
.grail .rw{margin-left:auto;font-size:12px;white-space:nowrap;flex:none}
@media (max-width:900px){.info .tip{position:fixed;left:8px;right:8px;top:auto;width:auto;max-width:none}}
@media (max-width:600px){.grail{grid-template-columns:1fr}}
@media (min-width:1400px){.grail{position:fixed;top:72px;left:calc(50% - 430px - 266px);width:250px;display:block;background:none;border:0;padding:0;margin:0}.grail .rgroup{margin-bottom:14px}}
.mark,.warn,.worse,.grail .rw{color:var(--worse)}
.better{color:var(--better)}
svg .dot.worse,svg .dot.better{stroke:none}
svg .dot.worse{fill:var(--worse)}
svg .dot.better{fill:var(--better)}
svg .broke{fill:none;stroke:var(--worse);stroke-width:2}
svg .threshold{stroke:var(--worse);stroke-dasharray:4 3}
svg text.threshold{fill:var(--worse);stroke:none}
.sumline{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:8px 0;border-bottom:1px solid var(--line)}
.sumline b{flex:1 1 auto}
.sumline .num{color:var(--muted);font-variant-numeric:tabular-nums}
.sum{font-size:20px;font-weight:600;color:var(--text)}
tr.gq{display:none}
`;

const TITLE: Readonly<Record<SectionId, string>> = {
    cost: "Cost of a change",
    work: "Where the agent's time goes",
    rounds: "Why ship runs again",
    asked: "Waiting for you",
    parallel: "Runs at once",
    structure: "Structure of the code",
    findings: "Mistakes",
    exceptions: "Exceptions to the rules",
    garden: "What waits for garden",
};

const NUMBER: Readonly<Record<SectionId, number>> = {
    cost: 1,
    work: 2,
    rounds: 3,
    asked: 4,
    parallel: 5,
    structure: 6,
    findings: 7,
    exceptions: 8,
    garden: 9,
};

type Click = { opens: string; look: "row" | "line" } | { jumps: SectionId };

function clickable(click: Click, body: string): string {
    if ("jumps" in click) return `<a class="jumps" href="#${click.jumps}">${body}</a>`;
    const look = click.look === "row" ? `class="opens open"` : `class="opens pick" title="show its chart"`;
    return `<label ${look} for="${click.opens}">${body}</label>`;
}

function toggled(scope: string, id: string, shows: string): string {
    const when = (state: string): string => `#${scope}:has(#${id}:${state})`;
    return `${when("checked")} ${shows}${when("checked")} label[for="${id}"]{--turn:45deg}${when("focus-visible")} label[for="${id}"]{${FOCUS}}`;
}

export const INFO_TOGGLE = `<script>
const closeAll = (except) => document.querySelectorAll(".info.on, .event.on").forEach((one) => one !== except && one.classList.remove("on"));
document.addEventListener("click", (event) => {
    const info = event.target.closest(".info, .event");
    closeAll(info);
    if (info !== null && event.target.closest(".tip") === null) info.classList.toggle("on");
});
document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    closeAll(null);
    if (document.activeElement?.matches(".info, .event")) document.activeElement.blur();
});
</script>`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function stamp(date: Date): string {
    const time = date.toISOString();
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()] ?? ""} ${date.getUTCFullYear()} ${time.slice(11, 16)} UTC`;
}

interface Charts {
    pick: (figure: Figure, title: string) => string;
    open: (small: string, title: string, big: string) => string;
    details: () => string;
    css: string[];
}

function chartsOf(section: SectionId, garden: string | null, gardens: readonly string[], markers: readonly Marker[]): Charts {
    const radios: string[] = [];
    const panes: string[] = [];
    const css: string[] = [];
    const open = (small: string, title: string, big: string): string => {
        const id = `${section}-d${radios.length}`;
        if (radios.length === 0) css.push(`#${section}:has(#${section}-none:focus-visible) label[for="${id}"]{${FOCUS}}`);
        radios.push(`<input class="pickin" type="radio" name="${section}-d" id="${id}">`);
        panes.push(
            `<div class="cr cr-${id}"><div class="crhead"><span>${escapeHtml(title)}</span><label class="crclose" for="${section}-none" aria-label="close">✕</label></div>${big}</div>`,
        );
        css.push(toggled(section, id, `.cr-${id}{display:block}`));
        return clickable({ opens: id, look: "line" }, small);
    };
    return {
        css,
        open,
        pick: (figure, title) => {
            const svg = spark(figure, garden, gardens);
            if (figure.trend.points.length === 0) return svg;
            return open(svg, title, bigChart(figure, title, garden, markers));
        },
        details: () =>
            radios.length === 0
                ? ""
                : `<input class="pickin" type="radio" name="${section}-d" id="${section}-none" checked>${radios.join("")}${panes.join("")}`,
    };
}

function changeCell(figure: Figure): string {
    const text = changeText(figure);
    if (text === null || figure.change === null) return `<td class="d"></td>`;
    return `<td class="d"><span class="${figure.change > 0 ? "worse" : "better"}">${escapeHtml(text)}</span></td>`;
}

function figureCells(figure: Figure, charts: Charts, title: string): string {
    const value = figure.value === null ? "–" : escapeHtml(valueText(figure.value, figure.unit));
    return `<td class="num">${value}</td>${changeCell(figure)}<td class="sp">${charts.pick(figure, title)}</td>`;
}

const groupHead = (title: string): string => `<th class="grp" colspan="3"><span>${escapeHtml(title)}</span></th>`;
const headRow = (first: string, rest: string): string => `<tr class="head"><th class="name">${escapeHtml(first)}</th>${rest}</tr>`;
const table = (rows: readonly string[]): string => `<div class="tw"><table class="rows">${rows.join("")}</table></div>`;
const empty = (text: string): string => `<p class="empty">${escapeHtml(text)}</p>`;

function warnLines(data: DashboardData, id: SectionId): string {
    return data.breakouts
        .filter((one) => one.section === id)
        .map(
            (one) =>
                `<p class="warn">⚠ ${escapeHtml(one.row)}${one.column === "items" || one.column === "since the last garden" ? "" : ` · ${escapeHtml(one.column)}`}: grows faster than its trend</p>`,
        )
        .join("");
}

function markersOf(data: DashboardData): Marker[] {
    const events = [
        ...data.versions.map((one) => ({ at: one.at, version: one.version })),
        ...data.gardens.map((garden) => ({ at: garden.at, version: null })),
    ].sort((a, b) => a.at.localeCompare(b.at));
    const days = Map.groupBy(events, (event) => event.at.slice(0, 10));
    return [...days.values()].flatMap((same) => {
        const [first] = same;
        if (first === undefined) return [];
        const versions = same.flatMap((event) => (event.version === null ? [] : [event.version]));
        const range = versions.length === 0 ? [] : [`suwgate ${[...new Set([versions[0], versions.at(-1)])].join("–")}`];
        const gardens = same.some((event) => event.version === null) ? ["garden"] : [];
        return [{ at: first.at, label: `${day(first.at)}: ${[...range, ...gardens].join(" · ")}` }];
    });
}

interface Built {
    body: string;
    css: string[];
}

function section(data: DashboardData, id: SectionId, build: (charts: Charts) => string): Built {
    const charts = chartsOf(
        id,
        data.gardens.at(-1)?.at ?? null,
        data.gardens.map((garden) => garden.at),
        markersOf(data),
    );
    const content = build(charts);
    const body = `<section id="${id}"><h2>${NUMBER[id]}. ${escapeHtml(TITLE[id])}${info(sectionInfo(id, data))}</h2>${warnLines(data, id)}${content}${charts.details()}</section>`;
    return { body, css: charts.css };
}

function costBody(data: DashboardData, charts: Charts): string {
    const { rows } = data.cost;
    if (rows.length === 0) return empty("No data: no kind and size of change has five merged pull requests in the period.");
    return table([
        headRow("kind · size", `${groupHead("agent work")}${groupHead("rounds")}`),
        ...rows.map((row) => {
            const name = SIZE_LABEL(row.kind, row.size);
            return `<tr><td class="name">${escapeHtml(name)}</td>${figureCells(row.work, charts, `Agent work per pull request · ${name}`)}${figureCells(row.rounds, charts, `Rounds per pull request · ${name}`)}</tr>`;
        }),
    ]);
}

function workBody(data: DashboardData, charts: Charts): string {
    if (data.work.length === 0) return empty("No data: no merged pull request has a run or the agent's work recorded on its branch.");
    return table([
        headRow("kind of work", groupHead("per pull request")),
        ...data.work.map(
            (row) =>
                `<tr><td class="name">${escapeHtml(WORK_LABEL[row.kind])}</td>${figureCells(row.minutes, charts, `Minutes per pull request · ${WORK_LABEL[row.kind]}`)}</tr>`,
        ),
    ]);
}

function roundsBody(data: DashboardData, charts: Charts): string {
    const shown = data.rounds.rows.filter((row) => row.rounds.samples > 0);
    if (shown.length === 0) return empty("No data: no merged pull request has every round of ship with its reason.");
    return table([
        headRow("why ship ran again", groupHead("rounds per pull request")),
        ...shown.map(
            (row) =>
                `<tr><td class="name">${escapeHtml(REASON_LABEL[row.reason])}</td>${figureCells(row.rounds, charts, `Rounds per pull request · ${REASON_LABEL[row.reason]}`)}</tr>`,
        ),
    ]);
}

function askedBody(data: DashboardData, charts: Charts): string {
    if (data.asked.rows.length === 0) return empty("No data: no stop for your yes was recorded in the period.");
    return table([
        headRow("what stopped the agent", `<th class="num">in the period</th>${groupHead("per pull request")}<th class="num">fix</th>`),
        ...data.asked.rows.map(
            (row) =>
                `<tr><td class="name">${escapeHtml(row.asked)}</td><td class="num">${row.inPeriod}</td>${figureCells(row.stops, charts, `Stops per pull request · ${row.asked}`)}<td class="num">${escapeHtml(row.fix)}</td></tr>`,
        ),
    ]);
}

function parallelBody(data: DashboardData): string {
    const { step, rows } = data.parallel;
    if (step === null) {
        return empty(
            "No data: runs at once are compared on the same work, and no test step has five runs of one work alone and five at one number of runs at once.",
        );
    }
    const top = Math.max(0, ...rows.map((row) => row.work ?? 0));
    return table([
        `<tr class="head"><th class="name">runs at once</th><th class="num">${escapeHtml(step)}, time vs alone</th><th class="num">work done</th><th class="trackcell"></th></tr>`,
        ...rows.map((row) => {
            const share = row.work === null || top === 0 ? 0 : Math.round((row.work / top) * 100);
            return `<tr><td class="name">${escapeHtml(row.level)} at once</td><td class="num">${row.slower === null ? "–" : `${row.slower.toFixed(2)}×`}</td><td class="num">${row.work === null ? "–" : `${row.work.toFixed(1)}×`}</td><td class="trackcell">${row.work === null ? "" : `<span class="track"><span class="fill" style="width:${Math.max(1, share)}%"></span></span>`}</td></tr>`;
        }),
    ]);
}

function structureBody(data: DashboardData, charts: Charts): string {
    if (data.structure.length === 0) return empty("No data: no part of the code has dependencies between its files.");
    return table([
        headRow("part", `${groupHead("reach of a change")}${groupHead("largest tangle")}${groupHead("hidden coupling")}`),
        ...data.structure.map((part) => {
            const name = PART_LABEL[part.profile] ?? part.profile;
            return `<tr><td class="name">${escapeHtml(name)}</td>${figureCells(part.reach, charts, `Reach of a change · ${name}`)}${figureCells(part.tangle, charts, `Largest tangle · ${name}`)}${figureCells(part.coupling, charts, `Hidden coupling · ${name}`)}</tr>`;
        }),
    ]);
}

function subRows(rows: readonly string[]): string[] {
    return rows.map((row, index) => row.replace("<tr>", `<tr class="sub${index === rows.length - 1 ? " last" : ""}">`));
}

function findingsBody(data: DashboardData, charts: Charts): string {
    const { caught, noise, fresh, silent } = data.findings;
    const kindRow = (name: string, figure: Figure) =>
        `<tr><td class="name">${escapeHtml(name)}</td>${figureCells(figure, charts, `Findings since the last garden · ${name}`)}</tr>`;
    return table([
        headRow("kind", groupHead("since the last garden")),
        `<tr class="grp"><td class="name"><b>caught by the review</b></td><td></td><td></td><td></td></tr>`,
        ...(caught.length === 0
            ? subRows([`<tr><td class="name">no finding recorded yet</td><td></td><td></td><td></td></tr>`])
            : subRows(caught.map((row) => kindRow(row.kind, row.count)))),
        `<tr class="grp"><td class="name"><b>review noise</b></td><td></td><td></td><td></td></tr>`,
        ...subRows([kindRow("left without a change", noise)]),
        `<tr class="grp"><td class="name"><b>got past the review</b></td><td></td><td></td><td></td></tr>`,
        ...subRows([kindRow("fixes of fresh code", fresh)]),
        `<tr class="grp"><td class="name"><b>missing from these numbers</b></td><td></td><td></td><td></td></tr>`,
        ...subRows([kindRow("pull requests that do not say what the review found", silent)]),
    ]);
}

function statusText(item: RuleException): string {
    const { status } = item;
    if (status.status === "yes, at garden") return escapeHtml(`yes, at garden ${day(status.at)}`);
    if (status.status === "not changed since the garden") return escapeHtml(`not changed since the garden of ${day(status.at)}`);
    if (status.status === "waits for") return escapeHtml(`waits for ${status.guard}`);
    if (status.status === "its code changed: garden checks") return `<b>${escapeHtml(status.status)}</b>`;
    return escapeHtml(status.status);
}

function itemText(group: string, item: RuleException): string {
    if (group === "disabledGuards") return escapeHtml(item.reason ?? item.what);
    return `${escapeHtml(item.what)}${item.reason === null ? "" : `<span class="why">${escapeHtml(item.reason)}</span>`}`;
}

function exceptionsBody(data: DashboardData, charts: Charts): string {
    return table([
        `<tr class="head"><th class="name"></th><th class="num">since</th><th class="num">status</th></tr>`,
        ...data.exceptions.groups.flatMap((group) => {
            const label = EXCEPTION_LABEL[group.group];
            const figure =
                group.count === null
                    ? "not checked yet"
                    : `${group.count.value ?? 0} ${changeCell(group.count).replace(/^<td class="d">|<\/td>$/g, "")} ${charts.pick(group.count, `Items · ${label}`)}`;
            const head = `<tr class="grp"><td class="name"><b>${escapeHtml(label)}</b> · ${figure}</td><td></td><td></td></tr>`;
            const items = group.items.map(
                (item) =>
                    `<tr><td class="name">${itemText(group.group, item)}</td><td class="num">${escapeHtml(day(item.since))}</td><td class="num">${statusText(item)}</td></tr>`,
            );
            return [head, ...subRows(items)];
        }),
    ]);
}

interface QueueRow<K extends keyof GardenQueue> {
    label: string;
    from: string;
    text: (item: GardenQueue[K][number]) => string;
}

const QUEUE_ROWS: { readonly [K in keyof GardenQueue]: QueueRow<K> } = {
    gateChanges: {
        label: "gate changes to check",
        from: "gate files",
        text: (item) =>
            `#${item.pull} · ${escapeHtml(item.files.join(", "))} · ${item.reason === null ? "no reason in its description" : `<i>“${escapeHtml(item.reason)}”</i>`}`,
    },
    exceptions: {
        label: "exceptions whose code changed",
        from: "question 8",
        text: (item) => `${escapeHtml(item.what)} · ${escapeHtml(item.place)}`,
    },
    untangle: {
        label: "files to untangle",
        from: "question 6",
        text: (item) => `${escapeHtml(item.file)} · changed ${item.changes}× · reaches ${item.reach} files`,
    },
    noise: {
        label: "review noise, growing",
        from: "question 7",
        text: (item) => `#${item.pull} · ${escapeHtml(item.text)}${item.why === null ? "" : ` · <i>“${escapeHtml(item.why)}”</i>`}`,
    },
    other: {
        label: "other findings, growing",
        from: "question 7",
        text: (item) => `#${item.pull} · ${escapeHtml(item.text)}`,
    },
};

const pullsText = (value: number): string => String(Number(value.toFixed(1)));
const signed = (value: number): string => {
    const rounded = Number(value.toFixed(2));
    return rounded === 0 ? "0" : `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}`;
};

function queueRows<K extends keyof GardenQueue>(key: K, items: GardenQueue[K], css: string[]): string[] {
    if (items.length === 0) return [];
    const row: QueueRow<K> = QUEUE_ROWS[key];
    const id = `gq-${key}`;
    css.push(toggled("garden", id, `tr.${id}{display:table-row}`));
    const head = `<tr><td class="name"><input class="pickin" type="checkbox" id="${id}">${clickable({ opens: id, look: "row" }, escapeHtml(row.label))}</td><td class="num">${items.length}</td><td class="num">${escapeHtml(row.from)}</td></tr>`;
    const sub = subRows(
        (items as readonly GardenQueue[K][number][]).map((item) => `<tr><td class="name" colspan="3">${row.text(item)}</td></tr>`),
    ).map((one) => one.replace('<tr class="sub', `<tr class="gq ${id} sub`));
    return [head, ...sub];
}

function gardenBody(data: DashboardData, charts: Charts, css: string[]): string {
    const { garden } = data;
    let sum = 0;
    const sums = garden.countedPulls.flatMap((pull) => (pull.adds === null ? [] : [(sum += pull.adds)]));
    const since = garden.since === null ? "since the first measurements" : `since the garden of ${day(garden.since)}`;
    const title = `Sum toward garden · each pull request ${since}`;
    const source =
        garden.since === null
            ? "a garden before the first one"
            : garden.costMeasured
              ? "the last garden's cost"
              : "the last garden's cost was not measured";
    const threshold = `threshold ${pullsText(garden.costPulls)} · ${source}`;
    const details = table([
        `<tr class="head"><th class="lead">PR</th><th class="name">kind · size</th><th>where</th><th class="num">work</th><th class="num">usual</th><th class="num">adds</th></tr>`,
        ...garden.countedPulls.map(
            (pull) =>
                `<tr><td class="lead">#${pull.number}</td><td class="name">${escapeHtml(SIZE_LABEL(pull.kind ?? "", pull.size))}</td><td>${escapeHtml(pull.environment)}</td><td class="num">${escapeHtml(duration(pull.workMs / 1000))}</td><td class="num">${pull.usualMs === null ? "no reference" : escapeHtml(duration(pull.usualMs / 1000))}</td><td class="num">${pull.adds === null ? "–" : escapeHtml(signed(pull.adds))}</td></tr>`,
        ),
    ]);
    const small = sumSpark(sums, garden.costPulls);
    const line =
        garden.countedPulls.length === 0
            ? small
            : charts.open(small, title, `${sumChart(sums, garden.costPulls, threshold, title)}${details}`);
    const keys = Object.keys(QUEUE_ROWS) as (keyof GardenQueue)[];
    const rows = keys.flatMap((key) => queueRows(key, garden.queue[key], css));
    const total = garden.countedPulls.length > 0 && sums.length === 0 ? "–" : pullsText(garden.excessPulls);
    const cost = pullsText(garden.costPulls);
    const unmeasured = garden.since !== null && !garden.costMeasured ? ` · ${source}` : "";
    const of = ` of ${cost} ${cost === "1" ? "PR" : "PRs"}${unmeasured}`;
    const sumLine = `<div class="sumline"><b>sum toward garden</b><span class="num"><span class="sum">${total}</span>${escapeHtml(of)}</span>${line}</div>`;
    return rows.length === 0
        ? sumLine
        : `${sumLine}${table([headRow("waits for garden", `<th class="num">items</th><th class="num">from</th>`), ...rows])}`;
}

function sourcesOf(data: DashboardData): string[] {
    const { ci, pulls } = data;
    const ciText =
        ci.state === "off"
            ? "CI not asked (--no-ci)"
            : ci.state === "unavailable"
              ? "CI not read"
              : ci.syncedTo === null
                ? "CI, no run recorded yet"
                : `CI up to ${stamp(new Date(ci.syncedTo))}`;
    const pullsText =
        pulls.state === "read"
            ? "pull requests from GitHub"
            : pulls.state === "off"
              ? "pull requests not asked (--no-ci)"
              : "pull requests not read";
    return ["this machine and suwgate-history", ciText, pullsText];
}

function listId(items: readonly AttentionItem[], index: number): string {
    const kind = items[index]?.kind ?? "";
    const before = items.slice(0, index).filter((one) => one.kind === kind).length;
    return before === 0 ? `now-${kind}` : `now-${kind}-${String(before + 1)}`;
}

function item(one: AttentionItem, id: string): string {
    const mark = `<span class="mark">${escapeHtml(one.kind)}</span>`;
    const note = `<span class="note">${escapeHtml(one.fix)}</span>`;
    if (one.list === undefined) return `<tr><td class="name">${mark}${escapeHtml(one.text)}${note}</td></tr>`;
    const head = `<tr><td class="name"><input class="pickin" type="checkbox" id="${id}">${clickable({ opens: id, look: "row" }, `${mark}${escapeHtml(one.text)}`)}${note}</td></tr>`;
    const sub = subRows(one.list.map((entry) => `<tr><td class="name">${escapeHtml(entry)}</td></tr>`)).map((row) =>
        row.replace('<tr class="sub', `<tr class="gq ${id} sub`),
    );
    return [head, ...sub].join("");
}

function itemCss(data: DashboardData): string {
    return [data.now, data.later]
        .flatMap((items) =>
            items.flatMap((one, index) => {
                const id = listId(items, index);
                return one.list === undefined ? [] : [toggled("attention", id, `tr.${id}{display:table-row}`)];
            }),
        )
        .join("");
}

function panel(data: DashboardData): string {
    const part = (title: string, items: readonly AttentionItem[], withInfo: boolean) =>
        items.length === 0
            ? ""
            : `<h3>${title}${withInfo ? info(panelInfo()) : ""}</h3>${table(items.map((one, index) => item(one, listId(items, index))))}`;
    const headline = data.now.length === 0 ? `<p class="headline">Nothing needs you now${info(panelInfo())}</p>` : "";
    return `<section id="attention">${headline}${part("Now", data.now, true)}${part("Keep in mind", data.later, data.now.length === 0)}</section>`;
}

function rail(data: DashboardData): string {
    const warns = (id: SectionId) => data.breakouts.filter((one) => one.section === id).length;
    return `<nav class="grail">${PARTS.map(
        (part) =>
            `<div class="rgroup"><div class="rname">${part.name}${partInfo(part.question)}</div><ol>${part.sections
                .map(
                    (id) =>
                        `<li><span class="rn">${NUMBER[id]}</span>${clickable({ jumps: id }, escapeHtml(TITLE[id]))}${warns(id) === 0 ? "" : `<span class="rw">⚠ ${warns(id)}</span>`}</li>`,
                )
                .join("")}</ol></div>`,
    ).join("")}</nav>`;
}

export function renderDashboard(data: DashboardData): string {
    const queueCss: string[] = [];
    const built = [
        section(data, "cost", (charts) => costBody(data, charts)),
        section(data, "work", (charts) => workBody(data, charts)),
        section(data, "rounds", (charts) => roundsBody(data, charts)),
        section(data, "asked", (charts) => askedBody(data, charts)),
        section(data, "parallel", () => parallelBody(data)),
        section(data, "structure", (charts) => structureBody(data, charts)),
        section(data, "findings", (charts) => findingsBody(data, charts)),
        section(data, "exceptions", (charts) => exceptionsBody(data, charts)),
        section(data, "garden", (charts) => gardenBody(data, charts, queueCss)),
    ];
    const css = [...built.flatMap((one) => one.css), ...queueCss, itemCss(data)].join("");
    const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${escapeHtml(data.name)}</title><style>${STYLE}${css}</style>`;
    const header = `<header><h1>${escapeHtml(data.name)}${headerInfo(data, sourcesOf(data), stamp(data.generated))}</h1></header>`;
    return `<!DOCTYPE html><html lang="en"><head>${head}</head><body><main>${header}${panel(data)}${rail(data)}${built.map((one) => one.body).join("")}</main>${INFO_TOGGLE}</body></html>`;
}
