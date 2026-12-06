import type { RunMode, RunRecord } from "./history.ts";

const SLOWEST_STEPS = 5;
const MODES: readonly RunMode[] = ["quick", "full", "ship", "step"];
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Stats {
    days: number;
    runs: number;
    modes: Record<string, { runs: number; red: number }>;
    quick: { runs: number; medianSeconds: number; slowestSeconds: number; overBudget: number } | null;
    slowestSteps: { id: string; medianSeconds: number }[];
    guards: { id: string; findings: number; excepted: number }[];
    quiet: string[];
}

export function median(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const value = sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
    return Math.round(value * 10) / 10;
}

function sumInto(total: Map<string, number>, counts: Readonly<Record<string, number>>): void {
    for (const [id, count] of Object.entries(counts)) total.set(id, (total.get(id) ?? 0) + count);
}

export function summarize(history: readonly RunRecord[], days: number, now: Date): Stats {
    const since = now.getTime() - days * DAY_MS;
    const runs = history.filter((run) => Date.parse(run.at) >= since);
    const modes = Object.fromEntries(
        MODES.flatMap((mode) => {
            const own = runs.filter((run) => run.mode === mode);
            return own.length === 0 ? [] : [[mode, { runs: own.length, red: own.filter((run) => run.verdict === "red").length }]];
        }),
    );
    const quickRuns = runs.filter((run) => run.mode === "quick");
    const stepSeconds = new Map<string, number[]>();
    for (const step of runs.flatMap((run) => run.steps).filter((step) => step.verdict !== "skip")) {
        stepSeconds.set(step.id, [...(stepSeconds.get(step.id) ?? []), step.seconds]);
    }
    const findings = new Map<string, number>();
    const excepted = new Map<string, number>();
    for (const run of runs) {
        sumInto(findings, run.guards);
        sumInto(excepted, run.excepted);
    }
    const ran = new Set(runs.flatMap((run) => run.ran));
    return {
        days,
        runs: runs.length,
        modes,
        quick:
            quickRuns.length === 0
                ? null
                : {
                      runs: quickRuns.length,
                      medianSeconds: median(quickRuns.map((run) => run.seconds)),
                      slowestSeconds: Math.max(...quickRuns.map((run) => run.seconds)),
                      overBudget: quickRuns.filter((run) => run.overBudget).length,
                  },
        slowestSteps: [...stepSeconds]
            .map(([id, seconds]) => ({ id, medianSeconds: median(seconds) }))
            .sort((a, b) => b.medianSeconds - a.medianSeconds || a.id.localeCompare(b.id))
            .slice(0, SLOWEST_STEPS),
        guards: [...new Set([...findings.keys(), ...excepted.keys()])]
            .map((id) => ({ id, findings: findings.get(id) ?? 0, excepted: excepted.get(id) ?? 0 }))
            .sort((a, b) => b.findings - a.findings || b.excepted - a.excepted || a.id.localeCompare(b.id)),
        quiet: [...ran].filter((id) => !findings.has(id) && !excepted.has(id)).sort(),
    };
}

function percent(part: number, whole: number): string {
    return `${Math.round((part / whole) * 100)}%`;
}

export function formatStats(stats: Stats): string {
    if (stats.runs === 0) {
        return `suwgate stats: no gate run recorded in the last ${stats.days} days: run suwgate check --quick, or widen the period with --days <n>`;
    }
    const lines = [`The gate in the last ${stats.days} days: ${stats.runs} run${stats.runs === 1 ? "" : "s"}`, ""];
    for (const [mode, own] of Object.entries(stats.modes)) {
        lines.push(
            `  ${mode.padEnd(6)} ${String(own.runs).padStart(4)} run${own.runs === 1 ? " " : "s"}, ${own.red} red (${percent(own.red, own.runs)})`,
        );
    }
    if (stats.quick !== null) {
        lines.push(
            "",
            `Quick gate: median ${stats.quick.medianSeconds}s, slowest ${stats.quick.slowestSeconds}s, ${stats.quick.overBudget} over budget`,
        );
    }
    if (stats.slowestSteps.length > 0) {
        lines.push("", "Slowest steps (median seconds):");
        for (const step of stats.slowestSteps) lines.push(`  ${String(step.medianSeconds).padStart(6)}s  ${step.id}`);
    }
    if (stats.guards.length > 0) {
        lines.push("", "Guards by findings (failed, excepted):");
        for (const guard of stats.guards)
            lines.push(`  ${String(guard.findings).padStart(5)} ${String(guard.excepted).padStart(5)}  ${guard.id}`);
    }
    if (stats.quiet.length > 0) {
        lines.push("", `Guards with no finding in ${stats.days} days:`, ...stats.quiet.map((id) => `  ${id}`));
        lines.push("Candidates for review: a quiet guard may still be worth keeping when it guards something rare.");
    }
    return lines.join("\n");
}
