---
name: ship
description: Take a finished change from its feature branch to a pull request with its PR proof, in a subagent of its own so the conversation stays clean. When the size of the change calls for it, separate subagents simplify and review the diff before anything is pushed; then it runs `suwgate ship` (every step of the gate except the e2e tests that did not change, which writes the ship record the push hook asks for), pushes, opens the pull request, waits for CI (the only run of the full gate), fixes a red run, and writes the PR proof page with before/after recordings (both through the suwagent plugin, which is required for them). A refactor, optimisation, performance or stability change gets no PR proof, only a line saying the behaviour is unchanged.
when_to_use: The change is built and committed on its feature branch; or a push or `gh pr create` was refused for a missing ship record; or the user says "ship", "shipuj", "wypchnij", "zrób PR".
argument-hint: "[the absolute path of the repository or worktree that holds the change, when it is not the folder this session started in] [the owner's own words about this ship, e.g. without review, bez upraszczania; empty: the current branch, the size rule decides]"
context: fork
agent: suwgate:shipper
---

# Ship

The user's whole process is a prompt that ends in a pull request or in a page. Ship is the
part between "the code is written" and "the pull request is ready to approve", and the user
never watches it: not the tests, not CI.

You run in a fork: you do not see the conversation. Everything comes from the repository:
the branch, its diff against `master`, the living specs in `docs/visual/spec/`, the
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
   and the current branch is not `master` and has commits `master` lacks
   (`git rev-list --count master..HEAD`). When any of these fails, stop and change nothing. Say in
   one message which folder you looked at and what it lacked, and that ship takes the path of the
   repository or worktree as its first argument. Doing nothing in the wrong folder and reporting a
   ship is the failure this section exists for.

## Size of the change, computed first

Before anything else, compute the size from the diff against the merge-base with `master`. It decides
whether steps 3 (simplify) and 4 (review) run. The gate does not depend on it: `suwgate ship` and the
full gate in CI always run.

| Size    | When                                                                                                                                                                                       | Simplify | Review                                                                      |
| :------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------- | :-------------------------------------------------------------------------- |
| small   | only documentation or configuration files changed, or at most 50 changed lines of code, and no spec in `docs/visual/spec/` added or edited, and nothing on the always-careful list touched | skipped  | skipped                                                                     |
| normal  | a spec added or edited (a new feature or a behaviour change), or more than 50 changed lines of code                                                                                        | runs     | runs                                                                        |
| careful | the change touches the always-careful list: login and permissions, payments, data migrations, code without characterization tests, and what the project's `AGENTS.md` adds under Review    | runs     | runs, and the hand-back tells the owner to read the diff of the named files |

Careful wins over normal, and normal over small.

How to count, so that two runs give the same answer: take `git diff --numstat <merge-base>...HEAD` and add the
added and the removed lines of every file that is code. Leave out test files (by the repository's test naming),
lock files, generated files (the `generated` list of the hooks settings in `suwgate.yml` when there is one) and
snapshots. Documentation is `*.md` and everything under `docs/`; configuration is a file with no code extension
of the repository's languages. 50 is a starting threshold: the owner changes it by saying so in the request;
there is no setting for it in `suwgate.yml`.

The owner overrides in the words of the request, which reach you only as the arguments of this skill (the conversation that starts ship passes the owner's words on unchanged): "without review" or "bez review", "with review" or "z review",
"without simplify" or "bez upraszczania", "with simplify". An override can add a phase to any size and can
remove one from a small or a normal change. It can not remove the review from a careful change: say so in one
line and run it.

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
2. **Kind of change**, read from the diff against the merge-base with `master`; the first row that fits decides:

    | The diff                                                         | Kind                                           | PR proof                                                |
    | :--------------------------------------------------------------- | :--------------------------------------------- | :------------------------------------------------------ |
    | a spec in `docs/visual/spec/` added                              | new feature                                    | after only                                              |
    | a spec edited                                                    | behaviour                                      | one scenario, before and after                          |
    | snapshots of the `visual` step changed, specs not                | UI                                             | screenshots and video, before/after                     |
    | a test added or changed that is red on the merge-base, specs not | bug fix                                        | one scenario, before and after, where before is the bug |
    | none of these                                                    | refactor, optimisation, performance, stability | none: "behaviour unchanged"                             |

    Red on the merge-base is proven by running only that test against the code before the change, never the
    full gate. The order of the commits proves nothing: the pre-commit hook refuses a red quick gate, so a failing
    test and its fix usually land in one commit. In a new, empty scratch folder outside the repository (never one
    an earlier run left behind):
    `git worktree add --detach <folder>/before <merge-base>`, then `git -C <folder>/before checkout <branch> -- <test file>`
    for each added or changed test file, install the dependencies there as the repository's development docs say, and run
    only those tests with `suwgate step <its test step> -- <selector>`, where the selector is the one the step's tool
    takes (`suwgate step` lists the tool: a file path for Vitest or Playwright, `--filter-class` for xUnit v3). It must fail on an assertion that describes
    the bug; a failure only because the test names code the fix added (a compile error, a missing export) proves
    nothing. Keep the failing lines for step 8, then `git worktree remove --force <folder>/before`, also when the
    install or the run stops early.

    Code that visibly changes behaviour while no spec changed and no test is red on the merge-base is a
    contradiction: stop and report it, with the files, instead of shipping, and name the two ways out: add the
    failing test that reproduces the bug (red on `master`, green with the fix), or put the missing promise into the
    spec. A bug fix edits the spec only when the bug revealed a promise that matters and no criterion holds it; it
    then ships as a behaviour change.

3. **Simplify**, when the size says so. Start the agent `suwgate:simplifier`, a subagent with a clean context. Give it
   the repository, the branch and the diff range against the merge-base with `master`, and, when the
   suwagent plugin is installed, the path of the owner's engineering rules: the Markdown file named `engineering` in the
   plugin's `hooks` folder, subfolder `context`, under the `installPath` that `claude plugin list --json`
   gives for `suwagent@...`. They are the rules the
   author wrote the code by and the reviewer judges it by, so the simplifier works to the same ones. Its brief
   (in its own file): make the change simpler without changing its behaviour; it may read any code
   around the change (callers, existing helpers that could replace new code) but edits only
   what the diff touches; remove what the change made unused; no new features, no unrelated
   refactors. It commits its result as its own commit when it changed something, and never pushes.
   Also give it a result file, `<git dir>/suwgate-simplify-result` (`git rev-parse --absolute-git-dir` gives the
   folder; delete an old file first): the simplifier writes its lines there as its last act. When starting it
   returns those lines, go on. When it returns only that the agent runs in the background, do not end your turn:
   a ship that ends its turn is over, and nobody resumes it. Wait in the foreground instead, with
   `until [ -f "<result file>" ]; do sleep 15; done` in Bash (a long timeout; run it again when it times out),
   then read the file. No file after 15 minutes: go on without simplify and say so in the size line.
4. **Review**, when the size says so, before anything is pushed: run `/suwagent:agent-review` on the branch. It starts
   suwagent's own read-only reviewer in a clean context and returns its findings as a short list, each with a severity,
   file:line, how it was proven and the guard that would have caught it. A blocker or should-fix finding: fix it and
   commit. Keep every finding left unfixed, with its guard, for steps 6 and 8 and the hand-back. Reviewing before the
   push lets its fixes ride the first CI run instead of a second one.
5. **`suwgate ship`.** A package released with changesets carries its new version: when
   `.changeset/` holds a changeset, run `pnpm changeset version` and commit, so the merge
   publishes with no second pull request. Then run `suwgate ship`. Red: fix it, rerun only the failed step with
   `suwgate step <id>`, then `suwgate ship` again. Green writes the ship record; only then
   push. `suwgate check` is for CI, not for you (the rules for an agent in the `suwgate` skill).
6. **Push and open the pull request** with the repository's tools (`gh pr create` or what
   `AGENTS.md` names). Every new commit needs `suwgate ship` again before the next push.
   When step 4 ran, write the guards of the review into the pull request description (`gh pr edit <number> --body-file <file>`),
   under the heading `## Guard candidates`, for every finding fixed or not: one line `- <guard> · <finding> (<file:line>)`
   per finding whose guard is not none, or the single line `none` when the review named no guard. `/suwgate:garden`
   reads this section of the merged pull requests with `gh`, so it stays in the description, in this format, and
   nowhere else. A change that had no review gets no section.
7. **Wait for CI**: `gh pr checks --watch` (or `gh run watch --exit-status`). Red: read the
   failed job's log, fix, `suwgate step` for what failed, `suwgate ship`, push, wait again.
   The same failure twice after a real fix: stop and report with the log lines.
8. **PR proof.** The recordings are where this repository's CI puts them, which only this skill knows, so hand
   them over before calling the proof skill:
    1. The "after" recordings are the `proof-media` artifact of the green CI run of the pull request that step 7
       just waited for (you know its run id).
    2. The "before" recordings are the `proof-media` artifact of the run that stamped the tree of the head of
       `master`: `gh api repos/{owner}/{repo}/commits/<sha>/statuses` lists the statuses of that commit, the one
       with the context ci/tree and the state `success` whose description is the tree has the run in its
       target URL (when the commit has none, the same on the head of the pull request that was merged into it).
       A test that is new in this pull request has no "before"; for a bug fix, the "before" is the failing lines
       step 2 kept, so put them in the request.
    3. Download both into a scratch folder outside the repository:
       `gh run download <id> -n proof-media -D <folder>/after` and `gh run download <id> -n proof-media -D <folder>/before`.
       Then run `/suwagent:pr-proof` with the pull request number, the kind from step 2 and the folders in the request:
       "the recordings are in <folder>/after and <folder>/before". When a run has no `proof-media` artifact (no
       end-to-end test recorded anything), say so in the request instead of naming a folder; the proof skill then
       follows its own rule for a screen without a recording. Name the review findings left unfixed (step 4) in the
       request too, as what remains. A refactor gets no page: add "Behaviour unchanged: <kind>, CI green" and the
       findings left unfixed to the pull request description instead.
9. **Hand back** in at most 7 lines: the size line (see above), the pull request link, the PR proof link, the kind of
   change, what simplify removed, the review findings left unfixed (finding · guard, or "none"), and anything that
   waits on the user. Do not merge here: a pull request with a PR proof is merged only after the user agrees with it.

## Stop and report instead of guessing

- a secret, an account or a permission is missing (`gh` not logged in, no CI access);
- behaviour changes with neither a spec nor a failing test behind it (step 2);
- the same CI failure comes back after a real fix;
- the change needs a decision about what to build: hand back a page (a spec delta or an
  explanation) instead of a pull request.
