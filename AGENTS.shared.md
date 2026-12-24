# Shared rules

The rules every repository of the owner's stack shares. suwgate ships this file and its `agents-shared` guard keeps the copies identical: change a
shared rule in suwgate, never in a copy. The repository's own `AGENTS.md` adds what is only its own, and wins where it says otherwise.

A sentence stands here only when it is the owner's decision, a fact an agent cannot guess, or a ban on what cannot be undone.

## Tools that already exist

Look here before you write anything of your own that checks, measures or ships; details are in each tool's `--help` and skill.

- **suwgate** (`suwgate --help`, the skills `/suwgate:*`) is the repository's gate. It checks a change with guards and tests, runs one step alone,
  takes a change to a pull request, checks that the main branch is protected, runs the local dev stack, cleans up (garden), and answers from the
  history: what the gate caught, how long it took, how tangled the code is, what reviews found, which exceptions exist.
- **suwagent** (the skills `/suwagent:*`) is the owner's way of working: specs, pages, PR proof, review, long work alone.
- **`just`** lists the recipes for people. A new recipe has a one-line description and only calls a script or a command; a script answers `--help`.

## Working

- A task ends in one of two: a pull request, with its PR proof when the change shows, or a page that clears up what is unclear. The owner reads
  pages and approves pull requests; nobody watches CI.
- While building, `suwgate check --quick` runs by itself after a turn and before a commit, and `suwgate step <step>` runs one step. The full gate
  runs only in CI: an agent never runs `suwgate check` itself.
- Done building? `/suwgate:ship`. A push or a pull request without its ship record is refused.
- KISS and YAGNI first: one developer maintains this after hours. List what a change makes obsolete and delete that first, in the same change.
  When in doubt, leave it out and say so.
- Correction or a new rule? Make the mistake impossible or loud first: a type, a lint, a test, a guard, a hook. Add a sentence to `AGENTS.md`
  only for what none of these can check.
- Never weaken a guard to make a change pass: fix the change, as the guard's message says. A red `holdout` step names the scenarios that failed:
  fix the behaviour, never ask to see a scenario or write a test in its place.
- Mutation tests run only when a person asks for them.

## Git

- The main branch is `master`. Work on a feature branch, never on `master`.
- Agents do not rewrite or discard history: no amend, reset, rebase, stash, force-push or deleting an unmerged branch.
- An agent merges a pull request on a green CI, and one with a PR proof only after the owner agreed with that proof; the owner never has to click
  the merge. An agent may release. Only CI publishes: nobody logs in to a registry.
- A branch merged into `master` is deleted right after the merge: local, remote and its worktree. The main checkout (the
  repository root) is the owner's and may run his dev server: nothing is checked out, switched, pulled or merged there, also
  not to make a delete pass. Run `git fetch --prune origin` and `git worktree remove <path>`, then `git branch -d <branch>`;
  when it refuses only because the local `master` is behind, delete with `git branch -D <branch>` once
  `git merge-base --is-ancestor <branch> origin/master` passes or, after a squash merge, `gh pr view <branch> --json state`
  says `MERGED`.
- A change with a red gate is not committed: it stays in the working tree and the summary says why.
- One task, one branch. An unrelated fix, rename or version bump goes to its own branch or into `TODO.md`; say so once.
- Personal rules go in the gitignored `CLAUDE.local.md`.

## Specs

How a spec and its criteria work is in suwagent's method, which `/suwagent:visual-spec` reads. The gate's messages say what fits. What neither says:

- Set ids with `vdoc.py ids`, never by hand: a dropped id is never reused, an id is never renumbered.
- A criterion that promises something for every member of a set that grows (every event, role, page, component) is guarded by a type derived from
  the set's source or by a test that walks every member. A test that names the members it checks lets the next one through.
- A spec written before its feature is a draft in docs/draft/spec/, which the gate does not read; it moves to docs/visual/spec/ with its tests.
- No test promises speed, in milliseconds or in steps counted instead of them, so a speed promise is dropped from its spec.

## Review

Nobody reads the diff. A change that touches the always-careful list that `AGENTS.md` names is a pull request of its own, so it can be found and
reverted alone, and its review by a separate agent is never dropped.

## Docs, names and secrets

- `docs/architecture.md` says where code goes: read it before adding a folder, a project or a feature.
- Docs say what and why, not where: a line that must change when the code moves does not belong in the docs.
- Domain words in the users' language, software words in technical English. One word per thing, everywhere.
- Secrets never enter the repo. Local values live in gitignored files (user secrets, `.env`); a real hit is removed and rotated, never allow-listed.
- No comments in code and config files, doc comments and commented-out code included: fix the code instead. A reason that cannot live in code goes
  into a test, the spec, `AGENTS.md` or `docs/`. Only a comment a tool reads is allowed; the guard's message says which.
  `#pragma warning disable`, `@ts-ignore`, `@ts-nocheck`, `eslint-disable` and the null-forgiving `!` are banned outright.
