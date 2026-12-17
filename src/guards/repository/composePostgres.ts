import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node, type YAMLMap } from "yaml";

import type { Finding, Guard } from "../../gate/contract.ts";
import { baseName } from "./text.ts";

const COMPOSE_FILE = /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/;
const POSTGRES_IMAGE = /(^|\/)(postgres|pgvector|postgis)[^/]*$/;
const DEFAULT_HEALTHCHECK_SECONDS = 30;
export const MIN_CONNECTIONS = 400;
const DURATION_PART = /(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g;
const UNIT_SECONDS: Readonly<Record<string, number>> = { ns: 1e-9, us: 1e-6, µs: 1e-6, ms: 1e-3, s: 1, m: 60, h: 3600 };

export function durationSeconds(text: string): number | null {
    const parts = [...text.matchAll(DURATION_PART)];
    if (parts.length === 0 || parts.map((part) => part[0]).join("") !== text.trim()) return null;
    return parts.reduce((sum, part) => sum + Number(part[1]) * (UNIT_SECONDS[part[2] ?? ""] ?? 0), 0);
}

function words(node: unknown): string {
    if (isScalar(node)) return String(node.value);
    if (isSeq(node)) return node.items.map((item) => (isScalar(item) ? String(item.value) : "")).join(" ");
    return "";
}

export function pgIsReadyBound(test: string): number | null {
    const match = /pg_isready\b(.*)/.exec(test);
    if (match === null) return null;
    const bound = /(?:^|\s)(?:-t\s*|--timeout[=\s]+)(\d+)/.exec(match[1] ?? "");
    const seconds = bound === null ? 0 : Number(bound[1]);
    return seconds > 0 ? seconds : Number.POSITIVE_INFINITY;
}

function imageName(service: YAMLMap): string {
    const image: unknown = service.get("image");
    return typeof image === "string" ? (image.split("@")[0] ?? "").replace(/:[^/:]*$/, "") : "";
}

function lineOf(node: Node | undefined, lineCounter: LineCounter): number | undefined {
    const start = node?.range?.[0];
    return start === undefined ? undefined : lineCounter.linePos(start).line;
}

function healthcheckOf(service: YAMLMap): YAMLMap | null {
    const healthcheck = service.get("healthcheck", true);
    return isMap(healthcheck) ? healthcheck : null;
}

function healthcheckBound(service: YAMLMap): number | null {
    return pgIsReadyBound(words(healthcheckOf(service)?.get("test", true)));
}

function healthcheckProblem(service: YAMLMap): string | null {
    const bound = healthcheckBound(service);
    if (bound === null) return null;
    const timeout = words(healthcheckOf(service)?.get("timeout", true));
    const limit = timeout === "" ? DEFAULT_HEALTHCHECK_SECONDS : durationSeconds(timeout);
    if (limit !== null && bound < limit) return null;
    const shown = bound === Number.POSITIVE_INFINITY ? "no bound of its own" : `its own bound of ${bound}s`;
    return `the healthcheck's pg_isready has ${shown}, not shorter than the healthcheck's timeout (${timeout === "" ? `${DEFAULT_HEALTHCHECK_SECONDS}s by default` : timeout}), so under load the container engine kills it while it holds a connection and PostgreSQL restarts every connection ("terminated by signal 13"): give it its own shorter bound, e.g. pg_isready -t 2 with timeout: 10s`;
}

function connectionsProblem(service: YAMLMap): string | null {
    const raised = /max_connections=(\d+)/.exec(words(service.get("command", true)));
    if (raised !== null && Number(raised[1]) >= MIN_CONNECTIONS) return null;
    return `PostgreSQL takes ${raised === null ? "its default of 100" : raised[1]} connections, and the tests of every checkout, their e2e servers and the dev server share this database, so it refuses them with "too many clients already": raise it, e.g. command: ["postgres", "-c", "max_connections=${MIN_CONNECTIONS}"]`;
}

export function postgresProblems(text: string): { line?: number; message: string }[] {
    const lineCounter = new LineCounter();
    const services = parseDocument(text, { lineCounter }).get("services", true);
    if (!isMap(services)) return [];
    return services.items.flatMap((item) => {
        const service = item.value;
        if (!isMap(service)) return [];
        if (!POSTGRES_IMAGE.test(imageName(service)) && healthcheckBound(service) === null) return [];
        const line = lineOf(isScalar(item.key) ? item.key : undefined, lineCounter);
        return [healthcheckProblem(service), connectionsProblem(service)]
            .filter((message) => message !== null)
            .map((message) => (line === undefined ? { message } : { line, message }));
    });
}

export const composePostgres: Guard = {
    id: "compose-postgres",
    description: `Every PostgreSQL service of a compose file bounds its healthcheck's pg_isready below the healthcheck's timeout and takes at least ${MIN_CONNECTIONS} connections`,
    profiles: "every",
    set: "stack",
    check(context) {
        return context.files
            .filter((file) => COMPOSE_FILE.test(baseName(file)))
            .flatMap((file) =>
                postgresProblems(context.read(file)).map(({ line, message }): Finding =>
                    line === undefined ? { target: file, message } : { target: file, message, line },
                ),
            );
    },
};
