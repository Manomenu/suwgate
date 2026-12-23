import { firstLine, type Gh } from "./ciHistory.ts";

export const PAGE_SIZE = 100;

export async function askPage(root: string, path: string, page: number, run: Gh, field?: string): Promise<unknown[] | string> {
    const separator = path.includes("?") ? "&" : "?";
    const result = await run(root, ["api", `repos/{owner}/{repo}/${path}${separator}per_page=${PAGE_SIZE}&page=${page}`]);
    if (!result.ok) return firstLine(result.stderr);
    try {
        const answer: unknown = JSON.parse(result.stdout);
        const items = field === undefined ? answer : (answer as Record<string, unknown> | null)?.[field];
        return Array.isArray(items) ? items : "GitHub answered something that is not a list";
    } catch {
        return "GitHub's answer is not JSON";
    }
}

export async function askAll(root: string, path: string, run: Gh, field?: string): Promise<unknown[] | string> {
    const found: unknown[] = [];
    for (let page = 1; ; page += 1) {
        const items = await askPage(root, path, page, run, field);
        if (typeof items === "string") return items;
        found.push(...items);
        if (items.length < PAGE_SIZE) return found;
    }
}
