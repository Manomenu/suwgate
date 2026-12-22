import { day, escapeHtml } from "./dashboardChart.ts";
import type { DashboardData, SectionId } from "./dashboard.ts";
import { REVIEW_KINDS } from "./reviewKinds.ts";
import { FIT_AFTER, FIT_BEFORE } from "./trend.ts";

const watch = (text: string): string => `<div class="t-w"><span class="t-i">👁</span>${text}</div>`;
const flow = (items: readonly string[]): string =>
    `<div class="t-fl">${items.map((item) => `<span class="t-b">${item}</span>`).join('<span class="t-ar">→</span>')}</div>`;
const map = (pairs: readonly (readonly [string, string])[]): string =>
    `<div class="t-mp">${pairs.map(([from, to]) => `<span>${from}</span><span class="t-ar">→</span><span>${to}</span>`).join("")}</div>`;
const chips = (items: readonly string[]): string =>
    `<div class="t-ch">${items.map((item) => `<span class="t-k">${item}</span>`).join("")}</div>`;
const small = (text: string): string => `<div class="t-s">${text}</div>`;
const counts = (items: readonly string[]): string => `<div class="t-q">counts</div>${flow(items)}`;
const grows = (pairs: readonly (readonly [string, string])[]): string => `<div class="t-q">when it grows</div>${map(pairs)}`;

export function info(parts: readonly string[]): string {
    return `<span class="info" tabindex="0" aria-label="what this means">ⓘ<span class="tip">${parts.map((part) => `<div class="t-r">${part}</div>`).join("")}</span></span>`;
}

function legend(data: DashboardData): string[] {
    const garden = data.gardens.at(-1);
    const since = garden === undefined ? "change since the first measurements" : `change since the garden of ${day(garden.at)}`;
    const first = data.cost.pulls[0];
    const record =
        first === undefined
            ? "no pull request measured yet"
            : `from the first record, ${day(first.mergedAt)} (${data.cost.pulls.length} PRs)`;
    return [
        `${chips(['<span class="worse">▲ 37%</span> time or size', '<span class="worse">▲ 6 pp</span> share', '<span class="worse">+1</span> count'])}${small(`${since} · red worse, green better`)}`,
        `<div class="t-w"><span class="t-i">≈</span>trend: does it grow faster than it used to?</div>${small("the line draws the number under the same header · click it for its chart")}<div class="t-lg"><span class="lg-band"></span>trend up to the last garden, with 8 of 10 points inside</div><div class="t-lg"><span class="lg-dash"></span>the trend carried on to now</div><div class="t-lg"><span class="lg-thick"></span>the number: for a pull request, over the last 5 up to that day</div><div class="t-lg"><span class="lg-dot"></span>red or green only off the band · red brings ⚠</div>${chips([`≥ ${FIT_BEFORE} PRs before the garden`, `≥ ${FIT_AFTER} PRs after`])}${small("fewer: a dashed line with the count, no colour, no ⚠ · a chance break-out stays under 1 in 100")}${small(`trend = median slope of every pair of points before the garden · ${escapeHtml(record)}`)}`,
    ];
}

const RECORDED_BY_RUNS = "suwgate check, ship and step, and the hooks";
const RECORDED_BY_TIMING = "the suwgate plugin's timing hook, which writes the branch of every turn";

function noData(text: string): string {
    return small(`no data yet? recorded by ${text}`);
}

function sizes(data: DashboardData): string {
    const found = data.cost.sizes;
    if (found === null) return small("sizes come once 5 pull requests have their lines of product code");
    return `${chips([`small ≤ ${found.small} lines`, `medium ${found.small + 1}–${found.medium}`, `large &gt; ${found.medium}`])}${small(`changed lines of product code · thirds of all ${found.measured} PRs that have them`)}`;
}

function fewer(data: DashboardData): string {
    if (data.cost.fewer.length === 0) return "";
    return small(
        `fewer than 5 PRs in the period: ${data.cost.fewer.map((row) => escapeHtml(`${row.kind}${row.size === null ? "" : ` · ${row.size}`} (${row.pulls})`)).join(", ")}`,
    );
}

export function sectionInfo(id: SectionId, data: DashboardData): string[] {
    const shared = legend(data);
    switch (id) {
        case "cost":
            return [
                watch("is a pull request of the same kind getting dearer?"),
                counts(["agent work", "from the first gate run on its branch to the merge", "without waiting for you"]),
                sizes(data),
                map([
                    ["new criterion", "new feature"],
                    ["changed criterion", "behaviour change"],
                    ["fix/ branch, “fix:” title, “bug fix” in its description, or a test red before", "bug fix"],
                    ["no product code", "no code"],
                    ["anything else", "refactor"],
                ]),
                fewer(data),
                small("a turn with no recorded end counts up to where the agent last wrote, so your breaks are never work"),
                grows([
                    ["agent work", "question 2: which work grew"],
                    ["rounds", "question 3: why ship ran again"],
                ]),
                small("kind and size only from ship of suwgate 0.40.4 on: an older ship counted the diff from a stale master"),
                noData(`${RECORDED_BY_TIMING}; kind and size by suwgate ship`),
                ...shared,
            ];
        case "work":
            return [
                watch("which work to speed up first?"),
                counts(["minutes of one kind of work on a branch", "median over merged PRs"]),
                small(
                    "the gate: seconds of the ship runs on its branch · CI running: the time its machines worked on the runs of its branch, without the queue for a machine, jobs at once counted once · the rest: the timing hook",
                ),
                grows([
                    ["the gate", "speed up its slowest step"],
                    ["CI running", "the tests or the machines got slower: look at CI's slowest step"],
                    ["the agent's own work", "question 6: does the code tangle?"],
                ]),
                small("waiting for your yes: question 4"),
                noData(`${RECORDED_BY_RUNS}; ${RECORDED_BY_TIMING}`),
                ...shared,
            ];
        case "rounds": {
            const { since, leftOut, withoutReason } = data.rounds;
            return [
                watch("which cause of an extra round to cut?"),
                counts(["extra rounds of one cause", "÷ merged PRs"]),
                ...(since === null
                    ? []
                    : [
                          small(
                              `counted since ${day(since)}, when ship began recording why it runs · ${leftOut} earlier rounds left out · ${withoutReason} later rounds without a reason`,
                          ),
                      ]),
                small(
                    "a round has one cause: the first in this list that was recorded since the round before · with no record of how CI ended, a PR has no value for the red CI rows, not 0",
                ),
                grows([
                    ["red ship", "garden: which step, from --json"],
                    ["red CI, flaky", "Now names the test"],
                    ["red CI", "CI caught what ship missed"],
                    ["review found something", "question 7"],
                    ["your look at the proof", "the spec was unclear"],
                    ["main branch moved", "fewer or shorter branches"],
                    ["other change", "nothing above"],
                ]),
                noData("suwgate ship"),
                ...shared,
            ];
        }
        case "asked":
            return [
                watch("how often does an agent stop for your yes? · ideal 0"),
                counts(["in the period", "every stop of one kind, wherever it was recorded"]),
                counts(["per pull request", "stops of one kind on a PR's branch", "÷ merged PRs"]),
                small("fix, from what was recorded at the stop · first match wins"),
                map([
                    ["in your ask rules", "your yes"],
                    ["Claude Code offered a rule", "allow rule · your yes once, garden writes it"],
                    ["2+ commands chained", "split · garden teaches one command at a time"],
                    ["anything else", "your yes"],
                ]),
                ...(data.asked.leftOut === 0 ? [] : [small(`${data.asked.leftOut} stops without the whole record are left out`)]),
                grows([
                    ["your yes", "ask why the agent needs it so often"],
                    ["allow rule or split", "garden"],
                ]),
                noData(RECORDED_BY_TIMING),
                ...shared,
            ];
        case "parallel":
            return [
                watch("how many runs at once pay off?"),
                counts(["time vs alone", "a run's time ÷ the same work alone", "same step, mode and number of tests"]),
                small("at once only on one machine: every cloud session is its own, and a cloud run that does not name it is left out"),
                counts(["work done", "runs at once ÷ time vs alone"]),
                small("2 at once, each 1.13× as long as alone → 2 ÷ 1.13 = 1.8× the work of one run"),
                ...(data.parallel.step !== null
                    ? [
                          map([
                              ["the highest ×", "the best number of agents at once"],
                              ["below 1×", "at once loses: run fewer"],
                          ]),
                      ]
                    : []),
                small("a median needs 5 runs: of the same work alone, and at each number of runs at once"),
                noData(`${RECORDED_BY_RUNS}, with the number of tests of each step`),
            ];
        case "structure":
            return [
                watch("does the code tangle, and where?"),
                counts(["reach of a change", "files one changed file can reach", "÷ all files"]),
                counts(["largest tangle", "files that all depend on each other"]),
                counts([
                    "hidden coupling",
                    "pairs of files changed together in all of master's history up to that day more often than chance (under 1 in 100)",
                    "with no dependency between them; the commit that creates a file is not a change of it",
                ]),
                grows([["any of the three", "garden untangles first where files change most × reach, from --json"]]),
                small(
                    "the newest master from GitHub, not the files of this folder · one point a day: the code of master at the end of the day, measured when a full gate ran on it, otherwise from git",
                ),
                noData("the full gate on master"),
                ...shared,
            ];
        case "findings":
            return [
                watch("which mistakes do agents make, and do they get past the review?"),
                counts(["mistakes of one kind", "since the last garden"]),
                map([
                    ...REVIEW_KINDS.map((kind) => [escapeHtml(kind.kind), escapeHtml(kind.meaning)] as const),
                    ["left without a change", "a finding the pull request did not fix, with the reason ship wrote: review noise"],
                    ["fixes of fresh code", "a bug fix of code written since the last garden: the mistake reached master"],
                    [
                        "missing from these numbers",
                        "a pull request that does not say what the review found, or that none ran: its mistakes are not counted",
                    ],
                ]),
                grows([
                    ["a kind", "garden makes it impossible: a guard or a fixed one"],
                    ["other", "garden brings you one new kind"],
                    ["review noise", "garden brings you one rule for the reviewer: what not to report"],
                ]),
                noData("the review findings in the description of merged PRs, by suwgate ship"),
                ...shared,
            ];
        case "exceptions":
            return [
                watch("what is left that breaks a rule of the repo, and why? · ideal 0"),
                counts(["each kind", "items garden could not remove"]),
                map([
                    ["workarounds", "a hack in the code: garden removed it and a test failed"],
                    ["guards switched off", "a guard does not check one place, a skipped test or a linter directive"],
                    ["numbers without a reason", "a number in the product no spec or decision explains"],
                    ["promises without a guard", "a promise of a spec that nothing checks yet"],
                ]),
                map([
                    ["yes, at garden", "garden tried to remove it and could not"],
                    ["not changed since the garden", "no change touched it since; garden did not record trying it"],
                    ["not checked yet", "no suwgate-garden.yml: garden never looked, so no count"],
                    ["its code changed", "a change touched it since: garden checks it first"],
                    ["ask you · remove it · back it", "garden cannot decide: you do"],
                    ["waits for", "the guard that would hold the promise"],
                ]),
                grows([["a kind", "garden removes what it can and brings you the rest"]]),
                small("read from the newest master on GitHub, not from the files of this folder"),
                noData("/suwgate:garden in suwgate-garden.yml, and the skipped guards and tests in the code"),
                ...shared,
            ];
        case "garden":
            return [
                watch("what will garden take on next, and how close is it?"),
                counts([
                    "sum",
                    "each PR since the last garden adds its agent work ÷ the usual work of its kind and size where it ran, − 1",
                    "a cheaper PR takes away",
                ]),
                counts(["threshold", "what the last garden cost, in the same PRs"]),
                small(
                    "a last garden with a PR that has no work record or no usual work to compare is not measured, and counts as 1 PR · no reference: fewer than 5 PRs of the same kind to compare with, so the PR adds nothing",
                ),
                small("like renting skis until the rent paid equals the price: never more than twice the best possible"),
                grows([["sum reaches the threshold", "garden starts by itself in the next agent session"]]),
            ];
    }
}

export function panelInfo(): string[] {
    return [
        watch("what to do before anything else"),
        map([
            ["Now", "it blocks or misleads every run until fixed"],
            ["Keep in mind", "garden pays off, or something was left behind"],
            [
                "flaky",
                "a test both passed and failed on the same commit and machine, until its passes since its last failure cannot be luck or a merged bug fix changed its file",
            ],
            ["machine", "a test failed twice or more on one machine and passed twice or more on another, on the same commit"],
            ["unseen", "a merged pull request with no record of agent work: the garden sum misses it"],
            [
                "uncounted",
                "a merged pull request with agent work but no recorded ship: its kind is unknown, so the garden sum leaves it out",
            ],
            ["silent", "merged pull requests that do not say what the review found, or that none ran: question 7 misses them"],
            ["older suwgate", "this page follows older rules than the suwgate of master: update this folder"],
            ["flaky CI run", "a red CI run with no test named whose commit went green on a later run"],
            ["broken", "5 or more tests of one step failed at once: one shared cause"],
            ["waiting", "an open pull request with a PR proof and green CI waits for your yes"],
            ["leftover", "a branch or worktree of a merged pull request, or a branch with commits and no pull request"],
        ]),
        small("nothing here = nothing to do"),
    ];
}

export const PARTS = [
    {
        name: "Speed",
        question: "Is shipping getting more expensive, and where does it lose time?",
        sections: ["cost", "work", "rounds", "asked", "parallel"],
    },
    {
        name: "Quality",
        question: "Does the repo stay healthy while agents change it fast?",
        sections: ["structure", "findings", "exceptions", "garden"],
    },
] as const satisfies readonly { name: string; question: string; sections: readonly SectionId[] }[];

export function partInfo(question: string): string {
    return info([watch(question)]);
}

export function headerInfo(data: DashboardData, sources: readonly string[], stamp: string): string {
    return info([
        watch("where shipping loses time"),
        chips([`last ${data.days} days`, `generated ${escapeHtml(stamp)}`, ...sources.map(escapeHtml)]),
    ]);
}
