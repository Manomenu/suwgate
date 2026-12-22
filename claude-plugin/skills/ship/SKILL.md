---
name: ship
description: Take a finished change from its feature branch to a pull request with its PR proof, in a subagent of its own so the conversation stays clean. When the size of the change calls for it, a separate subagent reviews the diff before anything is pushed, and the shipper simplifies it first; then it runs `suwgate ship` (every step of the gate except the e2e tests that did not change, which writes the ship record the push hook asks for), pushes, opens the pull request, waits for CI (the only run of the full gate), fixes a red run, and writes the PR proof page with before/after recordings of the project's own recorder (both through the suwagent plugin, which is required for them). A refactor, optimisation, performance or stability change gets no PR proof, only a line saying the behaviour is unchanged.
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

## Size of the change, computed first

Before anything else, compute the size from the diff against the merge-base with `master` on `origin` (`git diff --numstat $(git merge-base HEAD origin/master)`; the local `master` only when there is no `origin`). It decides
whether step 3 (simplify) and step 4 (review) run: both run for a normal and a careful change, and neither for a small one.
The owner does not have to ask for either. The gate does not depend on it: `suwgate ship` and the full gate in CI always run.

| Size    | When                                                                                                                                                                                       | Review                                                                                                      |
| :------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------- |
| small   | only documentation or configuration files changed, or at most 50 changed lines of code, and no spec in `docs/visual/spec/` added or edited, and nothing on the always-careful list touched | skipped                                                                                                     |
| normal  | a spec added or edited (a new feature or a behaviour change), or more than 50 changed lines of code                                                                                        | runs                                                                                                        |
| careful | the change touches the always-careful list: login and permissions, payments, data migrations, code without characterization tests, and what the project's `AGENTS.md` adds under Review    | runs, and the change is a pull request of its own: a branch that mixes it with other changes is split first |

Careful wins over normal, and normal over small.

How to count, so that two runs give the same answer: take `git diff --numstat <merge-base>...HEAD` and add the
added and the removed lines of every file that is code. Leave out test files (by the repository's test naming),
lock files, generated files (the `generated` list of the hooks settings in `suwgate.yml` when there is one) and
snapshots. Documentation is `*.md` and everything under `docs/`; configuration is a file with no code extension
of the repository's languages. 50 is a starting threshold: the owner changes it by saying so in the request;
there is no setting for it in `suwgate.yml`.

The owner's words in the request, which reach you only as the arguments of this skill (the conversation that starts ship passes the owner's words on unchanged): "without review" or "bez review", "with review" or "z review"
add or remove the review; "without simplify" or "bez upraszczania", "with simplify" or "z upraszczaniem" do the same for simplify. The review can be
added to any size and removed from a small or a normal change, never from a careful one: say so in one line and run it.

The hand-back always carries one line with the size, the numbers, and which phases ran or were skipped and why,
for example `small change (12 lines of code, no spec): no simplify, no review`. A skipped phase is never silent.
The PR proof follows the kind of change (step 2), whatever the size.

## The suwagent plugin is required for the review and the PR proof

This skill assumes the suwagent plugin, which reviews the diff and returns its findings as a list
(`/suwagent:agent-review`) and writes the PR proof (`/suwagent:pr-proof`). Check at the start, before step 3, that it is installed: `claude plugin list` shows
`suwagent@...`. When it is not, and the size calls for a review or the kind calls for a PR proof, stop before
pushing, change nothing, and say in one message: suwagent is required for the review and the PR proof; install it
with `/plugin marketplace add Manomenu/suwalski-agent-plugin` and `/plugin install suwagent@suwalski-agent-plugin`;
for a normal change the owner may instead say "ship without review" (never for a careful one). A small change that
needs neither goes through without suwagent.

## Steps

1. **Check the start.** On a feature branch, never `master`; the work is committed. If the tree
   is dirty, commit what belongs to the change with the project's commit convention
   (`CLAUDE.local.md` or `AGENTS.md` say how); if it is unclear what belongs, stop and report.
2. **Kind of change**, read from the diff against the merge-base with `master` on `origin`; the first row that fits decides:

    | The diff                                                         | Kind                                           | PR proof                                          |
    | :--------------------------------------------------------------- | :--------------------------------------------- | :------------------------------------------------ |
    | only gate files changed (the list of the `gate-changes` guard)   | gate change                                    | none: the reasons under `## Gate changes`         |
    | a spec in `docs/visual/spec/` added                              | new feature                                    | after only                                        |
    | a spec edited                                                    | behaviour                                      | one scenario, before and after                    |
    | snapshots of the `visual` step changed, specs not                | UI                                             | screenshots and video, before/after               |
    | a test added or changed that is red on the merge-base, specs not | bug fix                                        | none: "behaviour unchanged", it restores the spec |
    | none of these                                                    | refactor, optimisation, performance, stability | none: "behaviour unchanged"                       |

    A gate change is a branch that changes the gate's files (`suwgate.yml`, the CI workflows, the hooks, the lint, type and
    build configs, and the `files` of `settings.gate-changes`) and no product code; `suwgate ship` refuses a branch with both,
    so move the gate change to a branch of its own instead. Its pull request description has the section `## Gate changes`
    with one line per changed gate file, `- <file>: <the reason of the change>`; garden and the dashboard read it with `gh`. It
    gets no PR proof and merges on a green CI, like a refactor.

    Red on the merge-base is proven by running only that test against the code before the change, never the
    full gate. The order of the commits proves nothing: the pre-commit hook refuses a red quick gate, so a failing
    test and its fix usually land in one commit. In a new, empty scratch folder outside the repository (never one
    an earlier run left behind):
    `git worktree add --detach <folder>/before <merge-base>`, then `git -C <folder>/before checkout <branch> -- <test file>`
    for each added or changed test file, install the dependencies there as the repository's development docs say, and run
    only those tests with `suwgate step <its test step> -- <selector>`, where the selector is the one the step's tool
    takes (`suwgate step` lists the tool: a file path for Vitest or Playwright, `--filter-class` for xUnit v3). It must fail on an assertion that describes
    the bug; a failure only because the test names code the fix added (a compile error, a missing export) proves
    nothing. Keep the failing lines for the hand back, then `git worktree remove --force <folder>/before`, also when the
    install or the run stops early.

    Code that visibly changes behaviour while no spec changed and no test is red on the merge-base is a
    contradiction: stop and report it, with the files, instead of shipping, and name the two ways out: add the
    failing test that reproduces the bug (red on `master`, green with the fix), or put the missing promise into the
    spec. A bug fix edits the spec only when the bug revealed a promise that matters and no criterion holds it; it
    then ships as a behaviour change.

3. **Simplify**, when the size says so. You did not write the change, so you read it with fresh eyes: make
   it simpler without changing its behaviour, by the owner's engineering rules when the suwagent plugin is installed
   (the Markdown file named `engineering` in the plugin's `hooks` folder, subfolder `context`, under the `installPath`
   that `claude plugin list --json` gives for `suwagent@...`). Edit only what the diff touches, remove what the change
   made unused, add nothing new. Commit the result as its own commit when you changed something.
4. **Review**, when the size says so, before anything is pushed: run `/suwagent:agent-review` on the branch, and pass it
   the output of `suwgate review-kinds` as the list of kinds of mistake. It starts
   suwagent's own read-only reviewer in a clean context and returns its findings as a short list, each with a kind
   (one of that list), a severity, file:line, how it was proven and the guard that would have caught it. A blocker or should-fix finding: fix it and
   commit. Keep every finding left unfixed, with its guard, for steps 6 and 8 and the hand-back. Reviewing before the
   push lets its fixes ride the first CI run instead of a second one.
5. **`suwgate ship`.** A package released with changesets carries its new version: when
   `.changeset/` holds a changeset, run `pnpm changeset version` and commit, so the merge
   publishes with no second pull request. Then run `suwgate ship`. A branch behind `master` on `origin`
   is refused before any step, because CI tests the pull request merged with that `master`: run
   `git merge origin/master` in the branch's own folder (a plain merge, never a rebase), then `suwgate ship` again. Red: fix it, rerun only the failed step with
   `suwgate step <id>`, then `suwgate ship` again. Green writes the ship record; only then
   push. `suwgate check` is for CI, not for you (the rules for an agent in the `suwgate` skill).
6. **Push and open the pull request** with the repository's tools (`gh pr create` or what
   `AGENTS.md` names). Every new commit needs `suwgate ship` again before the next push.
   Always, also when the pull request is opened through `gh api`, write the findings of the review into the pull request description (`gh pr edit <number> --body-file <file>`),
   under the heading `## Review findings`, for every finding fixed or not: one line
   `- <kind> · <severity> · <guard> · <finding> (<file:line>) · fixed` per finding this pull request fixed, and
   `- <kind> · <severity> · <guard> · <finding> (<file:line>) · left: <why>` per finding it left without a change of
   code, with the reason in a few words; or the single line `none` when the review found nothing. A finding left
   counts as review noise, not as a mistake caught. `/suwgate:garden` and the dashboard read this section of the merged pull requests with `gh`, so it
   stays in the description, in this format, and nowhere else. A change that had no review gets the section too,
   with the single line `no review: <the size line>`: without the section nobody can tell a clean review from a missing one, and the dashboard counts the pull request as missing.
7. **Wait for CI**: `gh pr checks --watch` (or `gh run watch --exit-status`). Red: read the
   failed job's log, fix, `suwgate step` for what failed, `suwgate ship`, push, wait again.
   The same failure twice after a real fix: stop and report with the log lines.
8. **PR proof.** Run `/suwagent:pr-proof` with the pull request number and the kind from step 2. It records
   with the project's own recorder (the one its `AGENTS.md` names), never with CI's test recordings. Name the review findings left unfixed (step 4)
   in the request too, as what remains. A refactor, a bug fix and a gate change get no page and merge on a green CI: add "Behaviour unchanged: <kind>, CI green" and the
   findings left unfixed to the pull request description instead.
9. **Hand back** in at most 7 lines: the size line (see above), the pull request link, the PR proof link, the kind of
   change, what simplify removed (when it ran), the review findings left unfixed (finding · guard, or "none"), and anything that
   waits on the user. Do not merge here: a pull request with a PR proof is merged only after the user agrees with it.

## Stop and report instead of guessing

- a secret, an account or a permission is missing (`gh` not logged in, no CI access);
- behaviour changes with neither a spec nor a failing test behind it (step 2);
- the same CI failure comes back after a real fix;
- the change needs a decision about what to build: hand back a page (a spec delta or an
  explanation) instead of a pull request.
