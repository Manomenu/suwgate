---
name: suwgate
description: Work with suwgate, the one quality gate of a repository (steps of the profiles in suwgate.yml, repository guards, hooks), through its CLI. Use when the user mentions suwgate, the gate, a guard, suwgate.yml, a failed check or step, suwgate ship, or when a repository has a suwgate.yml and you are about to check, finish or hand in a change.
when_to_use: A repository has suwgate.yml and you run its gate, read a red step, add an exception, ship a change, or need to know which suwgate command does what; or a suwgate command is missing or fails.
---

# suwgate

suwgate is the one quality gate of a repository: `suwgate.yml` names the profiles (web, library, dotnet, database), and `suwgate check` runs their steps (typecheck, lint, tests, and so on) plus the repository guards, which keep rules about the files true. Hooks run the quick gate after every agent turn and before every commit, and refuse a push or a pull request without a ship record. Every run is recorded in the history of this machine, which `suwgate stats` and `suwgate dashboard` read.

Describes suwgate 0.25.0.

## Find the binary

Use the repository's own suwgate, never a global one: `pnpm exec suwgate` or `npx suwgate`, or the line `AGENTS.md` or the `justfile` names. In the suwgate repository itself it is `node src/cli.ts`. Below, `suwgate` stands for that.

## Commands

- `suwgate check --quick` while you work: the guards and the quick steps for what changed since master, with a time budget (`SUWGATE_QUICK_LIMIT`, 20 s). Run it before you call a change done.
- `suwgate check` runs every step: the full gate. CI runs it; an agent never does.
- `suwgate check --verbose` lists every step with its time and the whole output of a failed one.
- `suwgate step` lists the steps of the repository with their titles and the tool that takes `--` arguments.
- `suwgate step <id>` runs one step and the steps it needs (not a gate pass). `--only` runs that step alone, `--verbose` prints a passed step's output too. Arguments for the step's tool go after `--`: `suwgate step unit-tests -- -t "name"`. Use it to retry one red step.
- `suwgate ship` needs a clean working tree: runs every step of the gate except the e2e tests that did not change (and the check that needs all of them), then records the tree. Run it before a push or `gh pr create`; both are refused without that record. An agent takes a finished change to a pull request with `/suwgate:ship` (this plugin), which runs it for you.
- `suwgate stats [--days <n>] [--json]` what the gate caught: runs and red share per mode, quick gate times, slowest steps, guards by findings, guards with none. Use it before you propose a new guard or call one useless.
- `suwgate timing [--days <n>]` where the time of shipping goes: every subagent, skill and shipping step (gate, CI, pull request, recordings, merge) with its times, total, median and share, nested under the agent or skill it ran in with that one's own work, and the waiting for a person apart: permission prompts and the time between turns. The plugin's hooks record it in the background; read it when the owner asks what slows shipping down.
- `suwgate doctor` is the wall up: branch protection of the main branch through `gh`, and the hooks wired here. Read-only, needs the network.
- `suwgate dashboard [--days <n>]` writes one read-only HTML page with the whole method and prints its path. Its runs are this machine's and CI's: each call reads from GitHub only the runs of CI newer than the last one it read and keeps them 90 days; `--no-ci` reads this machine only. `--out <path>` puts it elsewhere; `--serve [--port <n>]` serves it live and runs until interrupted (background only, and only when the owner asks); `--json` prints the data as one JSON object, which is how you read it (see the `insights` skill).
- `suwgate context` prints a short map of the repository for an agent (at most 1,800 characters, local data only). The plugin's session hook runs it for you.
- `suwgate garden-ran <kind>=<count> ...` records a cleaning run (`suwgate garden-ran docs=3 guards=2`) for the dashboard. Only the garden run (`/suwgate:garden`) calls it.
- `suwgate hook guard-edit|guard-pr|stop|pre-commit|pre-push|timing` are the hooks themselves, wired by `.claude/settings.json` and `core.hooksPath`, and `timing` by this plugin. You never run them by hand.
- `suwgate dev db|logs|smoke|server|tmux|sibling|api-types|slow-tests|checkout-env` is the local stack of the repository (the `dev` section of `suwgate.yml`); `suwgate dev --help` lists each. `suwgate dev logs` says why a server failed.
- `suwgate agents-shared` writes `AGENTS.shared.md`, the shared rules, as this suwgate ships it. Run it after upgrading suwgate when the `agents-shared` guard is red.
- `suwgate verdict tests|holdout|guards|tsconfig|eslint` is what the steps call after their tool. Not for you.
- `suwgate --help` and `suwgate --version`.
- `suwgate` on the path of the machine (installed once with `npm install --global`) hands over to the version the repository pins, so type `suwgate <command>` in any folder of the repository; without the global command the binary is under `node_modules` of the folder whose `package.json` declares it.

## Besides the gate

- `guardSets` in `suwgate.yml`: guards of no set are the mechanism and always run; the set `stack` holds the owner's stack rules. No key runs every set, `guardSets: []` only the mechanism. The agent never edits `suwgate.yml`.
- `suwgate stats [--days <n>]`: what the gate caught and how long it took, from the history of runs of this machine and of the runs of CI the dashboard last read. Read it before proposing a guard or calling one useless.
- `suwgate doctor`: checks that the main branch only takes a change whose gate passed in CI. Read-only; the owner fixes what it reports.
- Holdout scenarios: tests outside the repository, run only in CI (the step `holdout`). The agent can neither read nor edit them and sees only the names of the failed scenarios. The fix is always in the behaviour, never a request to see or change a scenario, and never a test written to stand in for one. A criterion that matters most can have one besides its guardrail.

## Context at session start

The plugin's hook at session start prints `suwgate context`: a short map of how work reaches a pull request here and where the gate stands. Its other hooks only record in the background what `suwgate timing` shows. They enforce nothing; the gate's own hooks are wired per repository.

## Skills of this plugin

`/suwgate:ship` takes a finished change to a pull request (it runs in a fork that starts in the session's folder, so when the change is in a worktree or another repository, give that folder's absolute path as its first argument); `/suwgate:garden` is the weekly cleaning run; `/suwgate:doctor`, `/suwgate:dashboard` and `/suwgate:dashboard-open` run one command each; the `insights` skill reads the dashboard's data; `/suwgate:update` updates this plugin.

## Rules for an agent

- Never run the full gate (`suwgate check` without `--quick`). CI does.
- Never pass `--no-verify`: the `guard-pr` hook refuses it. Never edit the gate: `suwgate.yml`, hooks, lint and type configs, workflows. The `guard-edit` hook refuses it; if a change needs one, stop and tell the owner.
- A pull request only after `suwgate ship` passed for the pushed tree, through `/suwgate:ship`: a small change gets the gate only, a normal one also simplify and review, a careful one cannot drop the review.
- Never weaken a guard to make a change pass: fix the change. A guard's message states the fix.
- Exceptions live in `suwgate.yml`, each with a reason, which the owner edits. A guard reports every finding; the file decides.
- The gate's hooks are wired per repository, not by this plugin. `suwgate doctor` and the `hooks` guard say when one is missing.

## Reading the output

- Exit code 0 green, 1 red, 2 a usage problem or an invalid `suwgate.yml` (every problem is listed as `suwgate.yml:<line>:<column>`).
- A green gate prints one line with the step count, the time and the number of exceptions.
- A red one prints the last 25 lines of each failed step, then one line per failed or skipped step. Fix the first failed step first; steps that needed it are not run. `suwgate step <id> --verbose` shows the whole output.
- SKIP means the step's tool is missing, or the step is skipped in `suwgate.yml` with a reason. A SKIP fails the gate when `CI` is set.
- "N exceptions" are findings that `suwgate.yml` lets through; they are not failures.

## When a command does not exist

Check `suwgate --version`. This plugin describes 0.25.0. A repository on an older version lacks `stats`, `doctor`, `dashboard`, `garden-ran` and `timing`. Say which command is missing, that the package must be upgraded (the repository's package manager, then `suwgate agents-shared`), and stop. Never work around a missing command by reading the history file or the GitHub API yourself.
