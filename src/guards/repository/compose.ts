import { isMap, isNode, LineCounter, parseDocument, type Pair } from "yaml";

import { baseName } from "./text.ts";

const COMPOSE_FILE = /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/;

export function isComposeFile(file: string): boolean {
    return COMPOSE_FILE.test(baseName(file));
}

export function composeServices(text: string): { services: Pair[]; lineOf: (node: unknown) => number | undefined } {
    const lineCounter = new LineCounter();
    const services = parseDocument(text, { lineCounter }).get("services", true);
    const lineOf = (node: unknown) => {
        const start = isNode(node) ? node.range?.[0] : undefined;
        return start === undefined ? undefined : lineCounter.linePos(start).line;
    };
    return { services: isMap(services) ? services.items : [], lineOf };
}
