import type { Finding, Guard } from "../../gate/contract.ts";
import { numberedLines, RECIPE } from "./text.ts";

const BLOCKS =
    "It is built from blocks given as arguments, one block per thing a person does or sees on a screen (open a path, type into a field, " +
    "click a button, wait for a text), so each run shows exactly the interaction its page is about and none is a fixed tour of the app. " +
    "General blocks live in one file; a feature's own blocks, built from the general ones, in that feature's file. " +
    "It drives a real browser against the app running locally, writes its files under .artifacts/, and a block that cannot run stops it with what is missing. " +
    "Its --help explains this idea, lists every block from the code and says how to add one. " +
    "It is not a test: it proves nothing to the gate and never runs in CI; its files only go into a page the owner reads (a PR proof, a recap). " +
    "Name the recipe in AGENTS.md as the one way to make these files. The example, end to end: Myapp.Web/record/ of solid-dotnet-app-tpl. " +
    "This is a proposal for the developer, not a fix to make silently: propose it, and when the app has no screen worth showing, " +
    "guards.skip in suwgate.yml takes media-recipes out, with the reason";

const RECIPES: Readonly<Record<string, string>> = {
    record: "the justfile has no recipe record: add just record, this app's own recorder, which makes a video of an interaction with the app.",
    screenshot:
        "the justfile has no recipe screenshot: add just screenshot, which walks the app to a state with the same blocks as just record and saves a picture of it, without a video.",
};

export const mediaRecipes: Guard = {
    id: "media-recipes",
    description:
        "A web app has the recipes just record and just screenshot: its own tools, built from blocks, that make the videos and pictures of the locally running app for a PR proof or a recap",
    profiles: ["web"],
    set: "stack",
    check(context) {
        const justfile = context.files.includes("justfile") ? context.read("justfile") : "";
        const recipes = new Set(numberedLines(justfile).map(({ text }) => RECIPE.exec(text)?.[1]));
        return Object.entries(RECIPES)
            .filter(([name]) => !recipes.has(name))
            .map(([, missing]): Finding => ({ target: "justfile", message: `${missing} ${BLOCKS}` }));
    },
};
