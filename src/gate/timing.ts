import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import path from "node:path";

import { appendCapped } from "./history.ts";
import { median } from "./stats.ts";

export const TIMING_FILE = "suwgate-timing.jsonl";

const DAY_MS = 24 * 60 * 60 * 1000;
const TAIL_BYTES = 64 * 1024;
const MAIN = "main";

export const PROOF_RECORD = "proof: record";

const STEPS: readonly (readonly [RegExp, string])[] = [
    [/(?:suwgate|cli\.ts)\s+ship\b/, "gate: suwgate ship"],
    [/(?:suwgate|cli\.ts)\s+step\b/, "gate: suwgate step"],
    [/\bgh\s+pr\s+checks\b[^|;&]*--watch|\bgh\s+run\s+watch\b/, "ci: wait"],
    [/\bgh\s+pr\s+create\b/, "pull request: open"],
    [/\bgh\s+pr\s+merge\b/, "merge"],
    [/\bjust\s+(?:record|screenshot)\b/, PROOF_RECORD],
    [/\bgit\s+commit\b/, "git: commit"],
    [/\bgit\s+push\b/, "git: push"],
];

export interface TimingEvent {
    id?: string;
    at: string;
    event: string;
    session: string;
    agent?: string;
    agentType?: string;
    step?: string;
    skill?: string;
    tool?: string;
    command?: string;
    branch?: string;
    ruleOffered?: boolean;
    durationMs?: number;
    background?: true;
}

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2(?=\s|$)/g;
const QUOTED = /"(?:\\.|[^"\\])*"|'[^']*'/g;

const ASKED_WORDS = 3;
const ASKED_PARTS = 4;
const PLAIN_WORD = /^[A-Za-z0-9_][\w.-]{0,23}$/;
const CHAIN = /&&|\|\||;|\n/;

function headOf(part: string): string {
    const words = part
        .trim()
        .split(/\s+/)
        .filter((word) => word !== "" && !/^\w+=/.test(word));
    const stop = words.findIndex((word) => !PLAIN_WORD.test(word));
    return words.slice(0, Math.min(ASKED_WORDS, stop === -1 ? words.length : stop)).join(" ");
}

export function askedOf(tool: string, command: string | undefined): string {
    if (tool !== "Bash" || command === undefined) return tool;
    const unquoted = command.replace(HEREDOC, "").replace(QUOTED, "''");
    const heads = unquoted
        .split(CHAIN)
        .map((chain) => headOf(chain.split("|")[0] ?? ""))
        .filter((head) => head !== "");
    const distinct = [...new Set(heads)].slice(0, ASKED_PARTS);
    return distinct.length === 0 ? "Bash" : distinct.join(" + ");
}

export function stepOf(command: string): string | null {
    const unquoted = command.replace(HEREDOC, "").replace(QUOTED, "''");
    return STEPS.find(([pattern]) => pattern.test(unquoted))?.[1] ?? null;
}

function text(value: unknown): string | undefined {
    return typeof value === "string" && value !== "" ? value : undefined;
}

function tail(file: string): string {
    let fd: number | null = null;
    try {
        const size = statSync(file).size;
        const length = Math.min(size, TAIL_BYTES);
        const buffer = Buffer.alloc(length);
        fd = openSync(file, "r");
        readSync(fd, buffer, 0, length, size - length);
        return buffer.toString("utf8");
    } catch {
        return "";
    } finally {
        if (fd !== null) closeSync(fd);
    }
}

function checkoutBranch(cwd: string | undefined): string | undefined {
    try {
        for (let dir = cwd; dir !== undefined; dir = path.dirname(dir) === dir ? undefined : path.dirname(dir)) {
            const dot = path.join(dir, ".git");
            if (!existsSync(dot)) continue;
            const gitdir = statSync(dot).isDirectory()
                ? dot
                : path.resolve(dir, /^gitdir: (.+)$/m.exec(readFileSync(dot, "utf8"))?.[1]?.trim() ?? "");
            return /^ref: refs\/heads\/(.+)$/m.exec(readFileSync(path.join(gitdir, "HEAD"), "utf8"))?.[1]?.trim();
        }
    } catch {
        return undefined;
    }
    return undefined;
}

const mine = (file: string, session: string, agent: string | undefined): TimingEvent[] =>
    parseTiming(tail(file)).filter((event) => event.session === session && event.agent === agent);

function branchOf(
    input: Record<string, unknown>,
    where: string,
    earlier: readonly TimingEvent[],
    cwd: string | undefined,
): string | undefined {
    const placed = ["file_path", "notebook_path", "command"].some((key) => typeof input[key] === "string");
    if (placed) return checkoutBranch(where);
    return earlier.findLast((event) => event.branch !== undefined)?.branch ?? checkoutBranch(cwd);
}

export function timingEvent(input: string, now: Date, file: string, where: string): TimingEvent | null {
    let hook: Record<string, unknown>;
    try {
        hook = JSON.parse(input) as Record<string, unknown>;
    } catch {
        return null;
    }
    const event = text(hook["hook_event_name"]);
    const session = text(hook["session_id"]);
    if (event === undefined || session === undefined) return null;
    const agent = text(hook["agent_id"]);
    const earlier = mine(file, session, agent);
    const input_ = (hook["tool_input"] ?? {}) as Record<string, unknown>;
    const branch = branchOf(input_, where, earlier, text(hook["cwd"]));
    const base: TimingEvent = {
        at: now.toISOString(),
        event,
        session,
        ...(agent === undefined ? {} : { agent }),
        ...(branch === undefined ? {} : { branch }),
    };
    if (event === "SubagentStart" || event === "SubagentStop") return { ...base, agentType: text(hook["agent_type"]) ?? "agent" };
    if (event === "Stop" || event === "UserPromptSubmit") return base;
    const tool = text(hook["tool_name"]) ?? "tool";
    if (event === "PermissionRequest")
        return {
            ...base,
            tool,
            ...(tool === "Bash" ? { command: askedOf(tool, text(input_["command"])) } : {}),
            ruleOffered: Array.isArray(hook["permission_suggestions"]) && hook["permission_suggestions"].length > 0,
        };
    if (event !== "PostToolUse" && event !== "PostToolUseFailure") return null;
    const durationMs = typeof hook["duration_ms"] === "number" ? hook["duration_ms"] : 0;
    const step = tool === "Bash" ? stepOf(text(input_["command"]) ?? "") : null;
    if (step !== null) return { ...base, step, durationMs, ...(input_["run_in_background"] === true ? { background: true as const } : {}) };
    const forked = (hook["tool_response"] as { status?: unknown } | null | undefined)?.status === "forked";
    const skill = tool === "Skill" && !forked ? text(input_["skill"]) : undefined;
    if (skill !== undefined) return { ...base, skill, durationMs };
    return earlier.at(-1)?.event === "PermissionRequest" ? { ...base, tool, durationMs } : null;
}

export function recordTiming(input: string, file: string | null, now: Date, where: string): void {
    try {
        if (file === null) return;
        const event = timingEvent(input, now, file, where);
        if (event !== null) appendCapped(file, JSON.stringify({ ...event, id: randomUUID() }));
    } catch {
        return;
    }
}

export function parseTiming(content: string): TimingEvent[] {
    return content.split("\n").flatMap((line) => {
        try {
            const value = JSON.parse(line) as Partial<TimingEvent> | null;
            return typeof value?.at === "string" &&
                !Number.isNaN(Date.parse(value.at)) &&
                typeof value.event === "string" &&
                typeof value.session === "string"
                ? [value as TimingEvent]
                : [];
        } catch {
            return [];
        }
    });
}

export function readTiming(file: string | null): TimingEvent[] {
    if (file === null) return [];
    try {
        return parseTiming(readFileSync(file, "utf8"));
    } catch {
        return [];
    }
}

interface Span {
    name: string;
    session: string;
    context: string;
    inner: string | null;
    start: number;
    end: number;
    active: number;
}

interface Wait {
    asked: string | null;
    session: string;
    context: string;
    start: number;
    end: number;
}

const contextOf = (event: TimingEvent): string => event.agent ?? MAIN;
const time = (event: TimingEvent): number => Date.parse(event.at);

function turnEnd(events: readonly TimingEvent[]): { stop: TimingEvent | undefined; prompt: TimingEvent | undefined } {
    const promptAt = events.findIndex((event) => event.event === "UserPromptSubmit");
    const turn = promptAt === -1 ? events : events.slice(0, promptAt);
    return { stop: turn.findLast((event) => event.event === "Stop"), prompt: events[promptAt] };
}

function waitsOf(events: readonly TimingEvent[]): Wait[] {
    return events.flatMap((event, index): Wait[] => {
        const later = events.slice(index + 1);
        if (event.event === "PermissionRequest") {
            const next = later.find((other) => contextOf(other) === contextOf(event));
            if (next === undefined) return [];
            const end = next.event.startsWith("PostToolUse") ? time(next) - (next.durationMs ?? 0) : time(next);
            const asked = event.tool === "Bash" ? (event.command ?? null) : (event.tool ?? "tool");
            return [{ asked, session: event.session, context: contextOf(event), start: time(event), end }];
        }
        return [];
    });
}

function spansOf(events: readonly TimingEvent[]): Span[] {
    return events.flatMap((event, index): Span[] => {
        const later = events.slice(index + 1);
        const base = { session: event.session, context: contextOf(event) };
        if (event.event === "SubagentStart" && event.agent !== undefined) {
            const stop = later.find((other) => other.event === "SubagentStop" && other.agent === event.agent);
            if (stop === undefined) return [];
            const name = event.agentType ?? "agent";
            return [{ ...base, context: "", name, inner: event.agent, start: time(event), end: time(stop), active: 0 }];
        }
        if (event.step !== undefined && event.background !== true) {
            const durationMs = event.durationMs ?? 0;
            return [{ ...base, name: event.step, inner: null, start: time(event) - durationMs, end: time(event), active: durationMs }];
        }
        if (event.skill !== undefined) {
            const turn = turnEnd(later);
            const endOfTurn = turn.stop ?? turn.prompt;
            const close = later.find(
                (other) =>
                    (contextOf(other) === base.context && other.skill !== undefined) ||
                    (base.context === MAIN ? other === endOfTurn : other.event === "SubagentStop" && other.agent === event.agent),
            );
            if (close === undefined) return [];
            const name = `skill ${event.skill}`;
            return [{ ...base, name, inner: base.context, start: time(event), end: time(close), active: 0 }];
        }
        return [];
    });
}

const length = (span: { start: number; end: number }): number => span.end - span.start;
const within = (inner: { start: number; end: number }, outer: { start: number; end: number }): boolean =>
    outer.start <= inner.start && inner.end <= outer.end;

function parentOf(span: Span, spans: readonly Span[]): Span | null {
    const holders = spans.filter(
        (other) =>
            other.inner !== null &&
            within(span, other) &&
            length(other) > length(span) &&
            (span.context === "" || span.context === other.inner),
    );
    return holders.sort((a, b) => length(a) - length(b))[0] ?? null;
}

function overlap(a: { start: number; end: number }, b: { start: number; end: number }): number {
    return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

export type WorkKind = "gate" | "ci" | "review" | "pull request and proof" | "commit and push" | "own work";

interface KindRow {
    kind: WorkKind;
    times: number;
    totalMs: number;
    medianMs: number | null;
}

interface AskedRow {
    asked: string;
    times: number;
    totalMs: number;
    longestMs: number;
}

export const REVIEWER = "suwagent:reviewer";

function kindOf(name: string): WorkKind | null {
    if (name.startsWith("gate: ")) return "gate";
    if (name.startsWith("ci: ")) return "ci";
    if (name === REVIEWER) return "review";
    if (name.startsWith("pull request") || name.startsWith("proof: ") || name === "merge") return "pull request and proof";
    if (name.startsWith("git: ")) return "commit and push";
    return null;
}

export interface TimingSummary {
    workMs: number;
    kinds: KindRow[];
    asked: AskedRow[];
    permission: { times: number; totalMs: number; withoutCommand: number };
    workedAt?: Record<string, number>;
}

function sessionSpans(events: readonly TimingEvent[]): { spans: Span[]; roots: Span[]; waits: Wait[] } {
    const waits = waitsOf(events);
    const spans = spansOf(events);
    const descendants = (span: Span): Set<string> =>
        new Set([
            span.inner ?? "",
            ...spans.filter((other) => other.context === "" && within(other, span) && other !== span).map((other) => other.inner ?? ""),
        ]);
    for (const span of spans.filter((candidate) => candidate.inner !== null)) {
        const contexts = descendants(span);
        const waited = waits.filter((wait) => contexts.has(wait.context)).reduce((sum, wait) => sum + overlap(wait, span), 0);
        span.active = Math.max(0, length(span) - waited);
    }
    return { spans, roots: spans.filter((span) => parentOf(span, spans) === null), waits };
}

export function lastWorkedAt(events: readonly TimingEvent[]): Record<string, number> {
    const worked: Record<string, number> = {};
    for (const event of events) {
        if (event.branch !== undefined) worked[event.branch] = Math.max(worked[event.branch] ?? 0, time(event));
    }
    return worked;
}

export function summarizeTiming(events: readonly TimingEvent[], days: number, now: Date): TimingSummary {
    const since = now.getTime() - days * DAY_MS;
    const recent = events.filter((event) => time(event) >= since);
    let workMs = 0;
    const permission = { times: 0, totalMs: 0, withoutCommand: 0 };
    const kinds = new Map<WorkKind, number[]>();
    const asked = new Map<string, number[]>();
    for (const session of new Set(recent.map((event) => event.session))) {
        const { spans, roots, waits } = sessionSpans(recent.filter((event) => event.session === session));
        for (const span of spans) {
            const kind = kindOf(span.name);
            if (kind !== null) kinds.set(kind, [...(kinds.get(kind) ?? []), span.active]);
        }
        workMs += roots.reduce((sum, span) => sum + span.active, 0);
        for (const wait of waits) {
            permission.times += 1;
            permission.totalMs += Math.max(0, length(wait));
            if (wait.asked === null) permission.withoutCommand += 1;
            else asked.set(wait.asked, [...(asked.get(wait.asked) ?? []), Math.max(0, length(wait))]);
        }
    }
    const measured = [...kinds.entries()].map(([kind, values]): KindRow => ({
        kind,
        times: values.length,
        totalMs: values.reduce((sum, value) => sum + value, 0),
        medianMs: median(values),
    }));
    const ownMs = Math.max(0, workMs - measured.reduce((sum, row) => sum + row.totalMs, 0));
    return {
        workMs,
        kinds: [...measured, { kind: "own work" as const, times: 0, totalMs: ownMs, medianMs: null }].sort((a, b) => b.totalMs - a.totalMs),
        asked: [...asked.entries()]
            .map(([name, values]) => ({
                asked: name,
                times: values.length,
                totalMs: values.reduce((sum, value) => sum + value, 0),
                longestMs: Math.max(...values),
            }))
            .sort((a, b) => b.totalMs - a.totalMs || a.asked.localeCompare(b.asked)),
        permission,
        workedAt: lastWorkedAt(events),
    };
}

const PAUSES: ReadonlySet<string> = new Set(["Stop", "PermissionRequest"]);

function activeMs(events: readonly TimingEvent[]): number {
    let total = 0;
    for (const session of new Set(events.map((event) => event.session))) {
        const own = events.filter((event) => event.session === session).toSorted((a, b) => time(a) - time(b));
        own.forEach((event, index) => {
            const next = own[index + 1];
            if (next !== undefined && !PAUSES.has(event.event)) total += time(next) - time(event);
        });
    }
    return total;
}

export function workOf(events: readonly TimingEvent[]): { activeMs: number; kinds: Record<WorkKind, number> } {
    const active = activeMs(events);
    const last = events.reduce((latest, event) => Math.max(latest, time(event)), 0);
    const measured = summarizeTiming(events, Number.POSITIVE_INFINITY, new Date(last)).kinds.filter((row) => row.kind !== "own work");
    const kinds: Record<WorkKind, number> = { gate: 0, ci: 0, review: 0, "pull request and proof": 0, "commit and push": 0, "own work": 0 };
    for (const row of measured) kinds[row.kind] = row.totalMs;
    kinds["own work"] = Math.max(0, active - measured.reduce((sum, row) => sum + row.totalMs, 0));
    return { activeMs: active, kinds };
}
