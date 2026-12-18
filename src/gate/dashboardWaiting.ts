import { duration } from "./dashboardChart.ts";
import type { MergedPull } from "./dashboardSpeed.ts";
import type { BrokenRun } from "./dashboard.ts";
import type { RunRecord } from "./history.ts";

const HOUR_MS = 60 * 60 * 1000;
const HOURS_SHOWN = 48;
const SHORT_COMMIT = 7;
const MAIN_BRANCH = "master";

export interface OpenPull {
    number: number;
    branch: string;
    proof: boolean;
    green: boolean;
    checkedAt: string | null;
}

export interface BranchRef {
    name: string;
    remote: boolean;
    lastCommit: string;
    ahead: number;
}

export interface Worktree {
    path: string;
    branch: string | null;
    main: boolean;
}

export interface FlakyRun {
    at: string;
    steps: string[];
    commit: string;
    seconds: number;
    run: string;
}

export interface WaitingPull {
    number: number;
    since: string;
}

export interface Leftover {
    what: "branch" | "worktree";
    name: string;
    remote: boolean;
    pull: number | null;
    since: string;
}

interface Item {
    kind: "flaky" | "broken" | "waiting" | "leftover";
    text: string;
    fix: string;
    list: string[];
}

const time = (iso: string): number => Date.parse(iso);
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDay = (iso: string): string => `${new Date(iso).getUTCDate()} ${MONTHS[new Date(iso).getUTCMonth()] ?? ""}`;

export function age(from: string, now: number): string {
    const hours = Math.max(0, Math.floor((now - time(from)) / HOUR_MS));
    return hours < HOURS_SHOWN ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

const ranFailed = (run: RunRecord): string[] => {
    const failed = run.steps.filter((step) => step.verdict === "fail");
    const ran = failed.filter((step) => step.seconds > 0);
    return (ran.length > 0 ? ran : failed).map((step) => step.id);
};

export function flakyRuns(runs: readonly RunRecord[], from: number): FlakyRun[] {
    const ci = runs.filter((run) => run.ci && run.commit !== undefined);
    return ci
        .filter(
            (run) =>
                run.verdict === "red" &&
                time(run.at) >= from &&
                run.steps.every((step) => (step.failed?.length ?? 0) === 0) &&
                ci.some(
                    (later) =>
                        later.verdict === "green" &&
                        later.commit === run.commit &&
                        later.branch === run.branch &&
                        time(later.at) > time(run.at),
                ),
        )
        .toSorted((a, b) => time(a.at) - time(b.at))
        .map((run) => ({ at: run.at, steps: ranFailed(run), commit: run.commit ?? "", seconds: run.seconds, run: run.run ?? run.at }));
}

export function flakyRunsItem(found: readonly FlakyRun[], period: string): Item[] {
    if (found.length === 0) return [];
    const lost = duration(found.reduce((sum, one) => sum + one.seconds, 0));
    return [
        {
            kind: "flaky",
            text: `${plural(found.length, "red CI run")} ${period} went green on a run of the same commit with no test named: ${lost} of CI lost`,
            fix: "read the log of the failed step in each run and make that step deterministic",
            list: found.map(
                (one) =>
                    `${shortDay(one.at)} · ${one.steps.join(", ")} · ${one.commit.slice(0, SHORT_COMMIT)} · ${duration(one.seconds)} · ${one.run}`,
            ),
        },
    ];
}

export function brokenItem(broken: readonly BrokenRun[], from: number, period: string): Item[] {
    const shown = broken.filter((one) => time(one.at) >= from);
    if (shown.length === 0) return [];
    return [
        {
            kind: "broken",
            text: `${plural(shown.length, "run")} ${period} broke whole: 5 or more tests of one step failed at once`,
            fix: "find the shared cause: a database, a stack or a service that did not start",
            list: shown.map(
                (one) =>
                    `${shortDay(one.at)} · ${one.step} · ${one.environment} · ${one.tests} tests${one.error === null ? "" : ` — ${one.error}`}`,
            ),
        },
    ];
}

export function waitingPulls(open: readonly OpenPull[]): WaitingPull[] {
    return open
        .flatMap((pull) => (pull.proof && pull.green && pull.checkedAt !== null ? [{ number: pull.number, since: pull.checkedAt }] : []))
        .sort((a, b) => time(a.since) - time(b.since) || a.number - b.number);
}

export function waitingItem(waiting: readonly WaitingPull[], now: number): Item[] {
    if (waiting.length === 0) return [];
    return [
        {
            kind: "waiting",
            text: `${plural(waiting.length, "pull request")} ${waiting.length === 1 ? "waits" : "wait"} for your yes on ${waiting.length === 1 ? "its" : "their"} PR proof, with green CI`,
            fix: "read each proof and say yes, or what to change",
            list: waiting.map((pull) => `#${pull.number} · waits ${age(pull.since, now)}`),
        },
    ];
}

export function leftovers(
    branches: readonly BranchRef[],
    worktrees: readonly Worktree[],
    merged: readonly MergedPull[],
    open: readonly OpenPull[],
): { merged: Leftover[]; unopened: Leftover[] } {
    const openBranches = new Set(open.map((pull) => pull.branch));
    const lastMerge = (branch: string): MergedPull | undefined =>
        merged.filter((pull) => pull.branch === branch).toSorted((a, b) => time(b.mergedAt) - time(a.mergedAt))[0];
    const done = (branch: string, lastCommit: string | null): MergedPull | undefined => {
        const pull = lastMerge(branch);
        if (pull === undefined || openBranches.has(branch)) return undefined;
        return lastCommit === null || time(lastCommit) <= time(pull.mergedAt) ? pull : undefined;
    };
    const commitOf = (branch: string): string | null => branches.find((ref) => !ref.remote && ref.name === branch)?.lastCommit ?? null;
    const named = branches.filter((ref) => ref.name !== MAIN_BRANCH && ref.name !== "HEAD");
    const mergedBranches = named.flatMap((ref): Leftover[] => {
        const pull = done(ref.name, ref.lastCommit);
        return pull === undefined ? [] : [{ what: "branch", name: ref.name, remote: ref.remote, pull: pull.number, since: pull.mergedAt }];
    });
    const mergedTrees = worktrees.flatMap((tree): Leftover[] => {
        if (tree.main || tree.branch === null) return [];
        const pull = done(tree.branch, commitOf(tree.branch));
        return pull === undefined ? [] : [{ what: "worktree", name: tree.path, remote: false, pull: pull.number, since: pull.mergedAt }];
    });
    const unopened = named
        .filter((ref) => !ref.remote && ref.ahead > 0 && !openBranches.has(ref.name) && lastMerge(ref.name) === undefined)
        .map((ref): Leftover => ({ what: "branch", name: ref.name, remote: false, pull: null, since: ref.lastCommit }));
    const oldestFirst = (a: Leftover, b: Leftover) =>
        time(a.since) - time(b.since) || a.what.localeCompare(b.what) || a.name.localeCompare(b.name);
    return { merged: [...mergedBranches, ...mergedTrees].sort(oldestFirst), unopened: unopened.sort(oldestFirst) };
}

export function leftoverItems(found: { merged: readonly Leftover[]; unopened: readonly Leftover[] }, now: number): Item[] {
    const label = (one: Leftover) =>
        one.what === "worktree" ? `worktree ${one.name}` : one.remote ? `origin/${one.name}` : `branch ${one.name}`;
    return [
        ...(found.merged.length === 0
            ? []
            : [
                  {
                      kind: "leftover" as const,
                      text: `${plural(found.merged.length, "branch or worktree", "branches and worktrees")} of merged pull requests still exist`,
                      fix: "delete them: git fetch --prune origin, git worktree remove <path>, git branch -d <branch>",
                      list: found.merged.map((one) => `${label(one)} · #${one.pull ?? ""} merged ${age(one.since, now)} ago`),
                  },
              ]),
        ...(found.unopened.length === 0
            ? []
            : [
                  {
                      kind: "leftover" as const,
                      text: `${plural(found.unopened.length, "branch", "branches")} with commits not on master and no pull request`,
                      fix: "open its pull request, or delete it",
                      list: found.unopened.map((one) => `${label(one)} · last commit ${age(one.since, now)} ago`),
                  },
              ]),
    ];
}
