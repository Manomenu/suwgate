import { spawn } from "node:child_process";

export interface Opener {
    command: string;
    args: string[];
}

export function openerOf(platform: NodeJS.Platform, file: string): Opener {
    if (platform === "darwin") return { command: "open", args: [file] };
    if (platform === "win32") return { command: "cmd", args: ["/c", "start", "", file] };
    return { command: "xdg-open", args: [file] };
}

export function openInBrowser(file: string, opener: Opener = openerOf(process.platform, file)): Promise<boolean> {
    return new Promise((resolve) => {
        const child = spawn(opener.command, opener.args, { detached: true, stdio: "ignore" });
        child.once("error", () => resolve(false));
        child.once("spawn", () => {
            child.unref();
            resolve(true);
        });
    });
}
