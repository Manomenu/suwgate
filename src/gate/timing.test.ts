import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { askedOf, parseTiming, recordTiming, stepOf, summarizeTiming, type TimingEvent, timingEvent } from "./timing.ts";

const START = Date.parse("2026-12-01T10:00:00Z");
const MINUTE = 60_000;
const TIMING_FILE = "suwgate-timing.jsonl";

function minutes(ms: number): number {
    return ms / MINUTE;
}

function at(minutes: number): string {
    return new Date(START + minutes * MINUTE).toISOString();
}

function hook(fields: Record<string, unknown>): string {
    return JSON.stringify({ session_id: "s", ...fields });
}

describe("recording", () => {
    it("names the shipping steps of a Bash command and leaves the rest out", () => {
        expect(stepOf("cd /repo && node_modules/.bin/suwgate ship")).toBe("gate: suwgate ship");
        expect(stepOf("gh pr checks 12 --watch --interval 30")).toBe("ci: wait");
        expect(stepOf("gh run watch 123 --exit-status")).toBe("ci: wait");
        expect(stepOf("gh pr checks 12")).toBeNull();
        expect(stepOf("git status")).toBeNull();
    });

    it("does not take a step named inside a quoted message for the step itself", () => {
        expect(stepOf('gh pr create --title x --body "Ran suwgate ship; CI green"')).toBe("pull request: open");
        expect(stepOf("git commit -m 'Run suwgate step before push'")).toBe("git: commit");
        expect(stepOf('gh pr create --title "x" --body "$(cat <<\'EOF\'\nRan "suwgate ship" and it passed\nEOF\n)"')).toBe(
            "pull request: open",
        );
        expect(stepOf('git commit -m "$(cat <<EOF\nThen "git push" it\nEOF\n)"')).toBe("git: commit");
    });

    it("writes a line for a shipping step, a skill, an agent and a turn, and none for other tools without a pending permission", () => {
        const folder = mkdtempSync(path.join(tmpdir(), "suwgate-timing-"));
        const file = path.join(folder, TIMING_FILE);
        const now = new Date(START);
        const inputs = [
            hook({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "suwgate ship" }, duration_ms: 1000 }),
            hook({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "ls" }, duration_ms: 5 }),
            hook({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: {}, duration_ms: 5 }),
            hook({ hook_event_name: "PostToolUse", tool_name: "Skill", tool_input: { skill: "suwagent:pr-proof" }, duration_ms: 5 }),
            hook({ hook_event_name: "SubagentStart", agent_id: "a", agent_type: "suwgate:simplifier" }),
            hook({ hook_event_name: "PermissionRequest", agent_id: "a", tool_name: "Edit" }),
            hook({ hook_event_name: "PostToolUse", agent_id: "a", tool_name: "Edit", duration_ms: 7 }),
            hook({ hook_event_name: "PostToolUse", agent_id: "a", tool_name: "Edit", duration_ms: 7 }),
            hook({ hook_event_name: "Stop" }),
            "not json",
        ];
        for (const input of inputs) recordTiming(input, file, now);

        const written = parseTiming(readFileSync(file, "utf8"));
        rmSync(folder, { recursive: true, force: true });
        expect(written.map((event) => [event.event, event.agent, event.step ?? event.skill ?? event.agentType ?? event.tool])).toEqual([
            ["PostToolUse", undefined, "gate: suwgate ship"],
            ["PostToolUse", undefined, "suwagent:pr-proof"],
            ["SubagentStart", "a", "suwgate:simplifier"],
            ["PermissionRequest", "a", "Edit"],
            ["PostToolUse", "a", "Edit"],
            ["Stop", undefined, undefined],
        ]);
    });

    it("marks a step started in the background, and leaves out a forked skill, whose work is its own subagent", () => {
        const file = path.join(mkdtempSync(path.join(tmpdir(), "suwgate-timing-")), TIMING_FILE);
        writeFileSync(file, "");
        const now = new Date(START);
        const background = hook({
            hook_event_name: "PostToolUse",
            tool_name: "Bash",
            tool_input: { command: "gh run watch 1", run_in_background: true },
            duration_ms: 300,
        });
        const forked = hook({
            hook_event_name: "PostToolUse",
            tool_name: "Skill",
            tool_input: { skill: "suwgate:ship" },
            tool_response: { status: "forked" },
            duration_ms: 30,
        });

        expect(timingEvent(background, now, file)?.background).toBe(true);
        expect(timingEvent(forked, now, file)).toBeNull();
    });

    it("ignores input that is not a hook's", () => {
        const folder = mkdtempSync(path.join(tmpdir(), "suwgate-timing-"));
        const file = path.join(folder, TIMING_FILE);
        writeFileSync(file, "");
        const results = [
            timingEvent("{}", new Date(START), file),
            timingEvent(hook({ hook_event_name: "Notification" }), new Date(START), file),
        ];
        rmSync(folder, { recursive: true, force: true });
        expect(results).toEqual([null, null]);
    });
});

describe("what a permission prompt asked for", () => {
    it("AC-dashboard-31: keeps the tool and the first two words of a shell command, and nothing more of it", () => {
        expect(askedOf("Bash", "git push -u origin feature/secret-name")).toBe("git push");
        expect(askedOf("Bash", "TOKEN=abc123 gh pr merge 12")).toBe("gh pr");
        expect(askedOf("Bash", "  rm -rf /home/me")).toBe("rm");
        expect(askedOf("Bash", "'quoted thing' x")).toBe("Bash");
        expect(askedOf("Bash", '"$(cat secret)"')).toBe("Bash");
        expect(askedOf("mcp__artifacts__delete_artifact", "anything")).toBe("mcp__artifacts__delete_artifact");
    });

    it("AC-dashboard-31: writes the asked words on the permission event of the hook", () => {
        const folder = mkdtempSync(path.join(tmpdir(), "suwgate-asked-"));
        const file = path.join(folder, TIMING_FILE);
        const event = timingEvent(
            hook({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "git push origin feature/x" } }),
            new Date(START),
            file,
        );
        rmSync(folder, { recursive: true, force: true });

        expect(event).toMatchObject({ event: "PermissionRequest", tool: "Bash", asked: "git push" });
        expect(JSON.stringify(event)).not.toContain("feature/x");
    });
});

describe("summary", () => {
    const shipper = "a1";
    const events: TimingEvent[] = [
        { at: at(0), event: "SubagentStart", session: "s", agent: shipper, agentType: "suwgate:shipper" },
        { at: at(1), event: "SubagentStart", session: "s", agent: "a2", agentType: "suwgate:simplifier" },
        { at: at(3), event: "SubagentStop", session: "s", agent: "a2", agentType: "suwgate:simplifier" },
        { at: at(5), event: "PostToolUse", session: "s", agent: shipper, step: "gate: suwgate ship", durationMs: 4 * MINUTE },
        { at: at(6), event: "PermissionRequest", session: "s", agent: shipper, tool: "Bash" },
        { at: at(16), event: "PostToolUse", session: "s", agent: shipper, step: "pull request: open", durationMs: MINUTE },
        { at: at(30), event: "PostToolUse", session: "s", agent: shipper, step: "ci: wait", durationMs: 10 * MINUTE },
        { at: at(31), event: "PostToolUse", session: "s", agent: shipper, skill: "suwagent:pr-proof", durationMs: 10 },
        { at: at(40), event: "SubagentStop", session: "s", agent: shipper, agentType: "suwgate:shipper" },
        { at: at(41), event: "Stop", session: "s" },
        { at: at(180), event: "UserPromptSubmit", session: "s" },
        { at: at(181), event: "PostToolUse", session: "s", step: "merge", durationMs: 5000 },
    ];

    it("nests the steps under the agent they ran in, gives it its own work, and keeps the waiting for a person out of the steps", () => {
        const summary = summarizeTiming(events, 7, new Date(START + 200 * MINUTE));

        expect(summary.work.map((row) => [row.path.join(" > "), minutes(row.totalMs)])).toEqual([
            ["suwgate:shipper", 31],
            ["suwgate:shipper > ci: wait", 10],
            ["suwgate:shipper > skill suwagent:pr-proof", 9],
            ["suwgate:shipper > own work", 5],
            ["suwgate:shipper > gate: suwgate ship", 4],
            ["suwgate:shipper > suwgate:simplifier", 2],
            ["suwgate:shipper > pull request: open", 1],
            ["merge", 5000 / MINUTE],
        ]);
        expect(summary.waiting).toEqual({
            permission: { times: 1, totalMs: 9 * MINUTE },
            turn: { times: 1, totalMs: 139 * MINUTE },
        });
        expect(summary.workMs).toBe(31 * MINUTE + 5000);
    });

    it("keeps a step started in the background out of the work, counted as not measured, since its tool returned at once", () => {
        const background: TimingEvent[] = [
            { at: at(1), event: "PostToolUse", session: "s", step: "ci: wait", durationMs: 300, background: true },
            { at: at(2), event: "PostToolUse", session: "s", step: "merge", durationMs: 2000 },
        ];
        const summary = summarizeTiming(background, 7, new Date(START + 60 * MINUTE));

        expect(summary.work.map((row) => row.path.join(" > "))).toEqual(["merge"]);
        expect(summary.background).toEqual({ "ci: wait": 1 });
    });

    it("counts a turn from the last stop before the person's prompt, so a stop the gate refused is not waiting", () => {
        const turns: TimingEvent[] = [
            { at: at(10), event: "Stop", session: "s" },
            { at: at(29), event: "PostToolUse", session: "s", step: "git: commit", durationMs: 19 * MINUTE },
            { at: at(30), event: "Stop", session: "s" },
            { at: at(40), event: "UserPromptSubmit", session: "s" },
        ];

        expect(summarizeTiming(turns, 7, new Date(START + 60 * MINUTE)).waiting.turn).toEqual({ times: 1, totalMs: 10 * MINUTE });
    });

    it("keeps a skill of the main session open past a stop the gate refused, until the last stop before the person's prompt", () => {
        const refused: TimingEvent[] = [
            { at: at(0), event: "PostToolUse", session: "s", skill: "suwagent:pr-proof", durationMs: 0 },
            { at: at(5), event: "Stop", session: "s" },
            { at: at(20), event: "PostToolUse", session: "s", step: "proof: record", durationMs: 10 * MINUTE },
            { at: at(21), event: "Stop", session: "s" },
            { at: at(30), event: "UserPromptSubmit", session: "s" },
        ];

        expect(summarizeTiming(refused, 7, new Date(START + 60 * MINUTE)).work.map((row) => [row.path.join(" > "), row.totalMs])).toEqual([
            ["skill suwagent:pr-proof", 21 * MINUTE],
            ["skill suwagent:pr-proof > own work", 11 * MINUTE],
            ["skill suwagent:pr-proof > proof: record", 10 * MINUTE],
        ]);
    });

    it("closes a skill of the main session at the person's prompt when the turn was interrupted without a stop", () => {
        const interrupted: TimingEvent[] = [
            { at: at(0), event: "PostToolUse", session: "s", skill: "a:x", durationMs: 0 },
            { at: at(2), event: "UserPromptSubmit", session: "s" },
            { at: at(3), event: "Stop", session: "s" },
            { at: at(120), event: "UserPromptSubmit", session: "s" },
        ];

        expect(
            summarizeTiming(interrupted, 7, new Date(START + 180 * MINUTE)).work.map((row) => [row.path.join(" > "), row.totalMs]),
        ).toEqual([["skill a:x", 2 * MINUTE]]);
    });

    it("counts parallel permission prompts answered together once in time, not once per prompt", () => {
        const prompts: TimingEvent[] = [
            { at: at(0), event: "PermissionRequest", session: "s", tool: "Bash" },
            { at: at(0), event: "PermissionRequest", session: "s", tool: "Bash" },
            { at: at(5), event: "PostToolUse", session: "s", tool: "Bash", durationMs: 0 },
        ];

        expect(summarizeTiming(prompts, 7, new Date(START + 60 * MINUTE)).waiting.permission).toEqual({ times: 2, totalMs: 5 * MINUTE });
    });

    it("AC-dashboard-40: sums each kind of work with its share and median, the agent's own work as the rest", () => {
        const summary = summarizeTiming(events, 7, new Date(START + 200 * MINUTE));

        expect(summary.kinds.map((row) => [row.kind, minutes(row.totalMs), row.times])).toEqual([
            ["own work", 16, 0],
            ["ci", 10, 1],
            ["gate", 4, 1],
            ["pull request and proof", 1 + 5000 / MINUTE, 2],
        ]);
        expect(summary.kinds.find((row) => row.kind === "gate")?.medianMs).toBe(4 * MINUTE);
    });

    it("AC-dashboard-42: gives each kind of permission prompt its count, total and longest wait, and an old record without its command as not recorded", () => {
        const prompts: TimingEvent[] = [
            { at: at(0), event: "PermissionRequest", session: "s", tool: "Bash", asked: "git push" },
            { at: at(3), event: "PostToolUse", session: "s", tool: "Bash", durationMs: 0 },
            { at: at(10), event: "PermissionRequest", session: "s", tool: "Bash", asked: "git push" },
            { at: at(11), event: "PostToolUse", session: "s", tool: "Bash", durationMs: 0 },
            { at: at(20), event: "PermissionRequest", session: "s", tool: "Bash" },
            { at: at(22), event: "PostToolUse", session: "s", tool: "Bash", durationMs: 0 },
        ];

        expect(
            summarizeTiming(prompts, 7, new Date(START + 60 * MINUTE)).asked.map((row) => [
                row.asked,
                row.times,
                minutes(row.totalMs),
                minutes(row.longestMs),
            ]),
        ).toEqual([
            ["git push", 2, 4, 3],
            ["Bash (command not recorded)", 1, 2, 2],
        ]);
    });

    it("leaves out what is older than the period", () => {
        const summary = summarizeTiming(events, 1, new Date(START + 3 * 24 * 60 * MINUTE));

        expect([summary.work, summary.waiting.turn.times, summary.waiting.permission.times]).toEqual([[], 0, 0]);
    });
});
