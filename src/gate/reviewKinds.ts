export interface ReviewKind {
    kind: string;
    meaning: string;
}

export const OTHER_KIND = "other";

export const REVIEW_KINDS: readonly ReviewKind[] = [
    { kind: "weak test", meaning: "the code breaks a promise and its test stays green" },
    { kind: "time or order", meaning: "a test passes only on a fast machine or in one order" },
    { kind: "duplicated logic", meaning: "one rule written twice, one copy changes and the other stays old" },
    { kind: "hidden failure", meaning: "an error is caught and dropped so nobody learns of it" },
    { kind: "loose type", meaning: "a closed set of values kept as plain text so a typo passes" },
    { kind: OTHER_KIND, meaning: "none of these" },
];

export function kindOf(text: string): string {
    const wanted = text.trim().toLowerCase();
    return REVIEW_KINDS.find((entry) => entry.kind === wanted)?.kind ?? OTHER_KIND;
}

export function formatReviewKinds(): string {
    return REVIEW_KINDS.map((entry) => `- ${entry.kind}: ${entry.meaning}`).join("\n");
}
