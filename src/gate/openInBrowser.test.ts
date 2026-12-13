import { describe, expect, it } from "vitest";
import { openerOf, openInBrowser } from "./openInBrowser.ts";

describe("opening a page in the browser", () => {
    it("uses the opener of each platform", () => {
        expect(openerOf("linux", "/a.html")).toEqual({ command: "xdg-open", args: ["/a.html"] });
        expect(openerOf("darwin", "/a.html")).toEqual({ command: "open", args: ["/a.html"] });
        expect(openerOf("win32", "C:\\a.html")).toEqual({ command: "cmd", args: ["/c", "start", "", "C:\\a.html"] });
    });

    it("says it could not open the page when the opener does not exist", async () => {
        expect(await openInBrowser("/a.html", { command: "suwgate-no-such-opener", args: [] })).toBe(false);
    });
});
