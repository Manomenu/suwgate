---
name: garden
description: One weekly gardening run over a repository, in a fixed order. It finds where the documentation has drifted from the repository (commands, files, skills, guards or flags that no longer exist, wrong counts, one rule stated in several files with different words), reads what the gate says about itself (`suwgate stats` and `suwgate doctor`) and collects the guard candidates of recent review pages nobody acted on. It fixes documentation only, in small pull requests through /suwgate:ship, and lists everything else for the owner in at most ten lines. Start it only when the user asks for it or a schedule runs it, never on your own initiative.
when_to_use: The user says "garden", "ogródek", "weekly cleanup", "sprawdź czy dokumentacja się nie rozjechała", or a scheduled task runs it.
argument-hint: "[empty: the current repository]"
---

# Garden

A short run, once a week, that keeps the repository's words true and shows the owner what the gate
says about itself. It fixes only documentation. It never touches product code, tests, the gate,
hooks or specs, and it never removes or edits a guard, an exception or `suwgate.yml`.

Start from the main branch, up to date and clean; if the tree is dirty, say so and stop. Read
`AGENTS.md` first for the repository's commands and what it names as the gate.

## One run, in order

1. **Drift between documentation and the repository.** Read `README.md`, `AGENTS.md`, `CLAUDE.md`
   and `docs/*.md` (not `docs/visual/`; the specs are not yours). For each thing they name,
   check it exists: a command or script (run `--help` or read it, do not run it for effect), a file
   or folder, a skill or agent, a guard or step of the gate, a flag. Then the counts ("12 guards",
   "3 steps") against the real number, and a rule stated in two files with different words (name
   the files and the two wordings; the owner picks the one).
2. **What the gate says about itself**, only when the repository has suwgate (`suwgate.yml` at
   the root and `suwgate` on the path); otherwise skip this step and say so in the list.
   Run `suwgate dashboard --json` (and `suwgate stats --json` when only the run numbers are needed)
   and read it as the `insights` skill describes: `runs` and `stopped` for the gate's numbers,
   `quietGuards` for the guards with no finding in the period, `wall` for whether the main branch
   is protected by the gate's check. Report: guards with no finding in the period (quiet) and slow
   steps, as candidates for the owner; anything broken in `wall`, as it is. Read the numbers before calling a guard useless: a quiet
   guard in a short period proves nothing, so name the period.
3. **Guard candidates nobody acted on.** In the `review` folder under `docs/visual` (gitignored, so only this
   machine's pages exist), read the review pages from the last weeks and collect the guard
   candidates (the `guards` section). Drop the ones the repository already has now (check the
   gate's config, lint config, tests). List the rest, grouped when several name the same guard.

## What to do with it

- **Documentation fixes** (step 1, where the repository is right and the text is wrong): make them
  on a branch `chore/garden-<date>` from the main branch and take it to a pull request with
  `/suwgate:ship`. Keep each pull request small enough to read in a minute: one kind of fix
  or one file per pull request, the next on `chore/garden-<date>-2` from the main branch again
  (never stacked). When the text is right and the repository is wrong, or it is unclear which,
  it is not a fix: it goes on the list.
- **Everything else** goes on one short list in chat: at most ten lines, most valuable first, each line
  one finding and who decides (the owner, or the next task). More than ten: keep the ten that save
  the most work and say how many were left out.
- **Leave a trace**, when the repository has suwgate: as the last step run
  `suwgate garden-ran docs=<n> gate=<n> guards=<n>` with the number of findings of steps 1, 2 and 3
  (zero counts too). `suwgate dashboard` shows the date and these numbers as the last cleaning run.
  A suwgate without this command: skip it and say so. End with the status line.

## Scheduling it weekly

Documented in Claude Code's "Schedule recurring tasks in Claude Code Desktop", "Automate work with
scheduled tasks" (cloud) and "Run prompts on a schedule" pages. A scheduled run can start a skill
only when Claude may invoke it on its own, which is why this skill does not set
`disable-model-invocation`; the rule that it starts only on request or on a schedule is in
its description.

- **On the owner's machine (recommended: the plugin and `suwgate` are there).** In Claude Code
  Desktop: **Code** tab → **Scheduled** → **New task** → **Name** `garden`; **Instructions**
  `Run /suwgate:garden in this repository.`; turn on **Only on this computer**; **Local folder** the
  repository; **Trigger** → **Weekly**, pick the day and a time. Then **Edit** → **Worktree**, so a run
  does not use the checked-out branch. It runs only while the app is open and the computer is awake;
  a missed run is made up once. Or ask in a Desktop session: "set up a weekly task that runs
  /suwgate:garden in this repository every Monday at 9:07".
- **In the cloud** (runs with the computer off): `/schedule weekly on Monday at 9:07, run /suwgate:garden
and push to chore/garden-<date>`. A cloud run clones the repository fresh and pushes to branches that start with `claude` and a slash
  unless told otherwise. Plugins installed on the owner's machine are not loaded in
  cloud sessions and `suwgate` is not there, so this works only when the plugin is available to
  the cloud session; step 2 is skipped without suwgate. The cron is in UTC; the minimum interval is one hour.
- **Inside an open session**: `/loop 7d /suwgate:garden`; it stops after 30 days.
