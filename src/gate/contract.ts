export const PROFILES = ["web", "library", "dotnet", "database"] as const;

export type Profile = (typeof PROFILES)[number];

export interface CodeLayout {
    profiles: readonly Profile[];
    directories: Readonly<Partial<Record<Profile, string>>>;
}

const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte)$/;

const CODE: Readonly<Record<Profile, RegExp>> = { web: SCRIPT, library: SCRIPT, dotnet: /\.cs$/, database: /\.sql$/ };

const NOT_PRODUCT = /(?:^|\/)(?:[^/]*\.Tests?|tests?|__tests__|e2e)\/|\.(?:test|spec|e2e|stories|config)\.[^/]+$|(?:^|\/)\.[^/]*$/;

export function isProductCode(file: string, layout: CodeLayout): boolean {
    if (NOT_PRODUCT.test(file)) return false;
    return layout.profiles.some((profile) => {
        const directory = layout.directories[profile]?.replace(/\/+$/, "");
        return CODE[profile].test(file) && (directory === undefined || directory === "." || file.startsWith(`${directory}/`));
    });
}

export const CRITERIA_FILE = "criteria.json";

export function specsFolderOf(criteria: string | null): string {
    try {
        const specs = criteria === null ? undefined : (JSON.parse(criteria) as { specs?: unknown }).specs;
        return (typeof specs === "string" ? specs : "docs/visual/spec").replace(/\/+$/, "");
    } catch {
        return "docs/visual/spec";
    }
}

export interface Finding {
    target: string;
    message: string;
    line?: number;
}

export interface GuardException {
    guard: string;
    target: string;
    reason: string;
    message?: string;
    once?: boolean;
}

export interface GuardContext {
    root: string;
    files: readonly string[];
    profiles: readonly Profile[];
    directories: Readonly<Partial<Record<Profile, string>>>;
    exceptions: readonly GuardException[];
    settings: unknown;
    read(file: string): string;
}

export interface DotnetGuard {
    id: string;
    profile: Profile;
    settingsSchema?: object;
}

export interface Guard {
    id: string;
    description: string;
    profiles: readonly Profile[] | "every";
    set?: string;
    quick?: boolean;
    settingsSchema?: object;
    check(context: GuardContext): readonly Finding[] | Promise<readonly Finding[]>;
}

export interface StepContext {
    root: string;
    cwd: string;
    quick: boolean;
    profiles: readonly Profile[];
    directories: Readonly<Partial<Record<Profile, string>>>;
    skippedSteps: readonly string[];
    skippedGuards: readonly string[];
    settings: Readonly<Record<string, unknown>>;
    changed(): readonly string[];
}

export const HOLDOUT_STEP = "holdout";

export interface Holdout {
    run: string;
    after?: string[];
    limitSeconds?: number;
}

export interface Skip {
    skip: string;
}

export type Run = string | ((context: StepContext) => string | null | Skip);

export interface Step {
    id: string;
    title: string;
    run: Run;
    quick?: Run | true;
    profile?: Profile;
    needs?: readonly string[];
    after?: readonly string[];
    orderAfter?: readonly string[];
    limitSeconds?: number;
    settingsSchema?: object;
    args?: string;
}

export const GARDEN_FILE = "suwgate-garden.yml";

interface Workaround {
    symbol: string;
    file: string;
    reason: string;
    since: string;
    checked: string;
}

export interface UnbackedNumber {
    number: string;
    file: string;
    context: string;
    since: string;
    proposal: "ask" | "remove" | "back";
}

interface UnguardedPromise {
    promise: string;
    file: string;
    context: string;
    since: string;
    waitsFor: string;
}

export interface GardenRegistry {
    workarounds: Workaround[];
    numbers: UnbackedNumber[];
    promises: UnguardedPromise[];
}
