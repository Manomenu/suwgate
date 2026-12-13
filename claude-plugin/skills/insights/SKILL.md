---
name: insights
description: Answer questions about where a repository's shipping loses time and what needs the owner, from data, not from guesses: whether anything is stuck, keeps breaking or is flaky, whether the gate can be bypassed, how long a pull request takes and whether a suwgate version made it faster, where the time goes, why ship runs again, what agents wait for permission on, how runs at once slow a step. Reads suwgate dashboard --json and changes nothing.
when_to_use: The user asks how shipping or the gate is doing, what is broken or stuck, whether the main branch is protected, where the time goes, whether a change helped, or asks for a status of the repository's method; or you are about to propose a guard, an exception or a change of the gate or of the way of shipping.
---

# Insights

Answer from the repository's own data. Never guess a number.

## Get the data

```bash
suwgate dashboard --json            # everything, one JSON object, 90 days
suwgate dashboard --json --days 7   # another period
suwgate stats --json                # only the run numbers of the gate, when nothing else is needed
```

`suwgate` is the repository's own binary (see the `suwgate` skill). The command writes no file and records no run. It calls `gh` for the wall, the merged pull requests and the runs of CI newer than the last one it read (kept 90 days in the git directory); when `gh` cannot answer, `sources` says so and the rest is still complete.

## Question to field

| Question                                  | Field       | How to read it                                                                                                                                                                                                                                                                 |
| :---------------------------------------- | :---------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does anything need the owner?             | `attention` | Each item has `kind` (`wall`, `hook`, `stuck`, `notorious`, `slow`, `flaky`, `cleaning`), `text` and `fix`, the thing to do; quote the fix. Empty means nothing needs the owner. A wall check that holds never appears; `the wall was not checked` means `gh` could not answer |
| What was read, and what not?              | `sources`   | `sources.ci.state` is `synced`, `unavailable` (then `reason`) or `off`, `syncedTo` up to when; `sources.pulls.state` is `read`, `unavailable` (then `reason`) or `off`                                                                                                         |
| How long does a pull request take?        | `pullTimes` | `medianSeconds` from the first run of the gate on its branch to the merge, `stages` (`build`, `ship`, `review`), `pulls[]` one per merged pull request, `withoutRuns` those with no run here; `null` is fewer than 5 samples, never zero                                       |
| Is it getting faster, did a version help? | `pullTimes` | `today` (by hour) and `byDay` points with `count` and `medianSeconds`; `changes` the suwgate versions with their date; `beforeAfter` the medians before and after the last change                                                                                              |
| Where does the time go?                   | `work`      | `work.kinds[]` (`gate`, `ci`, `review`, `pull request and proof`, `commit and push`, `own work`) with `times`, `totalMs`, `medianMs`; `work.permission` the waiting for a person's permission; `work.workMs` the whole work                                                    |
| Why does ship run again?                  | `rounds`    | `medianPerPull` and `pullsCounted`; `reasons[]` with `reason` (`first`, `review`, `main`, `ci`, `change`, `not recorded`) and `rounds`                                                                                                                                         |
| What do agents ask permission for?        | `asked`     | Rows with `asked` (the tool, or the first three plain words of each part of a command, joined by ` + `); `work.permission.withoutCommand` counts older prompts left out of the rows, `times`, `totalMs`, `longestMs`, the longest total first                                                                                                                                                    |
| Do runs at once slow the gate?            | `parallel`  | `step` the slowest step; `lines[]` one per `level` (`1`, `2`, `3`, `4 or more` runs at once) with `overall` and daily `points`                                                                                                                                                 |
| Is a test flaky?                          | `flaky`     | `tests[]` with `test`, `step` and `commits` on which it failed and passed; `pairs` the commits with two or more full runs it is based on (0: no data yet)                                                                                                                      |

Other fields: `schemaVersion` (2), `repository`, `days`, `generated`.

## Rules

- The history is this machine's runs joined with the runs of CI; runs of other computers are not in it. When a source was not read, or a median is `null`, say so before you draw a conclusion.
- Never present a number that is not in the JSON. If the question needs one that is not, say what is missing.
- Report to the owner in at most ten lines, the most important first: what needs them, then where the time goes, then the rest.
- This skill only reads. Do not change `suwgate.yml`, a guard or a GitHub setting because of what you read; propose it.
