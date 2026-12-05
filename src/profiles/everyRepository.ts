import type { Step } from "../gate/contract.ts";
import { criteriaStep } from "./criteria.ts";
import { criteriaRanStep } from "./criteriaRan.ts";
import { composeFile } from "./database.ts";
import { quoted, withChanged } from "./shell.ts";

const SHELL_SCRIPT = /\.sh$|^\.githooks\/[^/]+$/;

const WITHOUT_LINKED_WORKTREES = [
    "[extend]",
    "useDefault = true",
    "[[allowlists]]",
    'description = "the linked worktrees of Claude Code: each is a checkout of its own, scanned by its own gate"',
    'paths = ["^\\\\.claude/worktrees/"]',
].join("\n");

const DEFAULT_CONFIG_WITHOUT_LINKED_WORKTREES = `if [ ! -f .gitleaks.toml ] && [ -z "\${GITLEAKS_CONFIG:-}\${GITLEAKS_CONFIG_TOML:-}" ]; then export GITLEAKS_CONFIG_TOML=${quoted(WITHOUT_LINKED_WORKTREES)}; fi`;

export const everyRepositorySteps: readonly Step[] = [
    {
        id: "compose",
        title: "the compose stack resolves, with and without the db profile (docker compose config)",
        needs: ["docker"],
        run: (context) => (composeFile(context) ? "docker compose config --quiet && docker compose --profile db config --quiet" : null),
        limitSeconds: 120,
    },
    criteriaStep,
    criteriaRanStep,
    {
        id: "shellcheck",
        title: "shell scripts (shellcheck)",
        needs: ["shellcheck"],
        run: "git ls-files --cached --others --exclude-standard -z -- '*.sh' '.githooks/*' | xargs -0 -r shellcheck -S warning",
        quick: (context) => withChanged(context, SHELL_SCRIPT, "shellcheck -S warning"),
        limitSeconds: 120,
    },
    {
        id: "gitleaks",
        title: "secrets in git and in the working tree (gitleaks)",
        needs: ["gitleaks"],
        run: `${DEFAULT_CONFIG_WITHOUT_LINKED_WORKTREES}; ${[
            "if git rev-parse --verify -q HEAD >/dev/null; then gitleaks git . --no-banner --redact --log-level warn; fi",
            "gitleaks dir . --no-banner --redact --log-level warn --max-target-megabytes 1",
        ].join(" && ")}`,
        limitSeconds: 300,
    },
];
