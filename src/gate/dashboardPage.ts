import type { TrendPoint } from "./breakdown.ts";
import type { DashboardData } from "./dashboard.ts";

const LIST_LIMIT = 5;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const RECORDING_COMMANDS = "suwgate check, suwgate ship, suwgate step, the Stop hook and the pre-commit hook";

const STYLE = `
:root{--bg:#fafafa;--surface:#fff;--text:#1d1d1f;--muted:#6b6b70;--line:#e2e2e6;--spark:#8a8a90;--holds:#1a7f37;--broken:#cf222e;--unchecked:#9a6700}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#121214;--surface:#1a1a1d;--text:#e8e8ea;--muted:#9a9aa0;--line:#2c2c31;--spark:#7a7a82;--holds:#3fb950;--broken:#ff7b72;--unchecked:#d29922}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:880px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:20px;margin:0}
.sub{color:var(--muted);margin:2px 0 20px}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:12px 16px;margin-bottom:16px}
.panel .headline{font-weight:600;margin:0 0 4px}
details.part{background:var(--surface);border:1px solid var(--line);border-radius:8px;margin-bottom:8px;position:relative}
.tip{display:none;position:absolute;left:12px;top:calc(100% - 4px);z-index:3;max-width:520px;padding:8px 12px;background:var(--text);color:var(--bg);border-radius:6px;font-size:13px;line-height:1.4;font-weight:400;white-space:normal}
details.part:not([open])>summary:hover .tip,details.part:not([open])>summary:focus-visible .tip{display:block}
.about{color:var(--muted);font-size:13px;margin:0 0 8px}
details.part>summary{display:flex;gap:12px;align-items:baseline;padding:10px 16px;cursor:pointer;list-style:none}
details.part>summary::-webkit-details-marker{display:none}
details.part>summary::after{content:"+";margin-left:auto;color:var(--muted);padding-left:12px}
details.part[open]>summary::after{content:"-"}
.part-title{font-weight:600;white-space:nowrap}
.conclusion{color:var(--muted);text-align:right;margin-left:auto;min-width:0}
.body{padding:4px 16px 14px;border-top:1px solid var(--line)}
.body h3{font-size:13px;color:var(--muted);font-weight:600;margin:14px 0 4px;text-transform:uppercase;letter-spacing:.04em}
ul.rows{list-style:none;margin:0;padding:0}
.row{display:flex;gap:16px;justify-content:space-between;align-items:baseline;padding:5px 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}
.row .name{min-width:0;overflow-wrap:anywhere}
.row .nums{display:flex;gap:14px;align-items:center;justify-content:flex-end;text-align:right;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.row .note{display:block;color:var(--muted);font-size:13px}
.mark{font-size:12px;font-weight:600;white-space:nowrap}
.mark.holds{color:var(--holds)}
.mark.broken{color:var(--broken)}
.mark.unchecked{color:var(--unchecked)}
.spark{width:64px;height:18px;vertical-align:middle}
.spark polyline{fill:none;stroke:var(--spark);stroke-width:1.5}
details.more>summary{cursor:pointer;color:var(--muted);padding:5px 0;font-size:13px}
a{color:inherit}
.live{color:var(--muted);border:1px solid var(--line);border-radius:4px;padding:0 5px;font-size:12px}
#live-note{color:var(--muted)}
.empty{color:var(--muted);margin:8px 0}
code{font:13px ui-monospace,Menlo,Consolas,monospace}
`;

function escapeHtml(value: string | number): string {
    return String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function day(iso: string): string {
    const date = new Date(iso);
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()] ?? ""}`;
}

function stamp(date: Date): string {
    const time = date.toISOString();
    return `${day(time)} ${date.getUTCFullYear()} ${time.slice(11, 16)} UTC`;
}

function seconds(value: number | null): string {
    return value === null ? "-" : `${value} s`;
}

function percent(value: number | null): string {
    return value === null ? "-" : `${value}%`;
}

function plural(count: number, one: string, many = `${one}s`): string {
    return `${count} ${count === 1 ? one : many}`;
}

function mark(state: "holds" | "broken" | "unchecked", label: string): string {
    return `<span class="mark ${state}">${escapeHtml(label)}</span>`;
}

function row(name: string, numbers: readonly string[] = [], note = ""): string {
    const noteHtml = note === "" ? "" : `<span class="note">${note}</span>`;
    return `<li class="row"><span class="name">${name}${noteHtml}</span><span class="nums">${numbers.map((value) => `<span>${value}</span>`).join("")}</span></li>`;
}

function list(rows: readonly string[], noun: string): string {
    if (rows.length === 0) return "";
    const shown = rows.slice(0, LIST_LIMIT);
    const rest = rows.slice(LIST_LIMIT);
    const more =
        rest.length === 0
            ? ""
            : `<details class="more"><summary>show ${rest.length} more ${escapeHtml(noun)}</summary><ul class="rows">${rest.join("")}</ul></details>`;
    return `<ul class="rows">${shown.join("")}</ul>${more}`;
}

function sparkline(values: readonly number[]): string {
    const low = Math.min(...values);
    const high = Math.max(...values);
    const points = values
        .map((value, index) => {
            const x = values.length === 1 ? 32 : (index / (values.length - 1)) * 64;
            const y = high === low ? 9 : 16 - ((value - low) / (high - low)) * 14;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ");
    return `<svg class="spark" viewBox="0 0 64 18" role="img" aria-label="trend over the period"><polyline points="${points}"/></svg>`;
}

function metric(name: string, point: TrendPoint, show: (value: number | null) => string): string {
    return row(escapeHtml(name), [
        sparkline(point.buckets),
        `<strong>${escapeHtml(show(point.now))}</strong>`,
        `was ${escapeHtml(show(point.before))}`,
    ]);
}

function keyed(prefix: string, html: string): string {
    let index = 0;
    return html.replace(/<details class="more">/g, () => `<details class="more" data-key="${prefix}-${index++}">`);
}

export const ABOUT: Record<string, string> = {
    wall: "Can the gate be bypassed? The protection of the main branch on GitHub and the hooks of this checkout. When every check holds, nothing reaches the main branch without a pull request whose gate passed.",
    runs: "How often is the gate red, and how long does it take? Every run of the gate recorded on this machine and read from CI, where alone the full gate runs, beside the previous period.",
    broken: "What stopped the gate, when and how often? Each guard and step that turned a run red, the newest first, with its branches.",
    branches: "Where does it break? Each branch with its runs, its red runs and the cause of the last red one.",
    have: "What guards this repository? The steps of the gate, the guards with their sets, the exceptions with their reasons, and the hooks.",
    criteria: "Does every promise of a spec have a test? Each acceptance criterion with the test files that name it.",
    suwagent: "How is the agent set up? The installed suwagent plugin: its skills, its hooks and its agents.",
    cleaning: "When did the cleaning last run, and what did it find? The trace /suwgate:garden leaves. Information only.",
    timing: "Which step of shipping takes the longest? Each agent, skill and shipping step the suwgate plugin's hooks saw, nested under the agent or skill it ran in, with that one's own work. The waiting for a person is apart and never inside a step.",
};

function part(slug: string, number: number, title: string, conclusion: string, body: string): string {
    const about = escapeHtml(ABOUT[slug] ?? "");
    return `<details class="part" id="part-${slug}"><summary><span class="part-title">${number}. ${escapeHtml(title)}</span><span class="tip" role="tooltip">${about}</span><span class="conclusion">${escapeHtml(conclusion)}</span></summary><div class="body"><p class="about">${about}</p>${keyed(slug, body)}</div></details>`;
}

function sentence(text: string): string {
    return `<p class="empty">${escapeHtml(text)}</p>`;
}

function noRuns(days: number): string {
    return sentence(`No runs recorded in the last ${days} days. Commands that record a run: ${RECORDING_COMMANDS}.`);
}

function attention(data: DashboardData): string {
    const count = data.attention.length;
    const headline = count === 0 ? "Nothing needs you" : `${plural(count, "thing")} ${count === 1 ? "needs" : "need"} you`;
    const rows = data.attention.map((item) => {
        const label = mark("broken", item.kind === "have" ? "hook" : item.kind);
        return row(`${label} ${escapeHtml(item.text)}`, [escapeHtml(item.detail), `<a href="#part-${item.kind}">details</a>`]);
    });
    return `<section class="panel"><p class="headline">${escapeHtml(headline)}</p>${keyed("attention", list(rows, "items"))}</section>`;
}

function wallPart(data: DashboardData): string {
    const broken = data.wall.filter((check) => check.state === "broken").length;
    const unchecked = data.wall.filter((check) => check.state === "unchecked").length;
    const conclusion =
        broken > 0
            ? `${broken} of ${data.wall.length} checks broken`
            : unchecked > 0
              ? `${unchecked} of ${data.wall.length} checks not checked`
              : `all ${data.wall.length} checks hold`;
    const labels = { holds: "holds", broken: "broken", unchecked: "not checked" };
    const rows = data.wall.map((check) => row(escapeHtml(check.name), [mark(check.state, labels[check.state])], escapeHtml(check.detail)));
    return part("wall", 1, "The wall", conclusion, `${sentence(`Checked ${stamp(data.wallCheckedAt)}`)}${list(rows, "checks")}`);
}

function runsPart(data: DashboardData): string {
    const { stats, trends } = data;
    if (stats.runs === 0) return part("runs", 2, "Runs", "no runs recorded", noRuns(data.days));
    const conclusion = `${plural(stats.runs, "run")} · ${percent(trends.redShare.now)} red (was ${percent(trends.redShare.before)}) · median ${seconds(trends.quickMedian.now)} (was ${seconds(trends.quickMedian.before)})`;
    const modes = Object.entries(stats.modes).map(([mode, own]) =>
        row(escapeHtml(mode), [plural(own.runs, "run"), `${own.red} red (${Math.round((own.red / own.runs) * 100)}%)`]),
    );
    const metrics = [
        metric("Red share", trends.redShare, percent),
        metric("Quick gate, median", trends.quickMedian, seconds),
        metric("Over the budget", trends.overBudget, (value) => String(value ?? 0)),
        ...(stats.quick === null ? [] : [row("Slowest quick run", [seconds(stats.quick.slowestSeconds)])]),
    ];
    const steps = stats.slowestSteps.map((step) => row(escapeHtml(step.id), [seconds(step.medianSeconds)]));
    const perDay = data.perDay.map((own) => row(escapeHtml(day(`${own.day}T00:00:00Z`)), [plural(own.runs, "run"), `${own.red} red`]));
    return part(
        "runs",
        2,
        "Runs",
        conclusion,
        `<h3>Per mode</h3>${list(modes, "modes")}<h3>Against the previous period</h3>${list(metrics, "metrics")}<h3>Slowest steps (median)</h3>${list(steps, "steps")}<h3>Runs per day</h3>${list(perDay, "days")}`,
    );
}

function inCi(count: number): string {
    return count === 0 ? "" : ` (${count} in CI)`;
}

function sourcesOf(ci: DashboardData["ci"]): string {
    const upTo = ci.syncedTo === null ? "" : ` up to ${escapeHtml(stamp(new Date(ci.syncedTo)))}`;
    if (ci.state === "off") return "this machine";
    if (ci.state === "syncing") return `this machine and CI${upTo} · reading CI now`;
    if (ci.state === "unavailable") return `this machine${upTo === "" ? "" : ` and CI${upTo}`} · CI not read: ${escapeHtml(ci.reason)}`;
    return ci.syncedTo === null ? "this machine and CI · no run of CI recorded yet" : `this machine and CI${upTo}`;
}

function brokenPart(data: DashboardData): string {
    if (data.stats.runs === 0) return part("broken", 3, "Broken", "no runs recorded", noRuns(data.days));
    if (data.stopped.length === 0)
        return part("broken", 3, "Broken", "nothing stopped the gate", sentence("No guard or step stopped the gate in this period."));
    const guards = data.stopped.filter((stopper) => stopper.kind === "guard").length;
    const steps = data.stopped.length - guards;
    const conclusion = [guards > 0 ? plural(guards, "guard") : "", steps > 0 ? plural(steps, "step") : ""]
        .filter((text) => text !== "")
        .join(", ");
    const rows = data.stopped.map((stopper) =>
        row(
            `${escapeHtml(stopper.id)} <span class="note">${stopper.kind}</span>`,
            [`${plural(stopper.runs, "run")}${inCi(stopper.ci)}`, `last ${escapeHtml(day(stopper.last))}`],
            `on ${stopper.branches.map(escapeHtml).join(", ")}`,
        ),
    );
    return part("broken", 3, "Broken", `${conclusion}, last ${day(data.stopped[0]?.last ?? "")}`, list(rows, "items"));
}

function branchesPart(data: DashboardData): string {
    if (data.stats.runs === 0) return part("branches", 4, "Branches", "no runs recorded", noRuns(data.days));
    const red = data.branches.filter((branch) => branch.red > 0).length;
    const conclusion = `${plural(data.branches.length, "branch", "branches")}, ${red} with red runs`;
    const rows = data.branches.map((branch) =>
        row(
            escapeHtml(branch.branch),
            [
                `${plural(branch.runs, "run")}${inCi(branch.ci)}`,
                `${branch.red} red`,
                branch.lastRed === null ? "-" : `last red ${escapeHtml(day(branch.lastRed.at))}`,
            ],
            branch.lastRed === null ? "" : `last red: ${escapeHtml(branch.lastRed.cause)}`,
        ),
    );
    return part("branches", 4, "Branches", conclusion, list(rows, "branches"));
}

function havePart(data: DashboardData): string {
    const active = data.guards.filter((guard) => guard.state === "active").length;
    const wired = data.hooks.filter((hook) => hook.wired).length;
    const guardCount =
        active === data.guards.length ? plural(active, "guard") : `${active} of ${plural(data.guards.length, "guard")} active`;
    const hookCount = wired === data.hooks.length ? plural(wired, "hook") : `${wired} of ${plural(data.hooks.length, "hook")} wired`;
    const conclusion = `${guardCount} · ${plural(data.exceptions.length, "exception")} · ${hookCount}`;
    const steps = data.steps.map((step) =>
        row(
            escapeHtml(step.id),
            [step.skipped === undefined ? "" : "skipped"],
            escapeHtml(step.skipped === undefined ? step.title : `${step.title}: ${step.skipped}`),
        ),
    );
    const guards = data.guards.map((guard) =>
        row(
            escapeHtml(guard.id),
            [escapeHtml(guard.set), escapeHtml(guard.state)],
            guard.skipReason === "" ? "" : escapeHtml(guard.skipReason),
        ),
    );
    const exceptions = data.exceptions.map((exception) =>
        row(
            `${escapeHtml(exception.guard)} <span class="note">${escapeHtml(exception.target)}</span>`,
            [
                exception.covered === null
                    ? "no run yet"
                    : `${plural(exception.covered, "finding")} in the latest run${exception.sharedBy > 1 ? " of the guard" : ""}`,
            ],
            escapeHtml(exception.reason),
        ),
    );
    const hooks = data.hooks.map((hook) =>
        row(escapeHtml(hook.id), [escapeHtml(hook.where), hook.wired ? mark("holds", "wired") : mark("broken", "not wired")]),
    );
    const quiet =
        data.stats.runs === 0
            ? ""
            : `<h3>Guards with no finding in ${data.days} days</h3>${
                  data.stats.quiet.length === 0
                      ? sentence("None.")
                      : list(
                            data.stats.quiet.map((id) => row(escapeHtml(id))),
                            "guards",
                        )
              }`;
    return part(
        "have",
        5,
        "What we have",
        conclusion,
        `<h3>Steps</h3>${list(steps, "steps")}<h3>Guards</h3>${list(guards, "guards")}<h3>Exceptions</h3>${exceptions.length === 0 ? sentence("None.") : list(exceptions, "exceptions")}<h3>Hooks</h3>${list(hooks, "hooks")}${quiet}`,
    );
}

function criteriaPart(data: DashboardData): string {
    if (data.criteria === null) return part("criteria", 6, "Criteria", "no specs", sentence("No specification in the specs folder."));
    const unnamed = data.criteria.filter((criterion) => criterion.tests.length === 0).length;
    const conclusion = `${plural(data.criteria.length, "criterion", "criteria")} · ${unnamed === 0 ? "all with a test" : `${unnamed} without a test`}`;
    const rows = data.criteria.map((criterion) =>
        row(
            escapeHtml(criterion.id),
            [criterion.tests.length === 0 ? mark("broken", "no test") : mark("holds", plural(criterion.tests.length, "test"))],
            criterion.tests.map((test) => `${escapeHtml(test.file)} (${escapeHtml(test.kind)})`).join("<br>"),
        ),
    );
    return part("criteria", 6, "Criteria", conclusion, list(rows, "criteria"));
}

function suwagentPart(data: DashboardData): string {
    const { plugin } = data;
    if (plugin === null)
        return part("suwagent", 7, "Suwagent", "not installed here", sentence("The suwagent plugin is not installed here."));
    const conclusion = `version ${plugin.version} · ${plural(plugin.skills.length, "skill")} · ${plural(plugin.hooks.length, "hook")} · ${plural(plugin.agents.length, "agent")}`;
    const skills = plugin.skills.map((skill) =>
        row(escapeHtml(skill.name), [skill.onlyWhenAsked ? "only when you ask" : "the agent may start it"], escapeHtml(skill.summary)),
    );
    const hooks = plugin.hooks.map((hook) => row(escapeHtml(hook.script), [escapeHtml(hook.event), escapeHtml(hook.matcher)]));
    const agents = plugin.agents.map((agent) => row(escapeHtml(agent.name), [escapeHtml(agent.tools)], escapeHtml(agent.description)));
    const hookNote = plugin.hookDescription === "" ? "" : sentence(plugin.hookDescription);
    return part(
        "suwagent",
        7,
        "Suwagent",
        conclusion,
        `<h3>Skills</h3>${list(skills, "skills")}<h3>Hooks</h3>${hookNote}${list(hooks, "hooks")}<h3>Agents</h3>${list(agents, "agents")}`,
    );
}

function cleaningPart(data: DashboardData): string {
    if (data.garden === null)
        return part("cleaning", 8, "Cleaning", "has not run here yet", sentence("The cleaning has not run here yet."));
    const kinds = Object.entries(data.garden.found);
    const total = kinds.reduce((sum, [, count]) => sum + count, 0);
    const rows = kinds.map(([kind, count]) => row(escapeHtml(kind), [String(count)]));
    return part(
        "cleaning",
        8,
        "Cleaning",
        `last run ${day(data.garden.at)} · ${plural(total, "item")} found`,
        `${sentence(`Last run ${day(data.garden.at)} on ${data.garden.branch}.`)}${list(rows, "kinds")}`,
    );
}

function duration(ms: number): string {
    const total = Math.round(ms / 1000);
    if (total < 60) return `${total}s`;
    const minutes = Math.floor(total / 60);
    if (minutes < 60) return `${minutes}m ${String(total % 60).padStart(2, "0")}s`;
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function timingPart(data: DashboardData): string {
    const { work, workMs, waiting, background } = data.timing;
    const unmeasured = Object.entries(background);
    if (work.length === 0 && waiting.turn.times === 0 && waiting.permission.times === 0 && unmeasured.length === 0)
        return part(
            "timing",
            9,
            "Shipping time",
            "nothing recorded yet",
            sentence("Nothing recorded yet: the suwgate plugin's hooks record while Claude Code works in this repository."),
        );
    const share = (ms: number): string => (workMs === 0 ? "-" : `${Math.round((100 * ms) / workMs)}%`);
    const rows = work.map((item) =>
        row(`<span style="padding-inline-start:${(item.path.length - 1) * 1.25}em">${escapeHtml(item.path.at(-1) ?? "")}</span>`, [
            plural(item.times, "time"),
            duration(item.totalMs),
            `median ${duration(item.medianMs)}`,
            share(item.totalMs),
        ]),
    );
    const waits = [
        row("Permission prompts", [plural(waiting.permission.times, "time"), duration(waiting.permission.totalMs)]),
        row("Between turns", [plural(waiting.turn.times, "time"), duration(waiting.turn.totalMs)]),
    ];
    const notMeasured = unmeasured.map(([step, count]) => row(escapeHtml(step), [plural(count, "time")]));
    const top = work.find((item) => item.path.length === 1 && item.path[0] !== undefined);
    const conclusion =
        top === undefined
            ? `${duration(workMs)} of work`
            : `${duration(workMs)} of work · the most: ${top.path[0] ?? ""}, ${share(top.totalMs)}`;
    return part(
        "timing",
        9,
        "Shipping time",
        conclusion,
        `<h3>Work, ${duration(workMs)}</h3>${list(rows, "steps")}<h3>Waiting for a person</h3>${list(waits, "waits")}${
            notMeasured.length === 0 ? "" : `<h3>Started in the background, time not measured</h3>${list(notMeasured, "steps")}`
        }`,
    );
}

const LIVE_SCRIPT = `
(function () {
  var last = document.body.dataset.version;
  function openKeys(root) {
    return Array.prototype.filter.call(root.querySelectorAll("details"), function (d) { return d.open; }).map(function (d) {
      return d.id ? "#" + d.id : "[data-key='" + d.dataset.key + "']";
    });
  }
  function refresh(text) {
    var root = document.getElementById("live-root");
    var fresh = new DOMParser().parseFromString(text, "text/html").getElementById("live-root");
    if (!root || !fresh) { return; }
    var keys = openKeys(root);
    var y = window.scrollY;
    root.innerHTML = fresh.innerHTML;
    keys.forEach(function (key) { var d = root.querySelector(key); if (d) { d.open = true; } });
    window.scrollTo(0, y);
  }
  function say(text) { var note = document.getElementById("live-note"); if (note) { note.textContent = text; } }
  function ok(response) { if (!response.ok) { throw new Error("status"); } return response.text(); }
  function tick() {
    fetch("/version", { cache: "no-store" }).then(ok).then(function (version) {
      if (version === last) { say(""); return; }
      return fetch("/", { cache: "no-store" }).then(ok).then(function (text) { refresh(text); last = version; say(""); });
    }).catch(function () { say("not live: the server stopped"); });
  }
  setInterval(tick, 3000);
})();
`;

export function renderDashboard(data: DashboardData): string {
    const title = `suwgate · ${data.name}`;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body data-version="">
<main id="live-root">
<h1>${escapeHtml(title)}</h1>
<p class="sub">last ${data.days} days · ${sourcesOf(data.ci)} · ${escapeHtml(stamp(data.generated))}${data.live ? ' · <span class="live">live</span> <span id="live-note"></span>' : ""}</p>
${attention(data)}
${wallPart(data)}
${runsPart(data)}
${brokenPart(data)}
${branchesPart(data)}
${havePart(data)}
${criteriaPart(data)}
${suwagentPart(data)}
${cleaningPart(data)}
${timingPart(data)}
</main>
${data.live ? `<script>${LIVE_SCRIPT}</script>\n` : ""}</body>
</html>
`;
}
