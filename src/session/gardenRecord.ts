import { appendFileSync, readFileSync } from "node:fs";

const KIND = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const COUNT = /^\d{1,9}$/;

export interface GardenTrace {
    at: string;
    branch: string;
    found: Record<string, number>;
}

export function parseFound(args: readonly string[]): { found: Record<string, number> } | { problem: string } {
    if (args.length === 0) {
        return { problem: "suwgate garden-ran takes <kind>=<count> pairs, e.g. suwgate garden-ran docs=3 guards=2" };
    }
    const found: Record<string, number> = {};
    for (const arg of args) {
        const [kind = "", count = "", ...extra] = arg.split("=");
        if (!KIND.test(kind) || !COUNT.test(count) || extra.length > 0) {
            return {
                problem: `suwgate garden-ran: '${arg}' is not <kind>=<count>: a kind is a kebab-case word (docs, gate-config) and a count a whole number from 0, e.g. docs=3`,
            };
        }
        if (kind in found) return { problem: `suwgate garden-ran: the kind '${kind}' is given twice: give each kind once` };
        found[kind] = Number(count);
    }
    return { found };
}

export function recordGarden(file: string, trace: GardenTrace): void {
    appendFileSync(file, `${JSON.stringify(trace)}\n`);
}

function asTrace(value: unknown): GardenTrace | null {
    if (typeof value !== "object" || value === null) return null;
    const { at, branch, found } = value as Record<string, unknown>;
    if (typeof at !== "string" || Number.isNaN(Date.parse(at)) || typeof branch !== "string") return null;
    if (typeof found !== "object" || found === null || Array.isArray(found)) return null;
    const counts = Object.entries(found);
    if (!counts.every(([kind, count]) => KIND.test(kind) && Number.isInteger(count) && count >= 0)) return null;
    return { at, branch, found: Object.fromEntries(counts) };
}

export function gardenTraces(file: string | null): GardenTrace[] {
    if (file === null) return [];
    let text: string;
    try {
        text = readFileSync(file, "utf8");
    } catch {
        return [];
    }
    return text.split("\n").flatMap((line) => {
        try {
            const trace = asTrace(JSON.parse(line));
            return trace === null ? [] : [trace];
        } catch {
            return [];
        }
    });
}

export function lastGarden(file: string | null): GardenTrace | null {
    return gardenTraces(file).at(-1) ?? null;
}
