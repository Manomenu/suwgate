---
name: garden
description: 'One cleaning of a repository: finds and removes what makes the work in it harder (drifted docs, tangled code, slow or flaky tests, needless exceptions) and merges what changes no behaviour. Start it when the user asks or the session start says "Time for garden"; never on your own initiative otherwise.'
when_to_use: '"garden", "ogródek", "cleanup", "zrób porządki", "sprawdź czy dokumentacja się nie rozjechała".'
argument-hint: "[empty: the current repository]"
---

# Garden

The goal: the next 50 pull requests are easier to make than the last 50. You decide what serves it most. There is no
list of signals to check, because the worst problem is often one nobody thought to watch.

Start from the newest main branch and a clean tree, with the whole history (a cloud clone may be shallow: `git fetch --unshallow`), and
read `AGENTS.md` first. The last cleaning is `garden.since` of
`suwgate dashboard --json` (the newest merged pull request titled `Garden: …` or from a `chore/garden-*` branch); without
one, or without suwgate, look at the last 30 days. When a cleaning's pull request is open that is not yours, stop: one at a time.

## Find

Look from both sides, then rank everything found by the work it saves the next agents.

**Your own look.** Read the code and the docs with fresh eyes, as an agent who starts a task here tomorrow, and compare
the repository with what it was at the last cleaning (`git worktree add --detach` at that commit, outside the repository). What grew,
slowed down, was copied, went stale or is no longer used, and nobody said so? For example the slowest test takes twice as
long, the docs describe a screen that is gone, three files do one thing, a rule in `AGENTS.md` repeats what a guard already
enforces. These are examples, not the list.

**What was recorded.** Read the pull requests merged since the last cleaning:
`gh api "repos/{owner}/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100"`, a hundred at a time, while one merged
since then comes back. Their descriptions hold:

- `## What got in the way`: what slowed the agent who made the change;
- `## Review findings`: `… · fixed` and `… · left: <why>`, each with the guard that would have caught it.

`suwgate dashboard --json` (read as the `insights` skill says) has what can be counted: `garden.queue`, `breakouts`,
`flaky` and `flakyRuns`, `structure[].worst`, `findings.freshFixes`, `rounds.redSteps`; `suwgate stats --json` has the slowest steps,
and `suwgate dev slow-tests` the slowest tests. Whether a step slows down in CI is in `suwgate-ci-runs.jsonl` of the git common directory, which
`suwgate dashboard --json` fills: one line per run, with `at` and `steps[].seconds`; compare the weeks. A few pull requests are a small sample: read a number before you act on it.

A mistake that came back is worth more than a new one: end it at the highest level that works, first the structure, then a type,
a lint rule or a guard, then a test, and a sentence in `AGENTS.md` only for what nothing can check.

## Fix

Most valuable first, until what is left is not worth a pull request. Each pull request:

- can be reverted alone without losing another fix (all fixes of the docs go in one), starts from the newest main branch and is never stacked;
- has a title that starts with `Garden: `: suwgate knows a cleaning by it. The branch is `chore/garden-<YYYY-MM-DD>` (then `-2`, `-3`),
  or the one your session was told to use;
- goes through `/suwgate:ship`.

A flaky test is fixed at its cause (wait for a state, own data, nothing shared), never with a retry or a skip. Never edit
`AGENTS.shared.md`: suwgate ships it.

**Merge it yourself**, without asking, when all of this holds: the product behaves the same, CI is green, and the review left no
finding open. **Do not merge**, but put it on the list for the owner, when it changes what the product does or a spec
promises, weakens or switches off a guard, touches the always-careful list, or when you are not sure which of two sides is right. A new or
stricter guard is a gate change: a pull request of its own, with its reason, merged like the others.

These also wait for the owner's yes: a new kind of review finding (from the row `other` of question 6), a rule for the
reviewer on what not to report (from `findings.noisy`), and an allow rule for a command (`asked.rows`).

## Exceptions: `suwgate-garden.yml`

Only with suwgate. You keep this registry at the root (schema `schema/suwgate-garden.schema.json`; the guard `garden-registry` checks it;
days are YYYY-MM-DD). The norm of question 7 is zero, so remove an exception rather than describe it. For each one with the status "its code
changed: garden checks", read its code: remove it when the rule can hold now, or set `checked` to today.

- **Workarounds**: `symbol`, `file`, `reason` (plain words), `since`, `checked`. The code that goes around a rule is a named
  function or class, so it needs no comment.
- **Guards switched off** (exceptions and skips of `suwgate.yml`, skipped tests, linter directives) are found by scanning: never write them here.
  One with no reason gets it where the tool allows it (`test.skip(condition, "why")`, `Skip = "why"`, `Justification = "why"`).
- **Numbers without a reason**, at most ten per run: a number that shapes what the product shows or does, with no reason in a spec, an ADR or the
  notes: `number`, `file`, `context` (what changes for the user if it goes up or down), `since`, `proposal`: `back` (write the reason
  yourself, then remove the entry), `ask` (only the owner decides) or `remove`.
- **Promises without a guard**: `promise`, `file`, `context` (what breaks unnoticed meanwhile), `since`, `waitsFor` (the guard). Remove it once that
  guard exists.

## Report

At most ten lines: what is easier now, with the pull requests, and what waits for the owner, one line each with the choice to make. Say
which entries of `## What got in the way` led to a fix, or that none did: that is how the owner sees whether the
section is worth writing.
