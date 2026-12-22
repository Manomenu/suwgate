import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { askedOf, parseTiming, recordTiming, stepOf, summarizeTiming, type TimingEvent, timingEvent, workOf } from "./timing.ts";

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
    it("AC-dashboard-31: a permission request records the tool, the command heads, the branch and whether a rule was offered, nothing more", () => {
        const repo = mkdtempSync(path.join(tmpdir(), "timing-branch-"));
        try {
            mkdirSync(path.join(repo, ".git"));
            writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/feature/x\n");
            const asked = (suggestions: unknown) =>
                timingEvent(
                    hook({
                        hook_event_name: "PermissionRequest",
                        cwd: repo,
                        tool_name: "Bash",
                        tool_input: { command: "cd /repo && gh pr merge 5 --token abc123" },
                        permission_suggestions: suggestions,
                    }),
                    new Date(START),
                    "none",
                    repo,
                );

            expect(asked([{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "secret" }] }])).toEqual({
                at: new Date(START).toISOString(),
                event: "PermissionRequest",
                session: "s",
                branch: "feature/x",
                tool: "Bash",
                command: "cd + gh pr merge",
                ruleOffered: true,
            });
            expect(asked(undefined)?.ruleOffered).toBe(false);
        } finally {
            rmSync(repo, { recursive: true, force: true });
        }
    });

    it("AC-dashboard-33: every event carries the branch of the checkout, none outside a repository", () => {
        const repo = mkdtempSync(path.join(tmpdir(), "timing-branch-"));
        try {
            mkdirSync(path.join(repo, ".git"));
            writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/feature/y\n");
            const prompt = (cwd: string) => timingEvent(hook({ hook_event_name: "UserPromptSubmit", cwd }), new Date(START), "none", cwd);

            expect(prompt(path.join(repo, "src"))?.branch).toBe("feature/y");
            expect(prompt(tmpdir())).not.toHaveProperty("branch");
        } finally {
            rmSync(repo, { recursive: true, force: true });
        }
    });

    it("names the shipping steps of a Bash command and leaves the rest out", () => {
        expect(stepOf("cd /repo && node_modules/.bin/suwgate ship")).toBe("gate: suwgate ship");
        expect(stepOf("gh pr checks 12 --watch --interval 30")).toBe("ci: wait");
        expect(stepOf("gh run watch 123 --exit-status")).toBe("ci: wait");
        expect(stepOf("gh pr checks 12")).toBeNull();
        expect(stepOf("git status")).toBeNull();
    });

    it("AC-dashboard-40: names the opening and the merge of a pull request through gh api too, and not a read of it", () => {
        expect(stepOf('gh api repos/o/r/pulls -f title="A" -f head=b -f base=master')).toBe("pull request: open");
        expect(stepOf('gh api -X POST "repos/{owner}/{repo}/pulls" --input body.json --jq .number')).toBe("pull request: open");
        expect(stepOf("gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash")).toBe("merge");
        expect(stepOf("gh api repos/o/r/pulls/12/ccr/auto_merge -X PUT -f merge_method=squash")).toBe("merge");
        expect(stepOf("gh api repos/o/r/pulls?state=open")).toBeNull();
        expect(stepOf("gh api repos/o/r/pulls")).toBeNull();
        expect(stepOf("gh api -X PATCH repos/o/r/pulls/12 -f body=x")).toBeNull();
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
        for (const input of inputs) recordTiming(input, file, now, folder);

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

        expect(timingEvent(background, now, file, tmpdir())?.background).toBe(true);
        expect(timingEvent(forked, now, file, tmpdir())).toBeNull();
    });

    it("AC-dashboard-37: the person's prompt records when the agent last wrote before it, read from the transcript", () => {
        const folder = mkdtempSync(path.join(tmpdir(), "suwgate-timing-"));
        const transcript = path.join(folder, "transcript.jsonl");
        const entries = [
            { type: "assistant", timestamp: at(3) },
            { type: "assistant", timestamp: at(4) },
            { type: "user", timestamp: at(500) },
        ];
        writeFileSync(transcript, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
        const prompt = (transcript_path: string) =>
            timingEvent(hook({ hook_event_name: "UserPromptSubmit", transcript_path }), new Date(START), "none", folder);

        const known = prompt(transcript);
        const unknown = prompt(path.join(folder, "gone.jsonl"));
        rmSync(folder, { recursive: true, force: true });

        expect(known?.quietSince).toBe(at(4));
        expect(unknown).not.toHaveProperty("quietSince");
    });

    it("ignores input that is not a hook's", () => {
        const folder = mkdtempSync(path.join(tmpdir(), "suwgate-timing-"));
        const file = path.join(folder, TIMING_FILE);
        writeFileSync(file, "");
        const results = [
            timingEvent("{}", new Date(START), file, folder),
            timingEvent(hook({ hook_event_name: "Notification" }), new Date(START), file, folder),
        ];
        rmSync(folder, { recursive: true, force: true });
        expect(results).toEqual([null, null]);
    });
});

describe("what a permission prompt asked for", () => {
    it("AC-dashboard-31: keeps the tool and the first three plain words of each part of a shell command, and nothing more of it", () => {
        expect(askedOf("Bash", "git push -u origin feature/secret-name")).toBe("git push");
        expect(askedOf("Bash", "TOKEN=abc123 gh pr merge 12")).toBe("gh pr merge");
        expect(askedOf("Bash", "  rm -rf /home/me")).toBe("rm");
        expect(askedOf("Bash", "'quoted thing' x")).toBe("Bash");
        expect(askedOf("Bash", '"$(cat secret)"')).toBe("Bash");
        expect(askedOf("Bash", "cd ~/repos/other && gh pr merge 75 --merge 2>&1 | tail -1; gh pr view 75")).toBe(
            "cd + gh pr merge + gh pr view",
        );
        expect(askedOf("Bash", 'git commit -q -m "a; b && c" && git push')).toBe("git commit + git push");
        expect(askedOf("mcp__artifacts__delete_artifact", "anything")).toBe("mcp__artifacts__delete_artifact");
    });

    it("AC-dashboard-31: writes the asked words on the permission event of the hook", () => {
        const folder = mkdtempSync(path.join(tmpdir(), "suwgate-asked-"));
        const file = path.join(folder, TIMING_FILE);
        const event = timingEvent(
            hook({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "git push -q origin feature/x" } }),
            new Date(START),
            file,
            folder,
        );
        rmSync(folder, { recursive: true, force: true });

        expect(event).toMatchObject({ event: "PermissionRequest", tool: "Bash", command: "git push" });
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
        { at: at(32), event: "SubagentStart", session: "s", agent: "a3", agentType: "suwagent:reviewer" },
        { at: at(35), event: "SubagentStop", session: "s", agent: "a3", agentType: "suwagent:reviewer" },
        { at: at(40), event: "SubagentStop", session: "s", agent: shipper, agentType: "suwgate:shipper" },
        { at: at(41), event: "Stop", session: "s" },
        { at: at(180), event: "UserPromptSubmit", session: "s" },
        { at: at(181), event: "PostToolUse", session: "s", step: "merge", durationMs: 5000 },
    ];

    it("counts the steps nested in the agent they ran in once, and keeps the waiting for a person out of the work", () => {
        const summary = summarizeTiming(events, 7, new Date(START + 200 * MINUTE));

        expect(summary.permission).toEqual({ times: 1, totalMs: 9 * MINUTE, withoutCommand: 1 });
        expect(summary.workMs).toBe(31 * MINUTE + 5000);
    });

    it("keeps a step started in the background out of the work, since its tool returned at once", () => {
        const background: TimingEvent[] = [
            { at: at(1), event: "PostToolUse", session: "s", step: "ci: wait", durationMs: 300, background: true },
            { at: at(2), event: "PostToolUse", session: "s", step: "merge", durationMs: 2000 },
        ];
        const summary = summarizeTiming(background, 7, new Date(START + 60 * MINUTE));

        expect(summary.workMs).toBe(2000);
        expect(summary.kinds.map((row) => row.kind)).not.toContain("ci");
    });

    it("keeps a skill of the main session open past a stop the gate refused, until the last stop before the person's prompt", () => {
        const refused: TimingEvent[] = [
            { at: at(0), event: "PostToolUse", session: "s", skill: "suwagent:pr-proof", durationMs: 0 },
            { at: at(5), event: "Stop", session: "s" },
            { at: at(20), event: "PostToolUse", session: "s", step: "proof: record", durationMs: 10 * MINUTE },
            { at: at(21), event: "Stop", session: "s" },
            { at: at(30), event: "UserPromptSubmit", session: "s" },
        ];

        expect(summarizeTiming(refused, 7, new Date(START + 60 * MINUTE)).workMs).toBe(21 * MINUTE);
    });

    it("closes a skill of a turn without a stop where the agent last wrote, or at its last event when nobody recorded that", () => {
        const interrupted = (prompt: Partial<TimingEvent>): TimingEvent[] => [
            { at: at(0), event: "PostToolUse", session: "s", skill: "a:x", durationMs: 0 },
            { at: at(1), event: "PostToolUse", session: "s", step: "git: push", durationMs: 0 },
            { at: at(90), event: "UserPromptSubmit", session: "s", ...prompt },
            { at: at(91), event: "Stop", session: "s" },
            { at: at(120), event: "UserPromptSubmit", session: "s" },
        ];
        const workMs = (prompt: Partial<TimingEvent>) => summarizeTiming(interrupted(prompt), 7, new Date(START + 180 * MINUTE)).workMs;

        expect(workMs({ quietSince: at(2) })).toBe(2 * MINUTE);
        expect(workMs({})).toBe(MINUTE);
    });

    it("counts parallel permission prompts answered together once in time, not once per prompt", () => {
        const prompts: TimingEvent[] = [
            { at: at(0), event: "PermissionRequest", session: "s", tool: "Bash" },
            { at: at(0), event: "PermissionRequest", session: "s", tool: "Bash" },
            { at: at(5), event: "PostToolUse", session: "s", tool: "Bash", durationMs: 0 },
        ];

        expect(summarizeTiming(prompts, 7, new Date(START + 60 * MINUTE)).permission).toEqual({
            times: 2,
            totalMs: 5 * MINUTE,
            withoutCommand: 2,
        });
    });

    it("AC-dashboard-40: sums each kind of work with its share and median, the agent's own work as the rest", () => {
        const summary = summarizeTiming(events, 7, new Date(START + 200 * MINUTE));

        expect(summary.kinds.map((row) => [row.kind, minutes(row.totalMs), row.times])).toEqual([
            ["ci", 10, 1],
            ["pull request and proof", 1 + 5000 / MINUTE + 6, 3],
            ["own work", 7, 0],
            ["gate", 4, 1],
            ["review", 3, 1],
        ]);
        expect(summary.kinds.find((row) => row.kind === "gate")?.medianMs).toBe(4 * MINUTE);
    });

    it("AC-dashboard-42: gives each kind of permission prompt its count, total and longest wait, and leaves an old record without its command out of the list but in the total", () => {
        const prompts: TimingEvent[] = [
            { at: at(0), event: "PermissionRequest", session: "s", tool: "Bash", command: "git push" },
            { at: at(3), event: "PostToolUse", session: "s", tool: "Bash", durationMs: 0 },
            { at: at(10), event: "PermissionRequest", session: "s", tool: "Bash", command: "git push" },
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
        ).toEqual([["git push", 2, 4, 3]]);
        expect(summarizeTiming(prompts, 7, new Date(START + 60 * MINUTE)).permission).toEqual({
            times: 3,
            totalMs: 6 * MINUTE,
            withoutCommand: 1,
        });
    });

    it("leaves out what is older than the period", () => {
        const summary = summarizeTiming(events, 1, new Date(START + 3 * 24 * 60 * MINUTE));

        expect([summary.workMs, summary.permission.times]).toEqual([0, 0]);
    });
});

describe("the agent's work on a branch", () => {
    const step = (minute: number, more: Partial<TimingEvent> = {}): TimingEvent => ({
        at: at(minute),
        event: "PostToolUse",
        session: "s",
        branch: "feature/a",
        step: "git: commit",
        durationMs: 0,
        ...more,
    });
    const prompt = (minute: number, more: Partial<TimingEvent> = {}): TimingEvent => ({
        at: at(minute),
        event: "UserPromptSubmit",
        session: "s",
        branch: "feature/a",
        ...more,
    });
    const activeMinutes = (events: readonly TimingEvent[]) => workOf(events, "feature/a").activeMs / MINUTE;

    it("AC-dashboard-37: leaves out the night before the person's next message when the end of the turn was not recorded", () => {
        expect(activeMinutes([step(0), step(10), prompt(500), step(505)])).toBe(15);
    });

    it("AC-dashboard-37: counts the turn up to where the agent last wrote when the prompt recorded it", () => {
        expect(activeMinutes([step(0), step(10), prompt(500, { quietSince: at(14) }), step(505)])).toBe(19);
        expect(activeMinutes([step(0), step(10), prompt(500, { quietSince: at(8) }), step(505)])).toBe(15);
    });

    it("AC-dashboard-37: gives the time between two events to the branch of the later one, never twice", () => {
        const events = [step(0), step(10, { branch: "feature/b" }), step(14)];

        expect(activeMinutes(events)).toBe(4);
        expect(workOf(events, "feature/b").activeMs).toBe(10 * MINUTE);
    });
});
