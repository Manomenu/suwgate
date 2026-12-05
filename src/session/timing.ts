import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";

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
    durationMs?: number;
}

const QUOTED = /"(?:\\.|[^"\\])*"|'[^']*'/g;

export function stepOf(command: string): string | null {
    const unquoted = command.replace(QUOTED, "''");
    return STEPS.find(([pattern]) => pattern.test(unquoted))?.[1] ?? null;
}

function text(value: unknown): string | undefined {
    return typeof value === "string" && value !== "" ? value : undefined;
}

function lastLines(file: string): string[] {
    let fd: number | null = null;
    try {
        const size = statSync(file).size;
        const length = Math.min(size, TAIL_BYTES);
        const buffer = Buffer.alloc(length);
        fd = openSync(file, "r");
        readSync(fd, buffer, 0, length, size - length);
        return buffer.toString("utf8").split("\n");
    } catch {
        return [];
    } finally {
        if (fd !== null) closeSync(fd);
    }
}

function permissionPending(file: string, session: string, agent: string | undefined): boolean {
    const mine = parseTiming(lastLines(file).join("\n")).filter((event) => event.session === session && event.agent === agent);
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
    if (event === "PermissionRequest") return { ...base, tool };
    if (event !== "PostToolUse" && event !== "PostToolUseFailure") return null;
    const input_ = (hook["tool_input"] ?? {}) as Record<string, unknown>;
    const durationMs = typeof hook["duration_ms"] === "number" ? hook["duration_ms"] : 0;
    const step = tool === "Bash" ? stepOf(text(input_["command"]) ?? "") : null;
    if (step !== null) return { ...base, step, durationMs };
    const skill = tool === "Skill" ? text(input_["skill"]) : undefined;
    if (skill !== undefined) return { ...base, skill, durationMs };
    return permissionPending(file, session, agent) ? { ...base, tool, durationMs } : null;
}

export function recordTiming(input: string, file: string | null, now: Date, append: (file: string, line: string) => void): void {
    try {
        if (file === null) return;
        const event = timingEvent(input, now, file);
        if (event !== null) append(file, JSON.stringify(event));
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
    session: string;
    context: string;
    start: number;
    end: number;
}

const contextOf = (event: TimingEvent): string => event.agent ?? MAIN;
const time = (event: TimingEvent): number => Date.parse(event.at);

function waitsOf(events: readonly TimingEvent[]): Wait[] {
    return events.flatMap((event, index): Wait[] => {
        const later = events.slice(index + 1);
        if (event.event === "PermissionRequest") {
            const next = later.find((other) => contextOf(other) === contextOf(event));
            if (next === undefined) return [];
            const end = next.event.startsWith("PostToolUse") ? time(next) - (next.durationMs ?? 0) : time(next);
            return [{ kind: "permission", session: event.session, context: contextOf(event), start: time(event), end }];
        }
        if (event.event === "Stop") {
            const next = later.find((other) => other.event === "Stop" || other.event === "UserPromptSubmit");
            return next?.event !== "UserPromptSubmit"
                ? []
                : [{ kind: "turn", session: event.session, context: MAIN, start: time(event), end: time(next) }];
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
        if (event.step !== undefined) {
            const durationMs = event.durationMs ?? 0;
            return [{ ...base, name: event.step, inner: null, start: time(event) - durationMs, end: time(event), active: durationMs }];
        }
        if (event.skill !== undefined) {
            const close = later.find(
                (other) =>
                    (contextOf(other) === base.context && other.skill !== undefined) ||
                    (base.context === MAIN ? other.event === "Stop" : other.event === "SubagentStop" && other.agent === event.agent),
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
            other !== span &&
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

export interface TimingSummary {
    days: number;
    work: TimingRow[];
    workMs: number;
    waiting: { permission: { times: number; totalMs: number }; turn: { times: number; totalMs: number } };
}

function median(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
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
    for (const session of new Set(recent.map((event) => event.session))) {
        const { spans, parents, waits } = sessionSpans(recent.filter((event) => event.session === session));
        for (const span of spans) {
            const path = pathOf(span, parents);
            add(path, span.active);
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
    return { days, work, workMs, waiting };
}

export function formatDuration(ms: number): string {
    const seconds = Math.round(ms / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, "0")}s`;
    return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}

export function formatTiming(summary: TimingSummary): string {
    if (summary.work.length === 0 && summary.waiting.turn.times === 0 && summary.waiting.permission.times === 0) {
        return `suwgate timing: nothing recorded in the last ${summary.days} days; the suwgate plugin's hooks write ${TIMING_FILE} in the git common directory while Claude Code works here`;
    }
    const share = (ms: number): string => (summary.workMs === 0 ? "-" : `${Math.round((100 * ms) / summary.workMs)}%`);
    const row = (cells: readonly string[]): string =>
        `${(cells[0] ?? "").padEnd(44)}${cells
            .slice(1)
            .map((cell) => cell.padStart(8))
            .join("")}`;
    const lines = [
        `suwgate timing, the last ${summary.days} days: work without the waiting for a person, which is below it`,
        row(["work", "times", "total", "median", "share"]),
        ...summary.work.map((item) =>
            row([
                `${"  ".repeat(item.path.length - 1)}${item.path.at(-1) ?? ""}`,
                String(item.times),
                formatDuration(item.totalMs),
                formatDuration(item.medianMs),
                share(item.totalMs),
            ]),
        ),
        row(["all work", "", formatDuration(summary.workMs), "", share(summary.workMs)]),
        "",
        row(["waiting for a person", "times", "total"]),
        row(["  permission prompts", String(summary.waiting.permission.times), formatDuration(summary.waiting.permission.totalMs)]),
        row(["  between turns", String(summary.waiting.turn.times), formatDuration(summary.waiting.turn.totalMs)]),
    ];
    return lines.join("\n");
}
