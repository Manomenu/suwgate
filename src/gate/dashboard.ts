import type { CiView } from "./ciHistory.ts";
import type { CiWait } from "./ciWaits.ts";
import { CHANCE, type Commit } from "./coupling.ts";
import type { PastDay } from "./structureHistory.ts";
import {
    asked,
    cost,
    parallel,
    pullOf,
    rounds,
    sized,
    sizesOf,
    work,
    type Asked,
    type Cost,
    type Frame,
    type MergedPull,
    type Parallel,
    type Pull,
    type Rounds,
    type Sizes,
    type WorkRow,
} from "./dashboardSpeed.ts";
import { gardenSum, gardensOf, isGardenBranch, type GardenSum, type GardenView } from "./dashboardGarden.ts";
import { exceptions, findings, structure, type CodePart, type Exceptions, type Findings, type StructurePart } from "./dashboardQuality.ts";
import type { WorstFile } from "./coupling.ts";
import type { FindingsView, ReviewFinding } from "./findings.ts";
import type { FixedBy } from "./fixedTests.ts";
import type { GateChange } from "./mergedGateChanges.ts";
import { GUARDS_STEP } from "./plan.ts";
import { OTHER_KIND } from "./reviewKinds.ts";
import { environmentOf, type Environment, type RunRecord, type ShipReason } from "./history.ts";
import type { RuleException, RuleExceptions } from "./ruleExceptions.ts";
import type { TimingEvent, WorkKind } from "./timing.ts";
import { MAIN_BRANCHES } from "../git.ts";
import { lastWorkedAt } from "./timing.ts";
import type { Figure } from "./trend.ts";
import {
    brokenItem,
    flakyRuns,
    flakyRunsItem,
    leftoverItems,
    leftovers,
    waitingItem,
    waitingPulls,
    type BranchRef,
    type FlakyRun,
    type Leftover,
    type OpenPull,
    type WaitingPull,
    type Worktree,
} from "./dashboardWaiting.ts";

export type { MergedPull } from "./dashboardSpeed.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const TOGETHER = 2;
const BROKEN = 5;
const REPEATED = 2;

export interface WallCheck {
    name: string;
    state: "holds" | "broken" | "unchecked";
    detail: string;
}

interface PullsView {
    state: "read" | "unavailable" | "off";
    reason: string;
    pulls: readonly MergedPull[];
}

export interface HookRow {
    id: string;
    where: string;
    wired: boolean;
}

export interface DashboardInput {
    name: string;
    days: number;
    now: Date;
    runs: readonly RunRecord[];
    ci: CiView;
    ciWaits: readonly CiWait[];
    pulls: PullsView;
    liveBranches: ReadonlySet<string>;
    wall: readonly WallCheck[];
    hooks: readonly HookRow[];
    events: readonly TimingEvent[];
    askRules: readonly string[];
    findings: FindingsView;
    fresh: (pull: Pull, since: string) => boolean;
    code: readonly CodePart[];
    past: readonly PastDay[];
    commits: readonly Commit[];
    exceptions: RuleExceptions;
    gateChanges: readonly GateChange[];
    open: readonly OpenPull[];
    branches: readonly BranchRef[];
    worktrees: readonly Worktree[];
    fixedBy: FixedBy;
    outdated: Outdated | null;
}

export interface Outdated {
    running: string;
    main: string;
}

type AttentionKind =
    | "outdated"
    | "uncounted"
    | "silent"
    | "wall"
    | "hook"
    | "stuck"
    | "flaky"
    | "machine"
    | "broken"
    | "waiting"
    | "unread"
    | "unseen"
    | "garden"
    | "leftover";

export interface AttentionItem {
    kind: AttentionKind;
    text: string;
    fix: string;
    list?: string[];
}

export interface FlakyTest {
    test: string;
    step: string;
    commits: number;
    error: string | null;
}

export interface RerunTest extends FlakyTest {
    runs: string[];
    lastFailed: string;
    passedSince: number;
    passesNeeded: number;
    fixedBy: number | null;
}

export interface BrokenRun {
    at: string;
    step: string;
    commit: string;
    environment: Environment;
    run: string;
    tests: number;
    error: string | null;
}

interface Breakout {
    question: number;
    section: SectionId;
    row: string;
    column: string;
    figure: Figure;
}

export type SectionId = "cost" | "work" | "rounds" | "asked" | "parallel" | "structure" | "findings" | "exceptions" | "garden";

export interface GardenQueue {
    gateChanges: { pull: number; files: string[]; reason: string | null }[];
    exceptions: RuleException[];
    untangle: WorstFile[];
    noise: ReviewFinding[];
    other: ReviewFinding[];
}

interface GardenDue extends GardenSum {
    due: boolean;
    since: string | null;
    breakouts: number;
    questions: number[];
    queue: GardenQueue;
}

export interface DashboardData {
    name: string;
    days: number;
    generated: Date;
    ci: CiView;
    pulls: Omit<PullsView, "pulls">;
    findingsSource: Omit<FindingsView, "findings" | "since" | "silent">;
    gardens: GardenView[];
    versions: { at: string; version: string }[];
    now: AttentionItem[];
    later: AttentionItem[];
    flaky: RerunTest[];
    machine: FlakyTest[];
    broken: BrokenRun[];
    flakyRuns: FlakyRun[];
    waiting: WaitingPull[];
    leftovers: { merged: Leftover[]; unopened: Leftover[] };
    garden: GardenDue;
    cost: Cost;
    work: WorkRow[];
    rounds: Rounds;
    asked: Asked;
    parallel: Parallel;
    structure: StructurePart[];
    findings: Findings;
    exceptions: Exceptions;
    breakouts: Breakout[];
}

const HOOKS = [
    { id: "guard-edit", where: ".claude/settings.json" },
    { id: "guard-pr", where: ".claude/settings.json" },
    { id: "stop", where: ".claude/settings.json" },
    { id: "pre-commit", where: "core.hooksPath" },
    { id: "pre-push", where: "core.hooksPath" },
];

export function hookRows(read: (file: string) => string | null, hooksPath: string): HookRow[] {
    const settings = read(".claude/settings.json") ?? "";
    return HOOKS.map(({ id, where }) => {
        const file = hooksPath === "" ? null : read(`${hooksPath}/${id}`);
        const wired = where === "core.hooksPath" ? file?.includes(`hook ${id}`) === true : settings.includes(`hook ${id}`);
        return { id, where, wired };
    });
}

const time = (iso: string): number => Date.parse(iso);
const oldestFirst = (a: { at: string }, b: { at: string }): number => time(a.at) - time(b.at);
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

function versionChanges(local: readonly RunRecord[], since: number): { at: string; version: string }[] {
    const changes: { at: string; version: string }[] = [];
    const seen = new Set<string>();
    for (const run of local) {
        if (run.version === undefined || run.version === "" || seen.has(run.version)) continue;
        if (seen.size > 0 && time(run.at) >= since) changes.push({ at: run.at, version: run.version });
        seen.add(run.version);
    }
    return changes;
}

function evidenceOf(runs: readonly RunRecord[], since: number): RunRecord[] {
    return runs
        .filter(
            (run) =>
                time(run.at) >= since &&
                run.commit !== undefined &&
                (run.mode === "full" || run.mode === "ship") &&
                (run.ci || run.clean === true),
        )
        .toSorted(oldestFirst);
}

type Step = RunRecord["steps"][number];

const isBroken = (step: Step): boolean => (step.failed?.length ?? 0) >= BROKEN;

const ranWhole = (run: RunRecord): boolean => run.steps.some((step) => step.id === GUARDS_STEP);

interface Side {
    commit: string;
    environment: Environment;
    failed: number;
    passed: number;
}

interface Outcome {
    at: string;
    commit: string;
    failed: boolean;
}

interface Seen {
    test: string;
    step: string;
    error: string | null;
    failedIn: Set<string>;
    sides: Map<string, Side>;
    outcomes: Outcome[];
}

function seenTests(evidence: readonly RunRecord[]): Seen[] {
    const names = new Map<string, Set<string>>();
    for (const run of evidence)
        for (const step of run.steps.filter((one) => !isBroken(one)))
            for (const test of step.failed ?? []) names.set(step.id, (names.get(step.id) ?? new Set()).add(test));
    const seen = new Map<string, Seen>();
    for (const run of evidence)
        for (const step of run.steps) {
            const failed = step.failed ?? [];
            if (isBroken(step) || step.verdict === "skip" || (step.verdict === "fail" && failed.length === 0)) continue;
            for (const test of names.get(step.id) ?? []) {
                const key = `${step.id}\n${test}`;
                const own = seen.get(key) ?? {
                    test,
                    step: step.id,
                    error: null,
                    failedIn: new Set<string>(),
                    sides: new Map<string, Side>(),
                    outcomes: [],
                };
                seen.set(key, own);
                const commit = run.commit ?? "";
                const environment = environmentOf(run);
                const side = own.sides.get(`${commit}\n${environment}`) ?? { commit, environment, failed: 0, passed: 0 };
                own.sides.set(`${commit}\n${environment}`, side);
                if (!failed.includes(test)) {
                    if (ranWhole(run)) {
                        side.passed += 1;
                        own.outcomes.push({ at: run.at, commit, failed: false });
                    }
                    continue;
                }
                side.failed += 1;
                own.outcomes.push({ at: run.at, commit, failed: true });
                if ((step.passedOnRerun ?? []).includes(test)) side.passed += 1;
                own.failedIn.add(run.run ?? run.at);
                own.error = step.errors?.[test] ?? own.error;
            }
        }
    return [...seen.values()];
}

const byCommits = (a: FlakyTest, b: FlakyTest): number => b.commits - a.commits || a.test.localeCompare(b.test);

function commitsWhere(own: Seen, holds: (side: Side, sides: readonly Side[]) => boolean): number {
    const sides = [...own.sides.values()];
    return new Set(sides.filter((side) => holds(side, sides)).map((side) => side.commit)).size;
}

function streakOf(own: Seen): Pick<RerunTest, "lastFailed" | "passedSince" | "passesNeeded"> {
    const first = own.outcomes.findIndex((outcome) => outcome.failed);
    const last = own.outcomes.findLastIndex((outcome) => outcome.failed);
    const failing = own.outcomes.slice(first, last + 1);
    const rate = failing.filter((outcome) => outcome.failed).length / failing.length;
    return {
        lastFailed: own.outcomes[last]?.at ?? "",
        passedSince: own.outcomes.length - last - 1,
        passesNeeded: rate === 1 ? 1 : Math.ceil(Math.log(CHANCE) / Math.log(1 - rate)),
    };
}

const provenByPasses = (test: Pick<RerunTest, "passedSince" | "passesNeeded">): boolean => test.passedSince >= test.passesNeeded;

const stillFlaky = (test: RerunTest): boolean => test.fixedBy === null && !provenByPasses(test);

const mixed = (side: Side): boolean => side.failed > 0 && side.passed > 0;

const machineBound = (side: Side, sides: readonly Side[]): boolean =>
    side.failed >= REPEATED &&
    sides.some((other) => other.commit === side.commit && other.environment !== side.environment && other.passed >= REPEATED);

export function classifyTests(
    runs: readonly RunRecord[],
    since: number,
    fixedBy: FixedBy,
): { flaky: RerunTest[]; machine: FlakyTest[]; broken: BrokenRun[] } {
    const evidence = evidenceOf(runs, since);
    const seen = seenTests(evidence);
    const flaky = seen
        .filter((own) => [...own.sides.values()].some(mixed))
        .map((own) => {
            const streak = streakOf(own);
            const failures = own.outcomes.filter((outcome) => outcome.failed);
            return {
                test: own.test,
                step: own.step,
                commits: commitsWhere(own, mixed),
                error: own.error,
                runs: [...own.failedIn].sort(),
                ...streak,
                fixedBy: provenByPasses(streak) ? null : fixedBy(own.test, failures),
            };
        })
        .sort(byCommits);
    const machine = seen
        .filter((own) => ![...own.sides.values()].some(mixed))
        .map((own) => ({ test: own.test, step: own.step, commits: commitsWhere(own, machineBound), error: own.error }))
        .filter((test) => test.commits > 0)
        .sort(byCommits);
    const broken = evidence.flatMap((run) =>
        run.steps.filter(isBroken).map((step) => ({
            at: run.at,
            step: step.id,
            commit: run.commit ?? "",
            environment: environmentOf(run),
            run: run.run ?? run.at,
            tests: step.failed?.length ?? 0,
            error: Object.values(step.errors ?? {})[0] ?? null,
        })),
    );
    return { flaky, machine, broken };
}

function together(flaky: readonly RerunTest[]): RerunTest[][] {
    const groups = new Map<string, RerunTest[]>();
    for (const test of flaky) {
        const key = `${test.step}\n${test.runs.join("\n")}`;
        groups.set(key, [...(groups.get(key) ?? []), test]);
    }
    return [...groups.values()].filter((group) => group.length >= TOGETHER);
}

function stuck(runs: readonly RunRecord[], live: ReadonlySet<string>, workedAt: Readonly<Record<string, number>>): AttentionItem[] {
    return [...live].sort().flatMap((branch) => {
        const newest = runs
            .filter((run) => run.branch === branch && run.mode !== "step")
            .toSorted(oldestFirst)
            .at(-1);
        if (newest?.verdict !== "red" || (workedAt[branch] ?? 0) > time(newest.at)) return [];
        const failed = newest.steps.filter((step) => step.verdict === "fail").map((step) => step.id);
        return [
            {
                kind: "stuck" as const,
                text: `${branch} is red and no agent has worked on it since`,
                fix: `its last run failed on ${failed.length === 0 ? "a guard" : failed.join(", ")}: fix it or delete the branch`,
            },
        ];
    });
}

const named = <T extends FlakyTest>(tests: readonly T[], label: (test: T) => string): string[] =>
    tests.map((test) => (test.error === null ? label(test) : `${label(test)} — ${test.error}`));

const withLastFailed = (test: RerunTest): string => `${test.test} (last failed ${test.lastFailed.slice(0, 10)})`;

const stepsOf = (tests: readonly FlakyTest[]): string => [...new Set(tests.map((test) => test.step))].join(", ");

function flakyItems(all: readonly RerunTest[]): AttentionItem[] {
    const flaky = all.filter(stillFlaky);
    const groups = together(flaky);
    const grouped = new Set(groups.flat());
    const alone = flaky.filter((test) => !grouped.has(test));
    return [
        ...groups.map((group) => ({
            kind: "flaky" as const,
            text: `${plural(group.length, "test")} of ${group[0]?.step ?? ""} failed together in ${(group[0]?.runs.length ?? 0) === 1 ? "one run" : `the same ${String(group[0]?.runs.length ?? 0)} runs`}: one shared cause (the stack, the network or an external service)`,
            fix: "find the shared cause",
            list: named(group, withLastFailed),
        })),
        ...(alone.length === 0
            ? []
            : [
                  {
                      kind: "flaky" as const,
                      text: `${plural(alone.length, "test")} of ${stepsOf(alone)} both passed and failed on the same commit and the same machine`,
                      fix: "make them deterministic",
                      list: named(alone, withLastFailed),
                  },
              ]),
    ];
}

function machineItems(tests: readonly FlakyTest[]): AttentionItem[] {
    if (tests.length === 0) return [];
    return [
        {
            kind: "machine",
            text: `${plural(tests.length, "test")} of ${stepsOf(tests)} failed again and again on one machine and passed again and again on another, on the same commit`,
            fix: "find what differs between the machines",
            list: named(tests, (test) => test.test),
        },
    ];
}

function unseen(merged: readonly MergedPull[], events: readonly TimingEvent[], frame: Frame): AttentionItem[] {
    const recorded = (pull: MergedPull) => events.some((event) => event.branch === pull.branch && time(event.at) <= time(pull.mergedAt));
    const firstRecorded = Math.min(...merged.filter(recorded).map((pull) => time(pull.mergedAt)));
    const from = Math.max(frame.garden === null ? frame.since : time(frame.garden), firstRecorded - 1);
    const blind = merged.filter((pull) => time(pull.mergedAt) > from && !recorded(pull));
    if (blind.length === 0) return [];
    const numbers = blind.map((pull) => pull.number).sort((a, b) => a - b);
    const to = Math.max(...blind.map((pull) => time(pull.mergedAt)));
    const onMain = events.some((event) => event.branch === MAIN_BRANCHES[0] && time(event.at) > from && time(event.at) <= to);
    const period = frame.garden === null ? "in the period" : `since the garden of ${frame.garden.slice(0, 10)}`;
    return [
        {
            kind: "unseen",
            text: `${plural(numbers.length, "pull request")} merged ${period} ${numbers.length === 1 ? "has" : "have"} no record of agent work, here or on suwgate-history, so the garden sum does not see ${numbers.length === 1 ? "it" : "them"}`,
            fix: onMain
                ? `the agent work of that time was recorded under ${MAIN_BRANCHES[0]}, the branch of the folder its session started in, not of the worktree it worked in; the timing hook now records the worktree's branch, so pull requests made from now on are seen, and these stay unseen until the next garden`
                : "no agent work was recorded here in that time: run the suwgate plugin's hooks where pull requests are made; a Claude Code cloud session sends its records to suwgate-history",
            list: numbers.map((number) => `#${number}`),
        },
    ];
}

function uncounted(merged: readonly MergedPull[], pulls: readonly Pull[], events: readonly TimingEvent[], frame: Frame): AttentionItem[] {
    const kinds = pulls.filter((pull) => pull.kind !== null);
    const [first] = kinds;
    if (first === undefined) return [];
    const from = Math.max(frame.since, frame.garden === null ? 0 : time(frame.garden), time(first.mergedAt));
    const counted = new Set(kinds.filter((pull) => pull.workMs !== null).map((pull) => pull.number));
    const missed = merged
        .filter((pull) => time(pull.mergedAt) > from && !isGardenBranch(pull.branch) && !counted.has(pull.number))
        .filter((pull) => events.some((event) => event.branch === pull.branch && time(event.at) <= time(pull.mergedAt)))
        .map((pull) => `#${pull.number}`);
    if (missed.length === 0) return [];
    return [
        {
            kind: "uncounted",
            text: `${plural(missed.length, "merged pull request")} ${missed.length === 1 ? "has" : "have"} agent work but no recorded ship, so the kind of the change is unknown and the garden sum leaves ${missed.length === 1 ? "it" : "them"} out`,
            fix: "take a change to its pull request through /suwgate:ship: only suwgate ship records the kind",
            list: missed,
        },
    ];
}

function silentItem(silent: FindingsView["silent"], merged: readonly MergedPull[], frame: Frame): AttentionItem[] {
    const from = Math.max(frame.since, frame.garden === null ? 0 : time(frame.garden));
    const missing = silent.filter((pull) => time(pull.at) > from);
    if (missing.length === 0) return [];
    const all = merged.filter((pull) => time(pull.mergedAt) > from).length;
    return [
        {
            kind: "silent",
            text: `${missing.length} of ${plural(all, "merged pull request")} ${missing.length === 1 ? "does" : "do"} not say what the review found, so the mistakes of question 7 are too low`,
            fix: "take a change to its pull request through /suwgate:ship: it writes ## Review findings into the description, also when nothing was found or no review ran",
            list: missing.map((pull) => `#${pull.number}`),
        },
    ];
}

function outdatedItem(outdated: Outdated | null): AttentionItem[] {
    if (outdated === null) return [];
    return [
        {
            kind: "outdated",
            text: `this page was counted by suwgate ${outdated.running}, but master uses ${outdated.main}: its numbers follow the older rules`,
            fix: "bring this checkout to master, install its packages and run the dashboard again",
        },
    ];
}

function unread(name: string, state: string, reason: string, upTo: string | null): AttentionItem[] {
    if (state !== "unavailable") return [];
    return [
        {
            kind: "unread",
            text: `${name} were not read: ${reason}`,
            fix:
                upTo === null
                    ? "log in with gh and run the dashboard again"
                    : `the data reaches ${upTo.slice(0, 10)}: log in with gh and run the dashboard again`,
        },
    ];
}

export interface AttentionInput {
    runs: readonly RunRecord[];
    liveBranches: ReadonlySet<string>;
    wall: readonly WallCheck[];
    hooks: readonly HookRow[];
    flaky: readonly RerunTest[];
    machine: readonly FlakyTest[];
    workedAt: Readonly<Record<string, number>>;
}

export function attentionOf(input: AttentionInput): AttentionItem[] {
    const live = input.runs.filter((run) => input.liveBranches.has(run.branch));
    const unchecked = input.wall.find((check) => check.state === "unchecked");
    return [
        ...input.wall
            .filter((check) => check.state === "broken")
            .map((check): AttentionItem => ({ kind: "wall", text: `${check.name} is not in place`, fix: check.detail })),
        ...(unchecked === undefined ? [] : [{ kind: "wall" as const, text: "the wall was not checked", fix: unchecked.detail }]),
        ...input.hooks
            .filter((hook) => !hook.wired)
            .map((hook): AttentionItem => ({ kind: "hook", text: `the ${hook.id} hook is not wired`, fix: `wire it in ${hook.where}` })),
        ...stuck(live, input.liveBranches, input.workedAt),
        ...flakyItems(input.flaky),
        ...machineItems(input.machine),
    ];
}

function stillLive(input: DashboardInput): Set<string> {
    return new Set(
        [...input.liveBranches].filter((branch) => {
            const merged = input.pulls.pulls.filter((pull) => pull.branch === branch).map((pull) => time(pull.mergedAt));
            if (merged.length === 0) return true;
            const lastMerge = Math.max(...merged);
            return input.runs.some((run) => run.branch === branch && time(run.at) > lastMerge);
        }),
    );
}

const QUESTION: Readonly<Record<SectionId, number>> = {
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

export const WORK_LABEL: Record<WorkKind, string> = {
    gate: "the gate",
    ci: "waiting for CI",
    review: "the review",
    "pull request and proof": "the pull request and its proof",
    "commit and push": "commit and push",
    "own work": "the agent's own work",
};

export const REASON_LABEL: Record<ShipReason, string> = {
    first: "first round of the branch",
    main: "after merging the main branch",
    ship: "after a red ship",
    review: "after the review",
    proof: "after your look at the proof",
    ci: "after a red CI",
    flaky: "after a red CI, flaky",
    change: "other change",
};

export const SIZE_LABEL = (kind: string, size: string | null): string => (size === null ? kind : `${kind} · ${size}`);

export const EXCEPTION_LABEL = {
    workarounds: "workarounds in the code",
    disabledGuards: "guards switched off",
    unbackedNumbers: "numbers without a reason",
    unguardedPromises: "promises without a guard",
} as const;

export const PART_LABEL: Readonly<Record<string, string>> = { dotnet: ".NET", web: "web", library: "library" };

function breakoutsOf(data: Omit<DashboardData, "breakouts" | "garden" | "later">): Breakout[] {
    const all: Omit<Breakout, "question">[] = [
        ...data.cost.rows.flatMap((row) => [
            { section: "cost" as const, row: SIZE_LABEL(row.kind, row.size), column: "agent work", figure: row.work },
            { section: "cost" as const, row: SIZE_LABEL(row.kind, row.size), column: "rounds", figure: row.rounds },
        ]),
        ...data.work.map((row) => ({
            section: "work" as const,
            row: WORK_LABEL[row.kind],
            column: "per pull request",
            figure: row.minutes,
        })),
        ...data.rounds.rows.map((row) => ({
            section: "rounds" as const,
            row: REASON_LABEL[row.reason],
            column: "rounds per pull request",
            figure: row.rounds,
        })),
        ...data.asked.rows.map((row) => ({ section: "asked" as const, row: row.asked, column: "per pull request", figure: row.stops })),
        ...data.structure.flatMap((part) => [
            {
                section: "structure" as const,
                row: PART_LABEL[part.profile] ?? part.profile,
                column: "reach of a change",
                figure: part.reach,
            },
            { section: "structure" as const, row: PART_LABEL[part.profile] ?? part.profile, column: "largest tangle", figure: part.tangle },
            {
                section: "structure" as const,
                row: PART_LABEL[part.profile] ?? part.profile,
                column: "hidden coupling",
                figure: part.coupling,
            },
        ]),
        ...data.findings.caught.map((row) => ({
            section: "findings" as const,
            row: row.kind,
            column: "since the last garden",
            figure: row.count,
        })),
        { section: "findings", row: "review noise", column: "since the last garden", figure: data.findings.noise },
        { section: "findings", row: "fixes of fresh code", column: "since the last garden", figure: data.findings.fresh },
        ...data.exceptions.groups.flatMap((group) =>
            group.count === null
                ? []
                : [{ section: "exceptions" as const, row: EXCEPTION_LABEL[group.group], column: "items", figure: group.count }],
        ),
    ];
    return all.filter((one) => one.figure.trend.off === "worse").map((one) => ({ ...one, question: QUESTION[one.section] }));
}

export interface GardenState {
    merged: MergedPull[];
    local: RunRecord[];
    events: TimingEvent[];
    gardens: GardenView[];
    pulls: Pull[];
    sizes: Sizes | null;
    sum: GardenSum;
    due: boolean;
}

export function gardenState(
    merged: readonly MergedPull[],
    runs: readonly RunRecord[],
    events: readonly TimingEvent[],
    waits: readonly CiWait[] = [],
): GardenState {
    const sorted = merged.toSorted((a, b) => time(a.mergedAt) - time(b.mergedAt));
    const gardens = gardensOf(sorted);
    const local = runs.filter((run) => !run.ci).toSorted(oldestFirst);
    const ci = runs.filter((run) => run.ci);
    const ordered = events.toSorted(oldestFirst);
    const raw = sorted.flatMap((pull) => pullOf(pull, sorted, local, ci, ordered, waits) ?? []);
    const sizes = sizesOf(raw);
    const pulls = raw.map((pull) => sized(pull, sizes));
    const sum = gardenSum(pulls, gardens);
    return {
        merged: sorted,
        local,
        events: ordered,
        gardens,
        pulls,
        sizes,
        sum,
        due: sum.countedPulls.some((pull) => pull.adds !== null) && sum.excessPulls >= sum.costPulls,
    };
}

export function collectDashboard(input: DashboardInput): DashboardData {
    const now = input.now.getTime();
    const since = now - input.days * DAY_MS;
    const { merged, local, events, gardens, pulls, sizes, sum, due } = gardenState(
        input.pulls.pulls,
        input.runs,
        input.events,
        input.ciWaits,
    );
    const last = gardens.at(-1) ?? null;
    const frame: Frame = { since, now, garden: last?.at ?? null };
    const withoutRuns =
        merged.filter((pull) => time(pull.mergedAt) >= since).length - pulls.filter((pull) => time(pull.mergedAt) >= since).length;
    const { flaky, machine, broken } = classifyTests(input.runs, since, input.fixedBy);
    const gardenTimes = gardens.map((garden) => garden.at);
    const from = frame.garden === null ? since : time(frame.garden);
    const period = frame.garden === null ? "in the period" : `since the garden of ${frame.garden.slice(0, 10)}`;
    const ciFlaky = flakyRuns(input.runs, from);
    const waiting = waitingPulls(input.open);
    const left = leftovers(input.branches, input.worktrees, merged, input.open);
    const base = {
        name: input.name,
        days: input.days,
        generated: input.now,
        ci: input.ci,
        pulls: { state: input.pulls.state, reason: input.pulls.reason },
        findingsSource: { state: input.findings.state, reason: input.findings.reason },
        gardens,
        versions: versionChanges(local, since),
        now: [
            ...outdatedItem(input.outdated),
            ...attentionOf({
                runs: input.runs,
                liveBranches: stillLive(input),
                wall: input.wall,
                hooks: input.hooks,
                flaky,
                machine,
                workedAt: lastWorkedAt(events),
            }),
            ...flakyRunsItem(ciFlaky, period),
            ...brokenItem(broken, from, period),
            ...waitingItem(waiting, now),
            ...unseen(merged, events, frame),
            ...uncounted(merged, pulls, events, frame),
            ...silentItem(input.findings.silent, merged, frame),
            ...unread("CI runs", input.ci.state, input.ci.reason, input.ci.syncedTo),
            ...unread("pull requests", input.pulls.state, input.pulls.reason, null),
            ...unread("review findings", input.findings.state, input.findings.reason, input.findings.findings.at(-1)?.mergedAt ?? null),
        ],
        flaky,
        machine,
        broken,
        flakyRuns: ciFlaky,
        waiting,
        leftovers: left,
        cost: cost(pulls, sizes, withoutRuns, frame),
        work: work(pulls, frame),
        rounds: rounds(pulls, local, frame),
        asked: asked(pulls, events, input.askRules, frame),
        parallel: parallel(local, frame),
        structure: structure(input.runs, input.code, input.past, input.commits, frame),
        findings: findings(input.findings, merged, pulls, input.fresh, gardenTimes, local[0]?.at ?? new Date(since).toISOString(), frame),
        exceptions: exceptions(input.exceptions, frame),
    };
    const breakouts = breakoutsOf(base);
    const questions = [...new Set(breakouts.map((one) => one.question))].sort((a, b) => a - b);
    const queue = queueOf(base, input.gateChanges, frame.garden);
    const garden: GardenDue = { due, ...sum, since: frame.garden, breakouts: breakouts.length, questions, queue };
    return {
        ...base,
        breakouts,
        garden,
        later: [...(due ? [gardenItem(garden, last)] : []), ...leftoverItems(left, now)],
    };
}

function queueOf(
    data: Pick<DashboardData, "structure" | "findings" | "exceptions">,
    gateChanges: readonly GateChange[],
    garden: string | null,
): GardenQueue {
    const sinceGarden = (at: string) => garden === null || at >= garden;
    const other = data.findings.caught.find((row) => row.kind === OTHER_KIND);
    return {
        gateChanges: gateChanges
            .filter((change) => sinceGarden(change.mergedAt))
            .map((change) => ({ pull: change.pull, files: change.files, reason: change.reason })),
        exceptions: data.exceptions.groups
            .flatMap((group) => group.items)
            .filter((item) => item.status.status === "its code changed: garden checks"),
        untangle: data.structure.flatMap((part) => part.worst),
        noise: data.findings.noisy,
        other: other?.count.trend.off === "worse" ? other.findings.filter((finding) => sinceGarden(finding.mergedAt)) : [],
    };
}

function list(numbers: readonly (number | string)[]): string {
    return numbers.length < 2 ? numbers.join("") : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;
}

function gardenItem(garden: GardenDue, last: GardenView | null): AttentionItem {
    const pulls = (value: number) => `${Number(value.toFixed(1))} ${Number(value.toFixed(1)) === 1 ? "PR" : "PRs"}`;
    const reference = last === null ? "than at the first measurements" : `than right after the garden of ${last.at.slice(0, 10)}`;
    const price =
        last === null
            ? "a garden costs"
            : garden.costMeasured
              ? "that garden cost"
              : "that garden's cost was not measured, so a garden counts as";
    const grows =
        garden.breakouts === 0
            ? ""
            : ` · ${plural(garden.breakouts, "number grows", "numbers grow")} faster than ${garden.breakouts === 1 ? "its" : "their"} trend, in ${garden.questions.length === 1 ? "question" : "questions"} ${list(garden.questions)}`;
    return {
        kind: "garden",
        text: `time for garden: pull requests cost ${pulls(garden.excessPulls)} more ${reference}, and ${price} ${pulls(garden.costPulls)}${grows}`,
        fix: "run /suwgate:garden",
    };
}
