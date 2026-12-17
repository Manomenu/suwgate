import { describe, expect, it } from "vitest";

import { composePostgres, durationSeconds, pgIsReadyBound } from "./composePostgres.ts";
import { findingsOf, shown } from "./testRepository.ts";

const RAISED = '    command: ["postgres", "-c", "max_connections=400"]\n';

function db(healthcheck: string, command = RAISED, image = "docker.io/library/postgres:17.12"): string {
    return `services:\n  db:\n    image: ${image}\n${command}${healthcheck}`;
}

const TEMPLATE_HEALTHCHECK =
    '    healthcheck:\n      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U $${POSTGRES_USER} -d $${POSTGRES_DB}"]\n      interval: 5s\n      timeout: "3s"\n';
const BOUNDED_HEALTHCHECK =
    '    healthcheck:\n      test: ["CMD-SHELL", "pg_isready -t 2 -h 127.0.0.1 -U $${POSTGRES_USER}"]\n      interval: 5s\n      timeout: "10s"\n';

describe("compose-postgres", () => {
    it.each([
        ["pg_isready -h 127.0.0.1", Number.POSITIVE_INFINITY],
        ["pg_isready -t 2 -h 127.0.0.1", 2],
        ["pg_isready -h 127.0.0.1 -t5", 5],
        ["pg_isready --timeout=3", 3],
        ["pg_isready -t 0", Number.POSITIVE_INFINITY],
        ["curl -f http://localhost", null],
    ])("reads the own bound of %s", (test, expected) => {
        expect(pgIsReadyBound(test)).toBe(expected);
    });

    it.each([
        ["10s", 10],
        ["1m30s", 90],
        ["500ms", 0.5],
        ["ten", null],
    ])("reads the duration %s", (text, expected) => {
        expect(durationSeconds(text)).toBe(expected);
    });

    it("AC-shared-test-database-2: a pg_isready without its own bound shorter than the healthcheck's timeout is red, with the service's line and the fix", async () => {
        const findings = await findingsOf(composePostgres, { "compose.yaml": db(TEMPLATE_HEALTHCHECK) });

        expect(shown(findings)).toEqual(["compose.yaml:2"]);
        expect(findings[0]?.message).toContain("give it its own shorter bound, e.g. pg_isready -t 2");
    });

    it("AC-shared-test-database-2: a bound not shorter than the timeout is red, a shorter one passes", async () => {
        const equal = BOUNDED_HEALTHCHECK.replace('"10s"', '"2s"');
        expect(shown(await findingsOf(composePostgres, { "compose.yaml": db(equal) }))).toEqual(["compose.yaml:2"]);
        expect(await findingsOf(composePostgres, { "compose.yaml": db(BOUNDED_HEALTHCHECK) })).toEqual([]);
    });

    it("AC-shared-test-database-2: the array form and the default timeout of 30s count", async () => {
        const array = '    healthcheck:\n      test: ["CMD", "pg_isready", "-t", "2", "-U", "app"]\n';
        expect(await findingsOf(composePostgres, { "compose.yaml": db(array) })).toEqual([]);
        const unbounded = '    healthcheck:\n      test: ["CMD", "pg_isready", "-U", "app"]\n';
        expect(shown(await findingsOf(composePostgres, { "compose.yaml": db(unbounded) }))).toEqual(["compose.yaml:2"]);
    });

    it("AC-shared-test-database-3: a PostgreSQL service with fewer than 400 connections is red, with the fix", async () => {
        const defaults = await findingsOf(composePostgres, { "compose.yaml": db(BOUNDED_HEALTHCHECK, "") });
        expect(shown(defaults)).toEqual(["compose.yaml:2"]);
        expect(defaults[0]?.message).toContain('command: ["postgres", "-c", "max_connections=400"]');

        const low = db(BOUNDED_HEALTHCHECK, "    command: postgres -c max_connections=200\n");
        expect(shown(await findingsOf(composePostgres, { "compose.yaml": low }))).toEqual(["compose.yaml:2"]);
    });

    it("AC-shared-test-database-3: a pgvector image and a service known only by its pg_isready are PostgreSQL too", async () => {
        const pgvector = db("", "", "docker.io/pgvector/pgvector:0.8.7-pg17-trixie");
        expect(shown(await findingsOf(composePostgres, { "compose.yaml": pgvector }))).toEqual(["compose.yaml:2"]);
        const unnamed = db(BOUNDED_HEALTHCHECK, "", "registry.example/db:1");
        expect(shown(await findingsOf(composePostgres, { "compose.yaml": unnamed }))).toEqual(["compose.yaml:2"]);
    });

    it("AC-shared-test-database-2: a timeout that is not a duration is red, saying so", async () => {
        const bare = BOUNDED_HEALTHCHECK.replace('"10s"', "10");
        const findings = await findingsOf(composePostgres, { "compose.yaml": db(bare) });
        expect(shown(findings)).toEqual(["compose.yaml:2"]);
        expect(findings[0]?.message).toContain('timeout "10" is not a duration');
    });

    it.each(["postgrest/postgrest:v12.2.0", "quay.io/prometheuscommunity/postgres-exporter:v0.15.0"])(
        "leaves %s alone, which is not PostgreSQL",
        async (image) => {
            const service = `services:\n  api:\n    image: ${image}\n`;
            expect(await findingsOf(composePostgres, { "compose.yaml": service })).toEqual([]);
        },
    );

    it("leaves other services and other files alone", async () => {
        const files = {
            "compose.yaml": "services:\n  web:\n    image: nginx:1.27\n    healthcheck:\n      test: curl -f http://localhost\n",
            "other.yaml": db(TEMPLATE_HEALTHCHECK, ""),
        };
        expect(await findingsOf(composePostgres, files)).toEqual([]);
    });
});
