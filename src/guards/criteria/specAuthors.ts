import { branchPoint, CRITERIA_FILE, git, specsFolderOf, type Finding, type Guard } from "../../gate/contract.ts";

const DRAFTS = "docs/draft/spec";

const GOAL = /<section\b[^>]*data-role="goal"[^>]*>([\s\S]*?)<\/section>/;
const LEADS = /<ul\b[^>]*\bclass="[^"]*\bleads\b[^"]*"[^>]*>([\s\S]*?)<\/ul>/g;
const LEAD = /<li\b[^>]*>([\s\S]*?)<\/li>/g;
const NOTE = /<span class="note">([\s\S]*?)<\/span>/;
const NAME = /<b>([\s\S]*?)<\/b>/;

const PROPOSALS = ["Agent's proposal", "Propozycja agenta"];
const KINDS = ["Fact", "Your decision", "Assumption", "Fakt", "Twoja decyzja", "Twoje decyzje", "Założenie", ...PROPOSALS];
const KIND = new RegExp(`^(${KINDS.join("|")})(?![\\p{L}])`, "u");

const FIX =
    'every fact of the "Cel i fakty" section is a lead whose grey note (<span class="note">) opens with its author: Fact: (Fakt:) with its source, Your decision: (Twoja decyzja:) with its reason, Assumption: (Założenie:) with how to check it, or Agent\'s proposal: (Propozycja agenta:)';

function plain(html: string): string {
    return html
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

export function authorProblems(html: string, built: boolean): string[] {
    const goal = GOAL.exec(html)?.[1] ?? "";
    const leads = [...goal.matchAll(LEADS)].flatMap((list) => [...(list[1] ?? "").matchAll(LEAD)].map((lead) => lead[1] ?? ""));
    return leads.flatMap((lead) => {
        const name = plain(NAME.exec(lead)?.[1] ?? lead).slice(0, 60);
        const note = NOTE.exec(lead);
        if (note === null) return [`the fact "${name}" has no grey note naming its author: ${FIX}`];
        const kind = KIND.exec(plain(note[1] ?? ""))?.[1];
        if (kind === undefined) return [`the note of the fact "${name}" does not open with its author: ${FIX}`];
        if (built && PROPOSALS.includes(kind)) {
            return [
                `the fact "${name}" is still an agent's proposal in a built spec: a built spec stands on the owner's approval, so ask the owner and write it as Your decision: (Twoja decyzja:) with the reason, or remove it`,
            ];
        }
        return [];
    });
}

function changedOnBranch(root: string): string[] {
    const base = branchPoint(root);
    if (base === null) return [];
    const changed = [git(root, ["diff", "--name-only", "--no-renames", base]), git(root, ["ls-files", "--others", "--exclude-standard"])];
    return [...new Set(changed.flatMap((output) => (output ?? "").split("\n").filter((line) => line !== "")))];
}

export const specAuthors: Guard = {
    id: "spec-authors",
    description:
        'Every fact of the "Cel i fakty" section of a spec changed on the branch names its author first, and a built spec holds no agent\'s proposal',
    profiles: "every",
    check(context): Finding[] {
        const built = `${specsFolderOf(context.files.includes(CRITERIA_FILE) ? context.read(CRITERIA_FILE) : null)}/`;
        const inFolder = (file: string, folder: string) => file.startsWith(folder) && file.endsWith(".html");
        return changedOnBranch(context.root)
            .filter((file) => context.files.includes(file) && (inFolder(file, built) || inFolder(file, `${DRAFTS}/`)))
            .sort()
            .flatMap((file) => authorProblems(context.read(file), inFolder(file, built)).map((message) => ({ target: file, message })));
    },
};
