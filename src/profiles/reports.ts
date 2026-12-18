import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

export type ReportFormat = "vitest" | "playwright" | "xunit";

export const REPORT_FILE: Readonly<Record<ReportFormat, string>> = {
    vitest: "vitest.json",
    playwright: "playwright.json",
    xunit: "results",
};

export function reportLocation(run: string, step: string, format: ReportFormat): string {
    return path.join(run, step, REPORT_FILE[format]);
}

export interface FailedTest {
    name: string;
    message: string;
}

export interface TestRun {
    executed: number;
    passed: string[];
}

export interface TestTime {
    seconds: number;
    name: string;
}

interface VitestAssertion {
    fullName?: string;
    status?: string;
    duration?: number | null;
    failureMessages?: string[];
}

interface VitestReport {
    testResults?: { assertionResults?: VitestAssertion[] }[];
}

interface PlaywrightSpec {
    title?: string;
    tests?: { status?: string; results?: { duration?: number; error?: { message?: string } }[] }[];
}

interface PlaywrightSuite {
    title?: string;
    file?: string;
    specs?: PlaywrightSpec[];
    suites?: PlaywrightSuite[];
}

interface PlaywrightReport {
    suites?: PlaywrightSuite[];
}

const XUNIT_TEST = /<test\b([^>]*?)(?:\/>|>([\s\S]*?)<\/test>)/g;

const CRITERION_TRAIT = /<trait\s+name="criterion"\s+value="([^"]*)"/g;

export function vitestRun(report: VitestReport): TestRun {
    const assertions = (report.testResults ?? []).flatMap((file) => file.assertionResults ?? []);
    return {
        executed: assertions.filter((assertion) => assertion.status === "passed" || assertion.status === "failed").length,
        passed: assertions.filter((assertion) => assertion.status === "passed").map((assertion) => assertion.fullName ?? ""),
    };
}

interface Spec {
    title: string;
    statuses: string[];
    milliseconds: number;
    message: string;
}

function specsOf(suite: PlaywrightSuite, titles: readonly string[]): Spec[] {
    const own = suite.file === undefined || suite.title !== suite.file ? [...titles, suite.title ?? ""] : titles;
    return [
        ...(suite.specs ?? []).map((spec) => ({
            title: [...own, spec.title ?? ""].filter((title) => title !== "").join(" "),
            statuses: (spec.tests ?? []).map((test) => test.status ?? ""),
            milliseconds: (spec.tests ?? []).flatMap((test) => test.results ?? []).reduce((sum, result) => sum + (result.duration ?? 0), 0),
            message:
                (spec.tests ?? []).flatMap((test) => test.results ?? []).find((result) => result.error?.message !== undefined)?.error
                    ?.message ?? "",
        })),
        ...(suite.suites ?? []).flatMap((inner) => specsOf(inner, own)),
    ];
}

export function playwrightRun(report: PlaywrightReport): TestRun {
    const specs = (report.suites ?? []).flatMap((suite) => specsOf(suite, []));
    return {
        executed: specs.filter((spec) => spec.statuses.some((status) => status !== "skipped")).length,
        passed: specs
            .filter((spec) => spec.statuses.length > 0 && spec.statuses.every((status) => status === "expected" || status === "flaky"))
            .map((spec) => spec.title),
    };
}

export function xunitRun(xml: string): TestRun {
    const tests = [...xml.matchAll(XUNIT_TEST)].map((match) => ({
        result: /\bresult="([^"]*)"/.exec(match[1] ?? "")?.[1] ?? "",
        criteria: [...(match[2] ?? "").matchAll(CRITERION_TRAIT)].map((trait) => trait[1] ?? ""),
    }));
    return {
        executed: tests.filter((test) => test.result === "Pass" || test.result === "Fail").length,
        passed: tests.filter((test) => test.result === "Pass").flatMap((test) => test.criteria.map((id) => `${id}:`)),
    };
}

const MILLISECONDS = 1000;

const JUNIT_CASE = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;

export interface JunitCase {
    name: string;
    skipped: boolean;
    failed: boolean;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function unescaped(value: string): string {
    return value.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|(\w+));/g, (entity: string, decimal?: string, hex?: string, named?: string) => {
        if (decimal !== undefined) return String.fromCodePoint(Number(decimal));
        if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
        return ENTITIES[named ?? ""] ?? entity;
    });
}

export function junitCases(xml: string): JunitCase[] | null {
    if (!/<testsuites?\b/.test(xml)) return null;
    return Array.from(xml.matchAll(JUNIT_CASE), (tag) => {
        const body = tag[2] ?? "";
        const name = /\bname="([^"]*)"/.exec(tag[1] ?? "")?.[1];
        return {
            name: name === undefined ? "(unnamed scenario)" : unescaped(name),
            skipped: /<skipped\b/.test(body),
            failed: /<(failure|error)\b/.test(body),
        };
    });
}

export function vitestTimes(report: VitestReport): TestTime[] {
    return (report.testResults ?? [])
        .flatMap((file) => file.assertionResults ?? [])
        .filter((assertion) => assertion.status === "passed" || assertion.status === "failed")
        .map((assertion) => ({ seconds: (assertion.duration ?? 0) / MILLISECONDS, name: assertion.fullName ?? "" }));
}

export function playwrightTimes(report: PlaywrightReport): TestTime[] {
    return (report.suites ?? [])
        .flatMap((suite) => specsOf(suite, []))
        .filter((spec) => spec.statuses.some((status) => status !== "skipped"))
        .map((spec) => ({ seconds: spec.milliseconds / MILLISECONDS, name: spec.title }));
}

export function xunitTimes(xml: string): TestTime[] {
    return Array.from(xml.matchAll(XUNIT_TEST), (tag) => {
        const attribute = (name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag[1] ?? "")?.[1];
        return { name: attribute("name"), time: attribute("time"), result: attribute("result") };
    }).flatMap(({ name, time, result }) =>
        name === undefined || time === undefined || (result !== "Pass" && result !== "Fail")
            ? []
            : [{ seconds: Number(time), name: unescaped(name) }],
    );
}

export function files(location: string, extension: string): string[] {
    if (!existsSync(location)) return [];
    return readdirSync(location)
        .filter((file) => file.endsWith(extension))
        .map((file) => path.join(location, file));
}

export function readRun(format: ReportFormat, location: string): TestRun | null {
    if (format === "xunit") {
        const reports = files(location, ".xml");
        if (reports.length === 0) return null;
        const runs = reports.map((report) => xunitRun(readFileSync(report, "utf8")));
        return { executed: runs.reduce((sum, run) => sum + run.executed, 0), passed: runs.flatMap((run) => run.passed) };
    }
    if (!existsSync(location)) return null;
    const report = JSON.parse(readFileSync(location, "utf8")) as object;
    return format === "vitest" ? vitestRun(report) : playwrightRun(report);
}

const FAILED_SHOWN = 20;
const NAME_LENGTH = 200;

function vitestFailed(report: VitestReport): FailedTest[] {
    return (report.testResults ?? [])
        .flatMap((file) => file.assertionResults ?? [])
        .filter((assertion) => assertion.status === "failed")
        .map((assertion) => ({ name: assertion.fullName ?? "", message: assertion.failureMessages?.[0] ?? "" }));
}

function playwrightFailed(report: PlaywrightReport): FailedTest[] {
    return (report.suites ?? [])
        .flatMap((suite) => specsOf(suite, []))
        .filter((spec) => spec.statuses.some((status) => status === "unexpected"))
        .map((spec) => ({ name: spec.title, message: spec.message }));
}

const XUNIT_MESSAGE = /<message>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))<\/message>/;

function xunitFailed(xml: string): FailedTest[] {
    return Array.from(xml.matchAll(XUNIT_TEST), (tag) => ({ attributes: tag[1] ?? "", body: tag[2] ?? "" }))
        .filter(({ attributes }) => /\bresult="Fail"/.test(attributes))
        .map(({ attributes, body }) => {
            const message = XUNIT_MESSAGE.exec(body);
            return {
                name: unescaped(/\bname="([^"]*)"/.exec(attributes)?.[1] ?? ""),
                message: message?.[1] ?? unescaped(message?.[2] ?? ""),
            };
        });
}

function parsed(file: string): object {
    if (!existsSync(file)) return {};
    try {
        return (JSON.parse(readFileSync(file, "utf8")) as object | null) ?? {};
    } catch {
        return {};
    }
}

export function failedTests(run: string, step: string): FailedTest[] {
    return [
        ...vitestFailed(parsed(reportLocation(run, step, "vitest"))),
        ...playwrightFailed(parsed(reportLocation(run, step, "playwright"))),
        ...files(reportLocation(run, step, "xunit"), ".xml").flatMap((report) => xunitFailed(readFileSync(report, "utf8"))),
    ]
        .filter((test) => test.name !== "")
        .slice(0, FAILED_SHOWN)
        .map((test) => ({ ...test, name: test.name.slice(0, NAME_LENGTH) }));
}

function reportFiles(run: string, step: string): string[] {
    return (["vitest", "playwright", "xunit"] as const).map((format) => reportLocation(run, step, format));
}

export function clearReports(run: string, step: string): void {
    for (const location of reportFiles(run, step)) rmSync(location, { recursive: true, force: true });
}

function regexAlternatives(names: readonly string[]): string {
    return `(${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`;
}

function xunitMethod(name: string): string {
    return name.replace(/\(.*$/s, "");
}

export function rerunArguments(run: string, step: string): string[] {
    const named = (tests: readonly FailedTest[]) => tests.map((test) => test.name).filter((name) => name !== "");
    const vitest = named(vitestFailed(parsed(reportLocation(run, step, "vitest"))));
    if (vitest.length > 0) return ["-t", regexAlternatives(vitest)];
    const playwright = named(playwrightFailed(parsed(reportLocation(run, step, "playwright"))));
    if (playwright.length > 0) return ["--grep", regexAlternatives(playwright)];
    const xunit = named(
        files(reportLocation(run, step, "xunit"), ".xml").flatMap((report) => xunitFailed(readFileSync(report, "utf8"))),
    ).map(xunitMethod);
    return xunit.length === 0 ? [] : ["--filter-method", ...new Set(xunit)];
}

export function executedTests(run: string, step: string): number | null {
    const runs = (["vitest", "playwright", "xunit"] as const).flatMap((format) => {
        try {
            return readRun(format, reportLocation(run, step, format)) ?? [];
        } catch {
            return [];
        }
    });
    return runs.length === 0 ? null : runs.reduce((sum, one) => sum + one.executed, 0);
}

export function passedTests(run: string, step: string): string[] {
    const vitest = (parsed(reportLocation(run, step, "vitest")) as VitestReport).testResults ?? [];
    const playwright = (parsed(reportLocation(run, step, "playwright")) as PlaywrightReport).suites ?? [];
    return [
        ...vitest
            .flatMap((file) => file.assertionResults ?? [])
            .filter((one) => one.status === "passed")
            .map((one) => one.fullName ?? ""),
        ...playwright
            .flatMap((suite) => specsOf(suite, []))
            .filter((spec) => spec.statuses.length > 0 && spec.statuses.every((status) => status === "expected" || status === "flaky"))
            .map((spec) => spec.title),
        ...files(reportLocation(run, step, "xunit"), ".xml").flatMap((report) =>
            Array.from(readFileSync(report, "utf8").matchAll(XUNIT_TEST), (tag) => tag[1] ?? "")
                .filter((attributes) => /\bresult="Pass"/.test(attributes))
                .map((attributes) => unescaped(/\bname="([^"]*)"/.exec(attributes)?.[1] ?? "")),
        ),
    ]
        .filter((name) => name !== "")
        .map((name) => name.slice(0, NAME_LENGTH));
}

export function readTimes(format: ReportFormat, location: string): TestTime[] | null {
    if (format === "xunit") {
        const reports = files(location, ".xml");
        return reports.length === 0 ? null : reports.flatMap((report) => xunitTimes(readFileSync(report, "utf8")));
    }
    if (!existsSync(location)) return null;
    const report = JSON.parse(readFileSync(location, "utf8")) as object;
    return format === "vitest" ? vitestTimes(report) : playwrightTimes(report);
}
