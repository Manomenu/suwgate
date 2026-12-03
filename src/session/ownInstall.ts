import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const PACKAGE = "@maniumek/suwgate";

export interface OwnInstall {
    cli: string | null;
    declaredIn: string | null;
}

function manifest(file: string): Record<string, unknown> | null {
    try {
        return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    } catch {
        return null;
    }
}

function declares(folder: string): boolean {
    const own = manifest(path.join(folder, "package.json"));
    return ["dependencies", "devDependencies"].some((field) => {
        const listed = own?.[field];
        return typeof listed === "object" && listed !== null && PACKAGE in listed;
    });
}

function cliOf(folder: string): string | null {
    const installed = path.join(folder, "node_modules", PACKAGE);
    const bin = manifest(path.join(installed, "package.json"))?.["bin"];
    const entry = typeof bin === "object" && bin !== null ? (bin as Record<string, unknown>)["suwgate"] : bin;
    if (typeof entry !== "string") return null;
    const cli = path.join(installed, entry);
    return existsSync(cli) ? cli : null;
}

function folders(root: string): string[] {
    const inner = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
        .map((entry) => path.join(root, entry.name));
    return [root, ...inner.toSorted()];
}

export function findOwnInstall(root: string): OwnInstall {
    const declaring = folders(root).filter(declares);
    const cli = declaring.map(cliOf).find((found) => found !== null) ?? null;
    return { cli, declaredIn: declaring[0] ?? null };
}
