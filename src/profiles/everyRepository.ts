import type { Step } from "../gate/contract.ts";
import { criteriaStep } from "./criteria.ts";
import { criteriaRanStep } from "./criteriaRan.ts";
import { composeFile } from "./database.ts";
import { withChanged } from "./shell.ts";

const SHELL_SCRIPT = /\.sh$|^\.githooks\/[^/]+$/;

const GITLEAKS = "gitleaks --no-banner --redact --log-level warn";

const COMMITTABLE_CHANGES = [
    "if git rev-parse --verify -q HEAD >/dev/null; then",
    "    { git diff -z --name-only HEAD; git ls-files -z --others --exclude-standard; }",
    "else",
    "    git ls-files -z --cached --others --exclude-standard",
    "fi",
].join("\n");

const GITLEAKS_RUN = [
    "set -euo pipefail",
    `if git rev-parse --verify -q HEAD >/dev/null; then ${GITLEAKS.replace("gitleaks", "gitleaks git .")}; fi`,
    'root="$PWD"',
    'work="$(mktemp -d)"',
    "trap 'rm -rf \"$work\"' EXIT",
    "config=()",
    '[ -f .gitleaks.toml ] && config=(--config "$root/.gitleaks.toml")',
    `{
${COMMITTABLE_CHANGES}
} | while IFS= read -r -d '' file; do`,
    '    [ -f "$file" ] || continue',
    '    mkdir -p "$work/$(dirname "$file")"',
    '    cp -- "$file" "$work/$file"',
    "done",
    `cd "$work" && ${GITLEAKS.replace("gitleaks", "gitleaks dir .")} --max-target-megabytes 1 -i "$root" "\${config[@]}"`,
].join("\n");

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
        title: "secrets in git history and in the changes git could commit, never in files git ignores (gitleaks)",
        needs: ["gitleaks"],
        run: GITLEAKS_RUN,
        limitSeconds: 300,
    },
];
