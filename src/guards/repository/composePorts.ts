import { isMap, isScalar, isSeq } from "yaml";

import type { Finding, Guard } from "../../gate/contract.ts";
import { composeServices, isComposeFile } from "./compose.ts";

const LOOPBACK = "127.0.0.1";

function openPort(entry: unknown): string | null {
    if (isScalar(entry)) {
        const port = String(entry.value);
        return port.startsWith(`${LOOPBACK}:`) ? null : port;
    }
    if (isMap(entry)) {
        const hostIp = entry.get("host_ip");
        const published: unknown = entry.get("published");
        const target: unknown = entry.get("target");
        const shown = (value: unknown, fallback: string) =>
            typeof value === "string" || typeof value === "number" ? String(value) : fallback;
        return hostIp === LOOPBACK ? null : `${shown(published, "a random port")}:${shown(target, "?")}`;
    }
    return null;
}

export function openPorts(text: string): { line?: number; port: string }[] {
    const { services, lineOf } = composeServices(text);
    return services.flatMap((service) => {
        const ports = isMap(service.value) ? service.value.get("ports", true) : undefined;
        if (!isSeq(ports)) return [];
        return ports.items.flatMap((entry) => {
            const port = openPort(entry);
            if (port === null) return [];
            const line = lineOf(entry);
            return [line === undefined ? { port } : { line, port }];
        });
    });
}

export const composePorts: Guard = {
    id: "compose-ports",
    description: "Every compose file publishes its ports on the loopback (127.0.0.1) only, never on every network interface",
    profiles: "every",
    set: "stack",
    check(context) {
        return context.files.filter(isComposeFile).flatMap((file) =>
            openPorts(context.read(file)).map(({ line, port }): Finding => {
                const finding = {
                    target: file,
                    message: `${port} is published on every network interface, which puts it on the network and past the host's firewall: write "127.0.0.1:<host port>:<container port>" (or host_ip: 127.0.0.1)`,
                };
                return line === undefined ? finding : { ...finding, line };
            }),
        );
    },
};
