---
name: suwgate
description: Work with suwgate, the one quality gate of a repository (steps of the profiles in suwgate.yml, repository guards, hooks), through its CLI. Use when the user mentions suwgate, the gate, a guard, suwgate.yml, a failed check or step, suwgate ship, or when a repository has a suwgate.yml and you are about to check, finish or hand in a change, or the user asks how tangled the code is, what review keeps finding, which exceptions exist or whether garden is due.
when_to_use: A repository has suwgate.yml and you run its gate, read a red step, add an exception, ship a change, or need to know which suwgate command does what; or a suwgate command is missing or fails.
---

# suwgate

suwgate is the one quality gate of a repository: `suwgate.yml` names the profiles, `suwgate check` runs their steps plus the repository guards. Hooks run the quick gate when a turn leaves uncommitted changes and before every commit, and refuse a push or a pull request without a ship record.

Describes suwgate 0.38.0.

Use the repository's own binary: `pnpm exec suwgate`, or the line `AGENTS.md` names (in the suwgate repository, `node src/cli.ts`). `suwgate --help` describes every command and flag; this skill lists only what an agent uses.

## What an agent runs

- `suwgate check --quick` while you work: the guards and the quick steps for what changed since master. Over its time budget (`SUWGATE_QUICK_LIMIT`, 20 s) it warns and stays green.
- `suwgate step` lists the steps; `suwgate step <id> [-- <tool args>]` runs one with the steps it needs, `--verbose` for the whole output. Use it to retry a red step.
- `suwgate ship` before a push or `gh pr create` (needs a clean tree); `/suwgate:ship` runs it for you.
- `suwgate stats` and `suwgate dashboard --json` (read through the `insights` skill) before you propose a new guard or call one useless.
- `suwgate agents-shared` after an upgrade, when the `agents-shared` guard is red. `suwgate dev logs` says why a local server failed.

## What the quality layer answers

Besides the gate, suwgate keeps the history of runs and pull requests and answers from it: how tangled the code is and which files change together without a dependency; which mistakes review found and how much of its output is noise; which exceptions to the rules exist; what waits for garden, and when garden starts by itself (the session start says "Time for garden"). Read `suwgate dashboard --json` through the `insights` skill; never guess these numbers.

## Rules for an agent

- Never run the full gate (`suwgate check` without `--quick`): CI runs it.
- A pull request goes through `/suwgate:ship`, which decides by the size of the change what runs besides the gate.
- Never weaken a guard to make a change pass: fix the change. A guard's message states the fix. Exceptions live in `suwgate.yml`, each with a reason. A change of the gate (`suwgate.yml`, workflows, hooks, lint, type and build configs) goes on a branch and pull request of its own, never with product code, with the reason of each change under `## Gate changes` in its description; the `gate-changes` guard refuses a branch with both, the edit hook says so as you edit, and the hooks refuse `--no-verify`.
- Holdout scenarios run only in CI and you see only the names that failed: fix the behaviour, never ask to see a scenario or write a test that stands in for one.

## Reading the output

Exit code 0 green, 1 red, 2 a usage problem or an invalid `suwgate.yml` (each problem as `suwgate.yml:<line>:<column>`). Fix the first failed step first. SKIP means a missing tool or a step skipped in `suwgate.yml`; in CI a SKIP fails. When a command does not exist, `suwgate --version` is older than this skill: say the package must be upgraded and stop, never work around it.
