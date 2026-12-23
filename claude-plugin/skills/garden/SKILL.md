---
name: garden
description: One gardening run over a repository, in a fixed order. It finds where the documentation has drifted from the repository (commands, files, skills, guards or flags that no longer exist, wrong counts, one rule stated in several files with different words), reads what the gate says about itself (`suwgate stats` and `suwgate doctor`) collects the guard candidates that reviews wrote into merged pull requests and nobody acted on, and finds the mistakes that came back (the same step red again, the same correction given twice, a revert) with the highest place each could be fixed for good. It fixes documentation and, when the dashboard says the cleaning pays off, untangles the worst files of the code with the behaviour unchanged, in small pull requests through /suwgate:ship, and lists everything else for the owner in at most ten lines. Start it when the user asks for it or the session-start context of suwgate says it is time for garden; never on your own initiative otherwise.
when_to_use: The user says "garden", "ogródek", "cleanup", "sprawdź czy dokumentacja się nie rozjechała", or the suwgate context at session start says "Time for garden".
argument-hint: "[empty: the current repository]"
---

# Garden

A short run that keeps the repository's words true and shows the owner what the gate
says about itself. It fixes documentation, untangles code only in step 5 (refactors with the behaviour
unchanged) and keeps the exceptions of step 6. It fixes flaky tests (step 2). It never changes behaviour, the gate, hooks or specs, and it
never edits `suwgate.yml`.

Start from the main branch, up to date and clean; if the tree is dirty, say so and stop. Read
`AGENTS.md` first for the repository's commands and what it names as the gate.

When the suwgate context at session start says "Time for garden", run it then, before any other work, without asking
the owner: the extra cost of the pull requests since the last cleaning has reached what a cleaning costs. When it
names an open pull request of a `chore/garden-*` branch instead, a cleaning is under way: do not start a second one.
The last cleaning is the newest pull request of a `chore/garden-*` branch merged into the main branch, read from
GitHub, so every machine and the cloud see the same date.

## One run, in order

1. **Drift between documentation and the repository.** Read `README.md`, `AGENTS.md`, `CLAUDE.md`
   and `docs/*.md` (not `docs/visual/`; the specs are not yours). For each thing they name,
   check it exists: a command or script (run `--help` or read it, do not run it for effect), a file
   or folder, a skill or agent, a guard or step of the gate, a flag. Then the counts ("12 guards",
   "3 steps") against the real number, and a rule stated in two files with different words (name
   the files and the two wordings; the owner picks the one). Last, a sentence of `AGENTS.md` (never
   `AGENTS.shared.md`, which suwgate ships) whose rule a guard, a lint rule or a test already enforces: remove it,
   naming the guard in the pull request. Every sentence of `AGENTS.md` costs every agent task time to read and
   follow, and repository context files that repeat what tools check make agents slower without making them
   better (Gloaguen et al., ICLR 2026).
2. **What the gate says about itself**, only when the repository has suwgate (`suwgate.yml` at
   the root and `suwgate` on the path); otherwise skip this step and say so in the list.
   Run `suwgate dashboard --json` and `suwgate stats --json`, and read them as the `insights` skill describes. Start
   from `breakouts` (the numbers that grow faster than their trend, with their question) and `garden` (whether the
   cleaning pays off). Report: guards with no finding in the period (`quiet` of stats) and slow steps (`slowestSteps`),
   as candidates for the owner; each step of `rounds.redSteps` whose fix is "garden: impossible earlier", with the
   earlier place that would catch it; each row of `asked.rows` with the fix "allow rule" (the rule Claude Code offered,
   added only after the owner's yes) or "split" (teach the agent to run the parts as separate commands); anything in
   `now`, as it is, except a flaky test: fix its cause in a pull request of its own through `/suwgate:ship` (wait for a
   state, own data, nothing shared; never a retry or a skip), and list only one whose cause you did not find, with what you ruled out. Read the numbers before calling a guard useless: a quiet guard in a short period proves nothing,
   so name the period.
3. **Findings of the reviews nobody acted on.** `/suwgate:ship` writes every finding of its review, fixed or not,
   under the heading `## Review findings` of the pull request description: one line
   `- <kind> · <severity> · <guard> · <finding> (<file:line>) · fixed` or `... · left: <why>` each, or `none` (a line
   without `fixed` or `left:` is an older one and counts as fixed); a pull request without the section had no review
   that counts, the older heading `## Guard candidates` included. Read the pull requests merged since the last run (`garden.since` of `suwgate dashboard --json`; the last 30
   days when it is `null` or the repository has no suwgate):
   `gh api "repos/{owner}/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1"` and the next pages while
   they still hold one merged since then (`gh pr list` does not answer in a cloud session), and take the lines of those sections. Drop the guards the repository already has now (check the gate's config, lint config, tests). List
   the rest, grouped when several name the same guard.

    **Mistakes that got past the review.** The row of fixes of fresh code in question 6 counts the merged bug fixes
    of code written since the last cleaning (`findings.freshFixes` lists their pull requests). Read each fix and
    treat it as a finding of its own: the guard that would have caught it goes into the list above, and a kind it
    shares with others into the next paragraph. When the reviewer had read the code with that mistake, it also goes to
    the reviewer's test set, as `/suwagent:agent-review` says.

    **A new kind of mistake.** The kinds are the closed list of `suwgate review-kinds`; a finding of no kind on it counts
    under `other`. When the row `other` of question 6 in `suwgate dashboard --json` grows faster than its trend,
    read its findings and look for what several of them share. Bring the owner one new kind: its name, its meaning in
    one line, the findings it covers and the guard that would catch them. Only after the owner's yes, add it to the
    list of kinds in suwgate (a change of the suwgate repository, shipped like any other) and move those findings from
    `other` to it. Never add a kind on your own.

    **Review noise.** A finding the pull request left without a change (`left: <why>`) counts as review noise, not as a
    mistake caught. When the noise of question 6 grows faster than its trend, `findings.noisy` of
    `suwgate dashboard --json` lists those findings with their reasons. Look for what several share and bring the owner
    one rule for the reviewer, what not to report, with the findings it would have dropped. Only after the owner's yes
    does it go to the reviewer's instructions (a change of the suwgate repository, shipped like any other).

4. **Mistakes that came back.** A mistake is a class once it has happened twice; one occurrence is
   an accident and is not listed. Collect occurrences from what already records them, cheapest first,
   and skip a source that is not there:
    - the gate's history, from the same `suwgate dashboard --json`: in `rounds.redSteps`, a step that made ship
      red again and again; in `exceptions`, the same guard switched off twice;
    - the guard candidates of step 3 that two pull requests name;
    - git, the last 30 days on the main branch: reverts, and a fix commit that follows a change to
      the same files within days (`git log --since=30.days`), and review comments of merged pull
      requests when `gh` answers;
    - the owner's corrections: the Claude Code conversations of this repository from the last 7 days
      on this machine, when their folder exists. Read only what the owner wrote, in a subagent, and
      keep one line per correction: what the agent did and what the owner wanted instead. Quote nothing
      else from a conversation.
    - a rule that `AGENTS.md` states, was broken twice above, and that nothing enforces.

    For each class name the highest level that would end it, and say in a few words why the level
    above does not work:
    1. the structure: one supported way, one owner of the state, the wrong import or the old way removed;
    2. a type, a lint rule or a guard of the gate, whose message names what to use instead;
    3. a test at the public boundary;
    4. a line in `AGENTS.md`, only for a judgment nothing can check: nothing fails when an agent skips it.

    A class that the gate catches late moves down, not up: say which earlier place could catch it
    (the hook after an edit, the quick gate instead of CI).

5. **Untangle the code**, only when the repository has suwgate and the cleaning pays off (`garden.due`) or a number of
   question 5 is among `breakouts`. `structure[].worst` of `suwgate dashboard --json` lists per part the files that
   changed since the last cleaning, in the order of changes times reach: start at the top. For each file, cut what
   keeps it in a tangle (`tangledWith`, the files of its cycle) and what it shares in secret with the files it
   changes together with (`coupledWith`, a pair of `structure[].pairs` with no dependency between them: move the
   shared knowledge to one owner both import). Each cut is a small pull request of its own on a branch
   `chore/garden-<date>-<n>`, a refactor with the behaviour unchanged, shipped with `/suwgate:ship`, and merged
   once CI is green. Stop when the work of those pull requests reaches the extra cost that called the cleaning.
   Before the first of them is merged, that is `garden.excessPulls`; once one is merged, the cleaning has begun and
   `suwgate dashboard --json` gives `garden.calledByPulls`, the extra cost that called it, and `garden.costPulls`,
   the work its pull requests used so far, both in pull requests of the usual size: stop when `costPulls` reaches
   `calledByPulls` (`null` means a merged pull request of the cleaning has no work record: stop after the one under way and say so). The next cleaning goes on from the new top of the list.

6. **Exceptions to the rules**, only when the repository has suwgate. Question 8 of `suwgate dashboard --json` has
   four groups; their norm is zero. You keep `suwgate-garden.yml` at the root (schema
   `schema/suwgate-garden.schema.json`; the guard `garden-registry` checks it in the quick gate; days are YYYY-MM-DD,
   today is the day you look). Never write a switched-off guard into it: those are found by scanning.
    - **Workarounds.** Code that goes around a rule gets its own named function or class, so it needs no comment, and
      an entry: `symbol`, `file`, `reason` (why the rule cannot hold here, in plain words), `since` and `checked`
      (today). For each one with the status "its code changed: garden checks", read its code: still needed, set
      `checked` to today; the rule can hold now, remove the workaround and its entry in the same pull request; the
      guard says the symbol is gone, remove the entry or point `file` to where it moved.
    - **Guards switched off** (exceptions and skips of `suwgate.yml`, skipped tests, linter directives). For each one
      with "its code changed: garden checks", check its reason still holds; if not, remove it. One with no reason
      gets one in the code where the tool allows it (`test.skip(condition, "why")`, `Skip = "why"`,
      `Justification = "why"`); otherwise remove the skip.
    - **Numbers without a reason.** A number in the code that shapes what the product shows or does, with no reason
      in a spec, an ADR or the notes: at most ten per run, each an entry `number`, `file`, `context` (what changes for
      the user if it goes up or down), `since` and `proposal`: `back` (write the reason yourself, then remove the
      entry), `ask` (only the owner decides) or `remove`.
    - **Promises without a guard.** A promise of a spec that no test or guard holds: an entry `promise`, `file`,
      `context` (what breaks unnoticed meanwhile), `since` and `waitsFor` (the guard it waits for). Remove it once
      that guard exists.

## What to do with it

- **One cleaning, one day in its branches.** Every pull request of this run is on a branch
  `chore/garden-<date>` or `chore/garden-<date>-<n>`, with the same `<date>` (YYYY-MM-DD, the day the run started)
  in all of them: the dashboard takes the pull requests of one date as one cleaning, and the newest of them merged
  as its date.
- **Documentation fixes** (step 1, where the repository is right and the text is wrong): make them
  on a branch `chore/garden-<date>` from the main branch and take it to a pull request with
  `/suwgate:ship`. Keep each pull request small enough to read in a minute: one kind of fix
  or one file per pull request, the next on `chore/garden-<date>-2` from the main branch again
  (never stacked). When the text is right and the repository is wrong, or it is unclear which,
  it is not a fix: it goes on the list.
- **Untangling** (step 5) ships as its own small pull requests, as that step says.
- **Exceptions** (step 6): the registry entries and the removed workarounds or skips go on a branch of their own,
  like the documentation fixes.
- **Mistake classes** (step 4) are never fixed by this run: a new guard, a lint rule or a change of
  structure is the owner's decision and the next task's work. Each goes on the list as one line: the
  class, how many times and where, the level proposed.
- **Everything else** goes on one short list in chat: at most ten lines, most valuable first, each line
  one finding and who decides (the owner, or the next task). More than ten: keep the ten that save
  the most work and say how many were left out.
- End with the status line. The cleaning leaves no trace of its own: its merged pull requests are the trace.

## When it runs

Not on a schedule: a week without work cleans for nothing and a week of thirty pull requests cleans too late. The
extra cost grows only when agents merge pull requests, so the next agent session notices it: the suwgate context at
session start says "Time for garden" and the agent runs this skill. That is why it does not set
`disable-model-invocation`.
