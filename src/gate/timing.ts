import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";

import { appendCapped } from "./history.ts";
import { median } from "./stats.ts";

export const TIMING_FILE = "suwgate-timing.jsonl";

const DAY_MS = 24 * 60 * 60 * 1000;
const TAIL_BYTES = 64 * 1024;
const MAIN = "main";

const STEPS: readonly (readonly [RegExp, string])[] = [
    [/(?:suwgate|cli\.ts)\s+ship\b/, "gate: suwgate ship"],
    [/(?:suwgate|cli\.ts)\s+step\b/, "gate: suwgate step"],
    [/\bgh\s+pr\s+checks\b[^|;&]*--watch|\bgh\s+run\s+watch\b/, "ci: wait"],
    [/\bgh\s+pr\s+create\b/, "pull request: open"],
    [/\bgh\s+pr\s+merge\b/, "merge"],
    [/\bgh\s+run\s+download\b/, "proof: download recordings"],
    [/\bjust\s+(?:record|screenshot)\b/, "proof: record"],
    [/\bgit\s+commit\b/, "git: commit"],
    [/\bgit\s+push\b/, "git: push"],
];

export interface TimingEvent {
    at: string;
    event: string;
    session: string;
    agent?: string;
    agentType?: string;
    step?: string;
    skill?: string;
    tool?: string;
    asked?: string;
    durationMs?: number;
    background?: true;
}

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2(?=\s|$)/g;
const QUOTED = /"(?:\\.|[^"\\])*"|'[^']*'/g;

const ASKED_WORDS = 2;
const PLAIN_WORD = /^[A-Za-z0-9_][\w.-]{0,23}$/;

export function askedOf(tool: string, command: string | undefined): string {
    if (tool !== "Bash" || command === undefined) return tool;
    const words = command
        .trim()
        .split(/\s+/)
        .filter((word) => !/^\w+=/.test(word));
    const plain = words.slice(0, ASKED_WORDS).filter((word) => PLAIN_WORD.test(word));
    return plain.length === 0 ? "Bash" : plain.join(" ");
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

function permissionPending(file: string, session: string, agent: string | undefined): boolean {
    const mine = parseTiming(tail(file)).filter((event) => event.session === session && event.agent === agent);
    return mine.at(-1)?.event === "PermissionRequest";
}

export function timingEvent(input: string, now: Date, file: string): TimingEvent | null {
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
    const base: TimingEvent = { at: now.toISOString(), event, session, ...(agent === undefined ? {} : { agent }) };
    if (event === "SubagentStart" || event === "SubagentStop") return { ...base, agentType: text(hook["agent_type"]) ?? "agent" };
    if (event === "Stop" || event === "UserPromptSubmit") return base;
    const tool = text(hook["tool_name"]) ?? "tool";
    const input_ = (hook["tool_input"] ?? {}) as Record<string, unknown>;
    if (event === "PermissionRequest") return { ...base, tool, asked: askedOf(tool, text(input_["command"])) };
    if (event !== "PostToolUse" && event !== "PostToolUseFailure") return null;
    const durationMs = typeof hook["duration_ms"] === "number" ? hook["duration_ms"] : 0;
    const step = tool === "Bash" ? stepOf(text(input_["command"]) ?? "") : null;
    if (step !== null) return { ...base, step, durationMs, ...(input_["run_in_background"] === true ? { background: true as const } : {}) };
    const forked = (hook["tool_response"] as { status?: unknown } | null | undefined)?.status === "forked";
    const skill = tool === "Skill" && !forked ? text(input_["skill"]) : undefined;
    if (skill !== undefined) return { ...base, skill, durationMs };
    return permissionPending(file, session, agent) ? { ...base, tool, durationMs } : null;
}

export function recordTiming(input: string, file: string | null, now: Date): void {
    try {
        if (file === null) return;
        const event = timingEvent(input, now, file);
        if (event !== null) appendCapped(file, JSON.stringify(event));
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
    kind: "permission" | "turn";
    asked?: string;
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
            const asked = event.asked ?? (event.tool === "Bash" ? "Bash (command not recorded)" : (event.tool ?? "tool"));
            return [{ kind: "permission", asked, session: event.session, context: contextOf(event), start: time(event), end }];
        }
        if (event.event === "Stop") {
            const { stop, prompt } = turnEnd(events.slice(index));
            return stop !== event || prompt === undefined
                ? []
                : [{ kind: "turn", session: event.session, context: MAIN, start: time(event), end: time(prompt) }];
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

interface TimingRow {
    path: string[];
    times: number;
    totalMs: number;
    medianMs: number;
}

export type WorkKind = "gate" | "ci" | "review" | "pull request and proof" | "commit and push" | "own work";

export interface KindRow {
    kind: WorkKind;
    times: number;
    totalMs: number;
    medianMs: number | null;
}

export interface AskedRow {
    asked: string;
    times: number;
    totalMs: number;
    longestMs: number;
}

const REVIEWER = "suwagent:reviewer";

function kindOf(name: string): WorkKind | null {
    if (name.startsWith("gate: ")) return "gate";
    if (name.startsWith("ci: ")) return "ci";
    if (name === REVIEWER) return "review";
    if (name.startsWith("pull request") || name.startsWith("proof: ") || name === "merge") return "pull request and proof";
    if (name.startsWith("git: ")) return "commit and push";
    return null;
}

export interface TimingSummary {
    work: TimingRow[];
    workMs: number;
    kinds: KindRow[];
    asked: AskedRow[];
    waiting: { permission: { times: number; totalMs: number }; turn: { times: number; totalMs: number } };
    background: Record<string, number>;
}

function sessionSpans(events: readonly TimingEvent[]): { spans: Span[]; parents: Map<Span, Span | null>; waits: Wait[] } {
    const waits = waitsOf(events);
    const spans = spansOf(events);
    const parents = new Map(spans.map((span) => [span, parentOf(span, spans)]));
    const descendants = (span: Span): Set<string> =>
        new Set([
            span.inner ?? "",
            ...spans.filter((other) => other.context === "" && within(other, span) && other !== span).map((other) => other.inner ?? ""),
        ]);
    for (const span of spans.filter((candidate) => candidate.inner !== null)) {
        const contexts = descendants(span);
        const waited = waits
            .filter((wait) => wait.kind === "permission" && contexts.has(wait.context))
            .reduce((sum, wait) => sum + overlap(wait, span), 0);
        span.active = Math.max(0, length(span) - waited);
    }
    return { spans, parents, waits };
}

function pathOf(span: Span, parents: Map<Span, Span | null>): string[] {
    const parent = parents.get(span) ?? null;
    return parent === null ? [span.name] : [...pathOf(parent, parents), span.name];
}

export function summarizeTiming(events: readonly TimingEvent[], days: number, now: Date): TimingSummary {
    const since = now.getTime() - days * DAY_MS;
    const recent = events.filter((event) => time(event) >= since);
    const durations = new Map<string, number[]>();
    const add = (path: readonly string[], ms: number): void => {
        const key = JSON.stringify(path);
        durations.set(key, [...(durations.get(key) ?? []), ms]);
    };
    let workMs = 0;
    const waiting = { permission: { times: 0, totalMs: 0 }, turn: { times: 0, totalMs: 0 } };
    const kinds = new Map<WorkKind, number[]>();
    const asked = new Map<string, number[]>();
    for (const session of new Set(recent.map((event) => event.session))) {
        const { spans, parents, waits } = sessionSpans(recent.filter((event) => event.session === session));
        for (const span of spans) {
            const path = pathOf(span, parents);
            add(path, span.active);
            const kind = kindOf(span.name);
            if (kind !== null) kinds.set(kind, [...(kinds.get(kind) ?? []), span.active]);
            if (parents.get(span) === null) workMs += span.active;
            const children = spans.filter((other) => parents.get(other) === span);
            if (children.length > 0) {
                const childMs = children.reduce((sum, child) => sum + child.active, 0);
                add([...path, "own work"], Math.max(0, span.active - childMs));
            }
        }
        for (const wait of waits) {
            waiting[wait.kind].times += 1;
            waiting[wait.kind].totalMs += Math.max(0, length(wait));
            if (wait.asked !== undefined) asked.set(wait.asked, [...(asked.get(wait.asked) ?? []), Math.max(0, length(wait))]);
        }
    }
    const rows = [...durations.entries()].map(([key, values]) => ({
        path: JSON.parse(key) as string[],
        times: values.length,
        totalMs: values.reduce((sum, value) => sum + value, 0),
        medianMs: median(values),
    }));
    const totals = new Map(rows.map((row) => [JSON.stringify(row.path), row.totalMs]));
    const order = (row: TimingRow): number[] =>
        row.path.map((_, depth) => -(totals.get(JSON.stringify(row.path.slice(0, depth + 1))) ?? 0));
    const work = rows.sort((a, b) => {
        const left = order(a);
        const right = order(b);
        for (let depth = 0; depth < Math.min(left.length, right.length); depth++) {
            const difference = (left[depth] ?? 0) - (right[depth] ?? 0) || (a.path[depth] ?? "").localeCompare(b.path[depth] ?? "");
            if (difference !== 0) return difference;
        }
        return left.length - right.length;
    });
    const background: Record<string, number> = {};
    for (const event of recent)
        if (event.step !== undefined && event.background === true) background[event.step] = (background[event.step] ?? 0) + 1;
    const measured = [...kinds.entries()].map(([kind, values]): KindRow => ({
        kind,
        times: values.length,
        totalMs: values.reduce((sum, value) => sum + value, 0),
        medianMs: median(values),
    }));
    const ownMs = Math.max(0, workMs - measured.reduce((sum, row) => sum + row.totalMs, 0));
    return {
        work,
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
        waiting,
        background,
    };
}
