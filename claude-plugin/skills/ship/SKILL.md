---
name: ship
description: Take a finished change from its feature branch to a pull request with its PR proof, in a subagent of its own so the conversation stays clean. When the size of the change calls for it, a separate subagent reviews the diff before anything is pushed, and the shipper simplifies it first; then it runs `suwgate ship` (every step of the gate except the e2e tests that did not change, which writes the ship record the push hook asks for), pushes, opens the pull request, waits for CI (the only run of the full gate), fixes a red run, and writes the PR proof page with before/after recordings of the project's own recorder (both through the suwagent plugin, which is required for them), made before the push so a fault they show is fixed before the first CI run. A refactor, optimisation, performance or stability change gets no PR proof, only a line saying the behaviour is unchanged.
when_to_use: The change is built and committed on its feature branch; or a push or `gh pr create` was refused for a missing ship record; or the user says "ship", "shipuj", "wypchnij", "zrób PR".
argument-hint: "[the absolute path of the repository or worktree that holds the change, when it is not the folder this session started in] [the owner's own words about this ship, e.g. without review, bez upraszczania, with simplify; empty: the current branch, the size rule decides]"
context: fork
agent: suwgate:shipper
---

# Ship

The user's whole process is a prompt that ends in a pull request or in a page. Ship is the
part between "the code is written" and "the pull request is ready to approve", and the user
never watches it: not the tests, not CI.

You run in a fork: you do not see the conversation. Everything comes from the repository:
the branch, its diff against `master` on `origin`, the living specs in `docs/visual/spec/`, the
snapshots of the `visual` step, `AGENTS.md`.

## Where the change is, settled before anything else

A fork starts in the folder the session started in, which is not always where the change is: the
caller may have worked in a worktree or in another repository. Settle the folder first, and never
ship from a folder you did not check:

1. When the arguments begin with an absolute path of a folder that exists, that is the repository:
   work there. Start every command with `cd <that path> &&` (or `git -C`), hand the same path to
   every agent and skill you start, and treat the rest of the arguments as the owner's words.
2. Otherwise the current folder is the repository.
3. Check it, in that folder: `git rev-parse --show-toplevel` answers, `suwgate.yml` is at that root,
   and the current branch is not `master` and has commits `master` on `origin` lacks
   (`git fetch --quiet origin master` then `git rev-list --count origin/master..HEAD`; the local `master` only when
   there is no `origin`, because in a worktree the local `master` is often behind and counts merged work as the branch's). When any of these fails, stop and change nothing. Say in
   one message which folder you looked at and what it lacked, and that ship takes the path of the
   repository or worktree as its first argument. Doing nothing in the wrong folder and reporting a
   ship is the failure this section exists for.

## What this change takes: `suwgate ship --plan`

Run `suwgate ship --plan` after step 1, on committed work, and again after step 2 and after a fix that adds much code. It reads the diff and prints the size with its numbers, the kind, what
the PR proof shows and the phases to run; follow it. It cannot see two things, so judge them yourself:

- **Careful.** A change that touches the always-careful list (login and permissions, payments, data migrations, code
  without characterization tests, and what `AGENTS.md` adds under Review) always gets simplify and the review, and is a
  pull request of its own: split a branch that mixes it with other changes first.
- **A behaviour change nobody wrote down.** It says `refactor` when no criterion changed and no test is known red before
  the change. Code that visibly changes behaviour is then a contradiction: stop and report it with the files and the two
  ways out, a failing test that reproduces the bug, or the missing promise in the spec.

The owner's words in the arguments win: "without review" ("bez review"), "with review", "without simplify" ("bez
upraszczania"), "with simplify". The review of a careful change is never removed: say so in one line and run it.
The hand-back always carries the size line and which phases ran or were skipped and why. A skipped phase is never silent.
An older suwgate refuses `--plan`: run every phase, read the kind from the criteria (a new id is a feature, a changed one
a behaviour change, changed snapshots of the `visual` step are UI, none is no PR proof), and say in the hand-back that the repository needs a newer suwgate.

## The suwagent plugin is required for the review and the PR proof

This skill assumes the suwagent plugin, which reviews the diff and returns its findings as a list
(`/suwagent:agent-review`) and writes the PR proof (`/suwagent:pr-proof`). Check at the start that it is installed: `claude plugin list` shows
`suwagent@...`. When it is not, and the size calls for a review or the kind calls for a PR proof, stop before
pushing, change nothing, and say in one message: suwagent is required for the review and the PR proof; install it
with `/plugin marketplace add Manomenu/suwalski-agent-plugin` and `/plugin install suwagent@suwalski-agent-plugin`;
for a normal change the owner may instead say "ship without review" (never for a careful one). A small change that
needs neither goes through without suwagent.

## Steps

1. **Check the start.** On a feature branch, never `master`; the work is committed. If the tree
   is dirty, commit what belongs to the change with the project's commit convention
   (`CLAUDE.local.md` or `AGENTS.md` say how); if it is unclear what belongs, stop and report.
2. **Prove a bug fix**, when the change fixes a bug: the test it adds or changes must be red on the merge-base with
   `master` on `origin`. In a new, empty scratch folder outside the repository: `git worktree add --detach <folder>/before <merge-base>`,
   `git -C <folder>/before checkout <branch> -- <test file>`, install the dependencies as the development docs say, and run
   only that test with `suwgate step <its test step> -- <selector>` (`suwgate step` lists the tool that takes the selector),
   never the full gate. It must fail on an assertion that describes the bug; a compile error or a missing export proves
   nothing. Keep the failing lines for the hand-back, then `git worktree remove --force <folder>/before`, also when the run
   stops early. `suwgate ship --plan` then says `bug fix`. A bug fix edits the spec only when the bug revealed a promise
   that matters and no criterion holds it; it then ships as a behaviour change.
3. **Simplify**, when the plan says so. You did not write the change, so you read it with fresh eyes: make
   it simpler without changing its behaviour, by the owner's engineering rules when the suwagent plugin is installed
   (the Markdown file named `engineering` in the plugin's `hooks` folder, subfolder `context`, under the `installPath`
   that `claude plugin list --json` gives for `suwagent@...`). Edit only what the diff touches, remove what the change
   made unused, add nothing new. Commit the result as its own commit when you changed something.
4. **Record**, when the plan says so, before the review, so the fixes of its faults are reviewed too: run
   `/suwagent:pr-proof record`. It makes the recordings of the PR proof on the branch and on `master`, and walks the change
   like a user, looking for faults. Fix each fault that belongs to the change, commit, and record again the scenes the fix
   touches; one that is older than the change goes to steps 9 and 10. A fault found now costs a fix; found after CI it costs a second run of CI
   too. Keep the folder it returns for step 9. An older suwagent has no `record` (the `argument-hint` of its pr-proof does
   not name it): skip this step, and say in the hand-back that suwagent needs `/suwagent:update`.
5. **Review**, when the plan says so, before anything is pushed: run `/suwagent:agent-review` on the branch, and pass it
   the output of `suwgate review-kinds` as the list of kinds of mistake. It starts
   suwagent's own read-only reviewer in a clean context and returns its findings as a short list, each with a kind
   (one of that list), a severity, file:line, how it was proven and the guard that would have caught it. A blocker or should-fix finding: fix it and
   commit. Keep every finding left unfixed, with its guard, for steps 7 and 9 and the hand-back. Reviewing before the
   push lets its fixes ride the first CI run instead of a second one.
   A fix that changes what a recording shows is recorded again.
6. **`suwgate ship`.** A package released with changesets carries its new version: when
   `.changeset/` holds a changeset, run `pnpm changeset version` and commit, so the merge
   publishes with no second pull request. Then run `suwgate ship`. A branch behind `master` on `origin`
   is refused before any step, because CI tests the pull request merged with that `master`: run
   `git merge origin/master` in the branch's own folder (a plain merge, never a rebase), then `suwgate ship` again. Red: fix it, rerun only the failed step with
   `suwgate step <id>`, then `suwgate ship` again. Green writes the ship record; only then
   push. `suwgate check` is for CI, not for you (the rules for an agent in the `suwgate` skill).
7. **Push and open the pull request** with the repository's tools (`gh pr create` or what
   `AGENTS.md` names). Every new commit needs `suwgate ship` again before the next push.
   Always, also when the pull request is opened through `gh api`, write the findings of the review into the pull request description (`gh pr edit <number> --body-file <file>`),
   under the heading `## Review findings`, for every finding fixed or not: one line
   `- <kind> · <severity> · <guard> · <finding> (<file:line>) · fixed` per finding this pull request fixed, and
   `- <kind> · <severity> · <guard> · <finding> (<file:line>) · left: <why>` per finding it left without a change of
   code, with the reason in a few words; or the single line `none` when the review found nothing. After them one line
   `Reviewed commit: <sha>`, the commit the reviewer read. A finding left
   counts as review noise, not as a mistake caught. `/suwgate:garden` and the dashboard read this section of the merged pull requests with `gh`, so it
   stays in the description, in this format, and nowhere else. A change that had no review gets the section too,
   with the single line `no review: <the size line>`: without the section nobody can tell a clean review from a missing one, and the dashboard counts the pull request as missing.
8. **Wait for CI**: `gh pr checks --watch` (or `gh run watch --exit-status`). Red: read the
   failed job's log, fix, `suwgate step` for what failed, `suwgate ship`, push, wait again.
   CI runs a failed test once more by itself: one that passes then is flaky, not the change's fault: name it in the hand-back,
   and whoever called ship fixes its cause in a pull request of its own.
   The same failure twice after a real fix: stop and report with the log lines.
9. **PR proof.** Run `/suwagent:pr-proof` with the pull request number, the kind and the folder of step 4.
   Name the review findings left unfixed (step 5) and the faults older than the change in the request too, as what remains. A kind without a PR proof gets no page and merges on a green CI: add "Behaviour unchanged: <kind>, CI green" and the
   findings left unfixed to the pull request description instead; a gate change also has the section `## Gate changes` with
   one line per changed gate file, `- <file>: <the reason of the change>`, which garden and the dashboard read.
10. **Hand back** in at most 8 lines: the size line, the pull request link, the PR proof link, the kind of
    change, what simplify removed (when it ran), the faults the recording showed and what was done with each, the flaky tests CI showed, the review findings left unfixed (finding · guard, or "none"), and anything that
    waits on the user. Do not merge here: a pull request with a PR proof is merged only after the user agrees with it.

## Stop and report instead of guessing

- a secret, an account or a permission is missing (`gh` not logged in, no CI access);
- behaviour changes with neither a spec nor a failing test behind it;
- the same CI failure comes back after a real fix;
- the change needs a decision about what to build: hand back a page (a spec delta or an
  explanation) instead of a pull request.
