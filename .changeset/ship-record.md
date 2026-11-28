---
"@maniumek/suwgate": minor
---

New `suwgate ship`: on a clean tree it runs the quick gate and the e2e tests whose files changed on the branch, then records the tree. New hooks `suwgate hook pre-push` (git, add `.githooks/pre-push` running it) and `suwgate hook guard-pr` (Claude Code PreToolUse for Bash) refuse a push or a pull request whose tree has no ship record; guard-pr also refuses `--no-verify`. A repository adopts it with `.githooks/pre-push` and a PreToolUse entry for Bash in `.claude/settings.json`; a person without the agent plugin runs `suwgate ship` before pushing. `settings.hooks.prCommands` lists more commands guard-pr refuses.
