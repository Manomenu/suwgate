import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

const HOST = "127.0.0.1";
const LOCAL_NAMES = ["127.0.0.1", "localhost"];

export interface DashboardServerOptions {
    port: number;
    fallbacks: number;
    page: () => Promise<string>;
    fingerprint: () => string;
}

export interface DashboardServer {
    port: number;
    close: () => Promise<void>;
}

function reply(response: ServerResponse, status: number, type: string, body: string): void {
    response.writeHead(status, {
        "content-type": `${type}; charset=utf-8`,
        "cache-control": "no-store",
        ...(status === 405 ? { allow: "GET" } : {}),
    });
    response.end(body);
}

function fromThisMachine(request: IncomingMessage): boolean {
    const address = request.socket.remoteAddress ?? "";
    const host = (request.headers.host ?? "").replace(/:\d+$/, "");
    return (address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1") && LOCAL_NAMES.includes(host);
}

function handler(options: DashboardServerOptions) {
    return (request: IncomingMessage, response: ServerResponse): void => {
        const pathname = new URL(request.url ?? "/", `http://${HOST}`).pathname;
        if (!fromThisMachine(request)) {
            reply(response, 403, "text/plain", "this page answers only requests from this machine");
        } else if (request.method !== "GET") {
            reply(response, 405, "text/plain", "only GET");
        } else if (pathname === "/version") {
            reply(response, 200, "text/plain", options.fingerprint());
        } else if (pathname !== "/") {
            reply(response, 404, "text/plain", "not found");
        } else {
            serveRoot(options, response);
        }
    };
}

function serveRoot(options: DashboardServerOptions, response: ServerResponse): void {
    const version = options.fingerprint();
    options
        .page()
        .then((html) => reply(response, 200, "text/html", html.replace('data-version=""', `data-version="${version}"`)))
        .catch((error: unknown) => reply(response, 500, "text/plain", error instanceof Error ? error.message : String(error)));
}

function listen(server: Server, port: number): Promise<"listening" | "in use"> {
    return new Promise((resolve, reject) => {
        const failed = (error: NodeJS.ErrnoException) => (error.code === "EADDRINUSE" ? resolve("in use") : reject(error));
        server.once("error", failed);
        server.listen(port, HOST, () => {
            server.off("error", failed);
            resolve("listening");
        });
    });
}

export async function startDashboardServer(options: DashboardServerOptions): Promise<DashboardServer> {
    const server = createServer(handler(options));
    const attempts = options.port === 0 ? 1 : options.fallbacks + 1;
    for (let offset = 0; offset < attempts; offset += 1) {
        if ((await listen(server, options.port + offset)) === "listening") {
            const address = server.address();
            return {
                port: typeof address === "object" && address !== null ? address.port : options.port + offset,
                close: () =>
                    new Promise<void>((resolve) => {
                        server.close(() => resolve());
                        server.closeAllConnections();
                    }),
            };
        }
    }
    throw new Error(
        `suwgate dashboard: the ports ${options.port} to ${options.port + options.fallbacks} are all in use: stop what holds them or pass --port <n>`,
    );
}
