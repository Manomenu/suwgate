import { duration, escapeHtml, lineChart } from "./dashboardChart.ts";
import type { AttentionKind, Compared, DashboardData, Point, Rounds } from "./dashboard.ts";
import type { WorkKind } from "./timing.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const RECORDING_COMMANDS = "suwgate check, suwgate ship, suwgate step, the Stop hook and the pre-commit hook";
const TIMING_RECORDER = "the suwgate plugin's timing hook, in sessions of Claude Code with the plugin";

const STYLE = `
:root{--bg:#fafafa;--surface:#fff;--text:#1d1d1f;--muted:#6b6b70;--line:#e2e2e6;--bar:#c9c9cf;--broken:#cf222e;--s0:#3b5bdb;--s1:#2b8a3e;--s2:#b8590b;--s3:#c92a2a}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#121214;--surface:#1a1a1d;--text:#e8e8ea;--muted:#9a9aa0;--line:#2c2c31;--bar:#44444b;--broken:#ff7b72;--s0:#8ea6ff;--s1:#6fcf86;--s2:#f0a35c;--s3:#ff8787}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:28px 16px 64px}
h1{font-size:20px;margin:0}
.sub{color:var(--muted);margin:2px 0 22px}
section{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:6px 20px 16px;margin-bottom:18px}
h2{font-size:16px;margin:12px 0 2px}
.conclusion{margin:0 0 10px}
.headline{font-weight:600;font-size:17px;margin:12px 0 6px}
ul.rows{list-style:none;margin:0;padding:0}
.row{display:flex;gap:16px;justify-content:space-between;align-items:baseline;padding:6px 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}
.row .name{min-width:0;overflow-wrap:anywhere}
.row .nums{display:flex;gap:14px;align-items:center;justify-content:flex-end;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.note{display:block;color:var(--muted);font-size:13px}
.mark{font-size:12px;font-weight:600;color:var(--broken);margin-right:6px}
.bar{display:inline-block;height:8px;background:var(--bar);border-radius:4px}
.empty{color:var(--muted);margin:6px 0}
figure.chart{margin:14px 0 4px}
figure.chart figcaption{font-size:13px;color:var(--muted);margin-bottom:2px}
figure.chart svg{width:100%;height:auto;display:block}
.grid{stroke:var(--line);stroke-width:1}
.marker{stroke:var(--muted);stroke-width:1;stroke-dasharray:3 3}
.tick{fill:var(--muted);font-size:11px}
polyline{fill:none;stroke-width:2}
polyline.s0,.key.s0{stroke:var(--s0);color:var(--s0)}polyline.s1,.key.s1{stroke:var(--s1);color:var(--s1)}polyline.s2,.key.s2{stroke:var(--s2);color:var(--s2)}polyline.s3,.key.s3{stroke:var(--s3);color:var(--s3)}
circle.s0{fill:var(--s0)}circle.s1{fill:var(--s1)}circle.s2{fill:var(--s2)}circle.s3{fill:var(--s3)}
.legend{font-size:13px;margin:4px 0 0;display:flex;flex-wrap:wrap;gap:16px}
.key::before{content:"";display:inline-block;width:14px;height:3px;background:currentColor;vertical-align:middle;margin-right:6px}
code{font:13px ui-monospace,Menlo,Consolas,monospace}
`;

function day(iso: string): string {
    const date = new Date(iso);
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()] ?? ""}`;
}

function hour(iso: string): string {
    return `${iso.slice(11, 13)}:00`;
}

function stamp(date: Date): string {
    const time = date.toISOString();
    return `${day(time)} ${date.getUTCFullYear()} ${time.slice(11, 16)} UTC`;
}

function plural(count: number, one: string, many = `${one}s`): string {
    return `${count} ${count === 1 ? one : many}`;
}

function row(name: string, numbers: readonly string[] = [], note = ""): string {
    const noteHtml = note === "" ? "" : `<span class="note">${note}</span>`;
    return `<li class="row"><span class="name">${name}${noteHtml}</span><span class="nums">${numbers.map((value) => `<span>${value}</span>`).join("")}</span></li>`;
}

function rows(items: readonly string[]): string {
    return `<ul class="rows">${items.join("")}</ul>`;
}

function empty(text: string): string {
    return `<p class="empty">${escapeHtml(text)}</p>`;
}

function question(id: string, number: number, title: string, conclusion: string, body: string): string {
    return `<section id="${id}"><h2>${number}. ${escapeHtml(title)}</h2><p class="conclusion">${escapeHtml(conclusion)}</p>${body}</section>`;
}

function bar(share: number): string {
    return `<span class="bar" style="width:${Math.max(2, Math.round(share * 1.6))}px"></span>`;
}

function median(point: Point): string {
    return point.medianSeconds === null ? `too few (n=${point.count})` : `${duration(point.medianSeconds)} (n=${point.count})`;
}

function spread(point: Compared): string {
    return point.lowSeconds === null || point.highSeconds === null
        ? median(point)
        : `${median(point)}, from ${duration(point.lowSeconds)} to ${duration(point.highSeconds)}`;
}

const KIND_LABEL: Record<AttentionKind, string> = {
    wall: "wall",
    hook: "hook",
    stuck: "stuck",
    notorious: "keeps breaking",
    slow: "slow",
    flaky: "flaky",
    cleaning: "cleaning",
};

function sourcesOf(data: DashboardData): string {
    const { ci, pulls } = data;
    const ciText =
        ci.state === "off"
            ? "CI not asked"
            : ci.state === "unavailable"
              ? `CI not read: ${ci.reason}`
              : ci.syncedTo === null
                ? "CI, no run recorded yet"
                : `CI up to ${stamp(new Date(ci.syncedTo))}`;
    const pullsText =
        pulls.state === "read"
            ? "pull requests from GitHub"
            : pulls.state === "off"
              ? "pull requests not asked"
              : `pull requests not read: ${pulls.reason}`;
    return `this machine · ${ciText} · ${pullsText}`;
}

function attention(data: DashboardData): string {
    const count = data.attention.length;
    const headline = count === 0 ? "Nothing needs you" : `${plural(count, "thing")} ${count === 1 ? "needs" : "need"} you`;
    const items = data.attention.map((item) =>
        row(`<span class="mark">${escapeHtml(KIND_LABEL[item.kind])}</span>${escapeHtml(item.text)}`, [], escapeHtml(item.fix)),
    );
    return `<section id="attention"><p class="headline">${escapeHtml(headline)}</p>${count === 0 ? "" : rows(items)}</section>`;
}

function pullTimePart(data: DashboardData): string {
    const times = data.pullTimes;
    const title = "Time of a pull request";
    if (data.pulls.state !== "read") {
        return question(
            "pull-time",
            1,
            title,
            "No data: the merged pull requests were not read from GitHub.",
            empty("It needs gh, logged in, and a GitHub remote."),
        );
    }
    if (times.pulls.length === 0) {
        return question(
            "pull-time",
            1,
            title,
            "No data: no merged pull request in the period has a run of the gate on this machine.",
            empty(`Runs are recorded by ${RECORDING_COMMANDS}.`),
        );
    }
    const conclusion =
        times.medianSeconds === null
            ? `Too few pull requests for a median: ${times.pulls.length}.`
            : `A pull request takes ${duration(times.medianSeconds)} from the first run of the gate on its branch to the merge (median of ${times.pulls.length}).`;
    const stage = (value: number | null): string => (value === null ? "too few" : duration(value));
    const stages = rows([
        row("building, up to the first ship", [stage(times.stages.build)]),
        row("shipping, up to the pull request", [stage(times.stages.ship)]),
        row("review and merge", [stage(times.stages.review)]),
    ]);
    const markers = times.changes.map((change) => ({ at: change.at, label: change.version }));
    const ba = times.beforeAfter;
    const beforeAfter =
        ba === null
            ? empty("No version change of suwgate in the period.")
            : `${rows([
                  row(`up to the pull request, before suwgate ${escapeHtml(ba.version)} (${escapeHtml(day(ba.at))})`, [spread(ba.before)]),
                  row("since then", [spread(ba.after)]),
              ])}${empty("suwgate changes the time up to the pull request, so the review is left out; where the ranges overlap, the medians say little.")}`;
    const skipped =
        times.withoutRuns === 0 ? "" : empty(`${plural(times.withoutRuns, "merged pull request")} without a run on this machine left out.`);
    const today = lineChart("Today, by hour", [{ label: "pull request", points: times.today }], hour, markers);
    const byDay = lineChart(`Last ${data.days} days, by day`, [{ label: "pull request", points: times.byDay }], day, markers);
    return question("pull-time", 1, title, conclusion, `${stages}${today}${byDay}${beforeAfter}${skipped}`);
}

const WORK_LABEL: Record<WorkKind, string> = {
    gate: "the gate",
    ci: "waiting for CI",
    review: "the review",
    "pull request and proof": "the pull request and its proof",
    "commit and push": "commit and push",
    "own work": "the agent's own work",
};

function workPart(data: DashboardData): string {
    const { work } = data;
    const total = work.workMs + work.permission.totalMs;
    if (total === 0)
        return question("work", 2, "Where the time goes", "No data: no shipping was recorded.", empty(`Recorded by ${TIMING_RECORDER}.`));
    const shown = [
        ...work.kinds.map((kind) => ({ name: WORK_LABEL[kind.kind], ms: kind.totalMs, median: kind.medianMs })),
        { name: "waiting for your permission", ms: work.permission.totalMs, median: null },
    ].sort((a, b) => b.ms - a.ms);
    const share = (ms: number): number => Math.round((ms / total) * 100);
    const top = shown[0];
    return question(
        "work",
        2,
        "Where the time goes",
        top === undefined ? "" : `The most time goes to ${top.name}: ${share(top.ms)}% of ${duration(total / 1000)}.`,
        rows(
            shown.map((item) =>
                row(escapeHtml(item.name), [
                    bar(share(item.ms)),
                    `${share(item.ms)}%`,
                    duration(item.ms / 1000),
                    item.median === null ? "" : `median ${duration(item.median / 1000)}`,
                ]),
            ),
        ),
    );
}

const REASON_LABEL: Record<Rounds["reasons"][number]["reason"], string> = {
    first: "first round of the branch",
    main: "after merging the main branch",
    ship: "after a red ship",
    review: "after the review",
    proof: "after your look at the PR proof",
    ci: "after a red CI",
    flaky: "after a red CI that passed on rerun",
    change: "another change",
    "not recorded": "reason not recorded",
};

function roundsPart(data: DashboardData): string {
    const { rounds } = data;
    const total = rounds.reasons.reduce((sum, reason) => sum + reason.rounds, 0);
    if (total === 0)
        return question(
            "rounds",
            3,
            "Rounds",
            rounds.leftOut === 0 ? "No data: no ship was recorded." : "No data: no ship in the period recorded why it runs.",
            empty("Recorded by suwgate ship."),
        );
    const again = rounds.reasons.filter((reason) => reason.reason !== "first" && reason.reason !== "not recorded");
    const most = again[0];
    const middle =
        rounds.medianPerPull === null
            ? `Too few pull requests with recorded rounds for a median: ${rounds.pullsCounted}.`
            : `A pull request goes through ship ${plural(rounds.medianPerPull, "time")} (median of ${rounds.pullsCounted}).`;
    return question(
        "rounds",
        3,
        "Rounds",
        `${middle}${most === undefined ? "" : ` It comes back most often ${REASON_LABEL[most.reason]}.`}`,
        `${rows(rounds.reasons.map((reason) => row(escapeHtml(REASON_LABEL[reason.reason]), [plural(reason.rounds, "round")])))}${
            rounds.since === null || rounds.leftOut === 0
                ? ""
                : empty(
                      `Counted since ${day(rounds.since)}, when ship began recording why it runs; ${plural(rounds.leftOut, "earlier round")} left out.`,
                  )
        }`,
    );
}

function askedPart(data: DashboardData): string {
    const { asked, work } = data;
    if (work.permission.times === 0) {
        return work.workMs === 0
            ? question("asked", 4, "Waiting for you", "No data: no shipping was recorded.", empty(`Recorded by ${TIMING_RECORDER}.`))
            : question("asked", 4, "Waiting for you", "No agent waited for your permission.", "");
    }
    const top = asked[0];
    return question(
        "asked",
        4,
        "Waiting for you",
        `Agents waited ${duration(work.permission.totalMs / 1000)} for ${plural(work.permission.times, "permission")}${top === undefined ? "" : `; the longest in total: ${top.asked}`}.`,
        `${rows(
            asked.map((item) =>
                row(`<code>${escapeHtml(item.asked)}</code>`, [
                    plural(item.times, "time"),
                    duration(item.totalMs / 1000),
                    `longest ${duration(item.longestMs / 1000)}`,
                ]),
            ),
        )}${
            work.permission.withoutCommand === 0
                ? ""
                : empty(
                      `${plural(work.permission.withoutCommand, "earlier prompt")} recorded without the whole command ${work.permission.withoutCommand === 1 ? "is" : "are"} left out of this list; ${work.permission.withoutCommand === 1 ? "its wait is" : "their wait is"} in the total.`,
                  )
        }`,
    );
}

function parallelPart(data: DashboardData): string {
    const { parallel } = data;
    if (parallel.step === null) {
        return question(
            "parallel",
            5,
            "Runs at once",
            "No data: no step has five runs yet.",
            empty(`Runs are recorded by ${RECORDING_COMMANDS}.`),
        );
    }
    const alone = parallel.lines[0]?.overall.medianSeconds ?? null;
    const most = parallel.lines.slice(1).findLast((line) => line.overall.medianSeconds !== null);
    const crowded = most?.overall.medianSeconds ?? null;
    const conclusion =
        alone === null || crowded === null || most === undefined
            ? `${parallel.step} is the slowest step; too few runs to compare it alone and with others at once.`
            : `${parallel.step} takes ${duration(alone)} alone and ${duration(crowded)} with ${most.level} runs at once.`;
    const chart = lineChart(
        `${parallel.step}, median by day, one line per number of runs at once`,
        parallel.lines.map((line) => ({ label: `${line.level} at once`, points: line.points })),
        day,
    );
    return question(
        "parallel",
        5,
        "Runs at once",
        conclusion,
        `${rows(parallel.lines.map((line) => row(`${escapeHtml(line.level)} at once`, [median(line.overall)])))}${chart}`,
    );
}

function flakyPart(data: DashboardData): string {
    const { flaky } = data;
    if (flaky.tests.length === 0) {
        const conclusion =
            flaky.pairs === 0
                ? "No data: no commit has two full runs of the gate yet."
                : `No flaky test in ${plural(flaky.pairs, "commit")} with two or more full runs.`;
        return question("flaky", 6, "Flaky tests", conclusion, "");
    }
    return question(
        "flaky",
        6,
        "Flaky tests",
        `${plural(flaky.tests.length, "test")} failed and passed on the same commit.`,
        rows(flaky.tests.map((test) => row(escapeHtml(test.test), [escapeHtml(test.step), plural(test.commits, "commit")]))),
    );
}

export function renderDashboard(data: DashboardData): string {
    const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>suwgate · ${escapeHtml(data.name)}</title><style>${STYLE}</style>`;
    const header = `<header><h1>suwgate · ${escapeHtml(data.name)}</h1><p class="sub">Where shipping loses time and what to change · last ${data.days} days · ${escapeHtml(sourcesOf(data))} · ${escapeHtml(stamp(data.generated))}</p></header>`;
    const parts = [
        attention(data),
        pullTimePart(data),
        workPart(data),
        roundsPart(data),
        askedPart(data),
        parallelPart(data),
        flakyPart(data),
    ];
    return `<!DOCTYPE html><html lang="en"><head>${head}</head><body><main>${header}${parts.join("")}</main></body></html>`;
}
