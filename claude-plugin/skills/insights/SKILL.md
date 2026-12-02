---
name: insights
description: Answer questions about the state of a repository's quality gate from data, not from guesses: whether anything needs the owner, whether the gate can be bypassed, what breaks most and where, whether the gate is getting slower or redder, which acceptance criteria have no test, which guards never fire, which hooks are missing, when the last cleaning was. Reads suwgate dashboard --json and changes nothing.
when_to_use: The user asks how the gate is doing, what is broken, whether the main branch is protected, which guards are useless, whether the specs are tested, or asks for a status of the repository's method; or you are about to propose a guard, an exception or a change of the gate.
---

# Insights

Answer from the repository's own data. Never guess a number of the gate.

## Get the data

```bash
suwgate dashboard --json            # everything, one JSON object, 30 days
suwgate dashboard --json --days 7   # another period
suwgate stats --json                # only the run numbers, when nothing else is needed
```

`suwgate` is the repository's own binary (see the `suwgate` skill). The command writes no file and records no run. It calls `gh` for the wall; when `gh` cannot answer, `wall` says so and the rest is still complete.

## Question to field

| Question                                | Field                           | How to read it                                                                                                                                                                                           |
| :-------------------------------------- | :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does anything need the owner?           | `attention`                     | Each item has `kind` (`wall`, `broken`, `have`), `text`, `detail` and the `part` it belongs to. Empty means nothing needs the owner                                                                      |
| Can the gate be bypassed?               | `wall`                          | `wall.checks[]` with `state` `holds`, `broken` (then `detail` is the fix sentence, quote it) or `unchecked` (then `detail` is why); `wall.checkedAt` says how old it is                                  |
| What breaks most, and where?            | `stopped`, `branches`           | `stopped[]`: guard or step `id`, `kind`, `runs`, `last`, `branches`, newest first. `branches[]`: `runs`, `red`, `lastRed.at` and `lastRed.cause`                                                         |
| Is the gate getting slower or redder?   | `runs`                          | `runs.trends.redShare`, `quickMedian`, `overBudget` each give `now`, `before` (the previous period of the same length) and six `buckets`; `runs.modes`, `runs.quick`, `runs.slowestSteps`, `runs.perDay` |
| Which acceptance criteria have no test? | `criteria`                      | Entries whose `tests` is empty. `null` means the repository has no spec                                                                                                                                  |
| Which guards never fire?                | `quietGuards`                   | Guards that ran in the period with no finding. Name the period (`days`) and say a quiet guard may still guard something rare                                                                             |
| Which hooks are missing?                | `hooks`                         | `hooks[]` with `id`, `where` and `wired`; the five are guard-edit, guard-pr, stop, pre-commit, pre-push                                                                                                  |
| What does the repository have?          | `steps`, `guards`, `exceptions` | `guards[]` have `set` (`core` or a set) and `state` (`active`, `set not taken`, `skipped`); `exceptions[]` have `reason` and `covered`, the findings it let through in the latest run of that guard      |
| When was the last cleaning?             | `garden`                        | `garden.at` and `garden.found` per kind; `null` means it has not run here                                                                                                                                |
| How is the agent set up?                | `plugin`                        | The installed suwagent: version, skills, hooks, agents; `null` means not installed                                                                                                                       |
| What does a part mean?                  | `about`                         | One sentence per part (`wall`, `runs`, `broken`, `branches`, `have`, `criteria`, `suwagent`, `cleaning`); use it to explain a part the way the page does                                                 |

Other fields: `schemaVersion` (1), `repository`, `days`, `generated`.

## Rules

- The history is this machine's only: runs of CI and of other computers are not in it, and the full gate runs only in CI. When `runs.runs` is small, or `runs.modes` has no `full`, say so before you draw a conclusion.
- Never present a number that is not in the JSON. If the question needs one that is not, say what is missing.
- Report to the owner in at most ten lines, the most important first: what needs them, then what breaks, then the rest.
- This skill only reads. Do not change `suwgate.yml`, a guard or a GitHub setting because of what you read; propose it.
