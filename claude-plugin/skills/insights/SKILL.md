---
name: insights
description: Answer questions about where a repository's shipping loses time and what needs the owner, from data, not from guesses: whether anything is stuck or flaky, whether the gate can be bypassed, what a change costs and whether it grows, whether a cleaning pays off, where the agent's time goes, why ship runs again, what stops the agent for a yes, how runs at once slow a step, how tangled the code is, what mistakes got past the review, which exceptions to the rules exist. Reads suwgate dashboard --json and changes nothing.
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

A number is `{unit, value, change, samples, trend}`: `change` is since the last cleaning (`null` when too few samples), `trend.points` the daily line, `trend.channel` the fitted channel (`null` before 10 pull requests before and 5 after the last cleaning) and `trend.off` `worse` or `better` when the last point left it.

| Question                                    | Field              | How to read it                                                                                                                                                                                                                                                                  |
| :------------------------------------------ | :----------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Does anything need the owner?               | `now`, `later`     | Items with `kind`, `text` and `fix`; quote the fix. `later` holds only `garden`. Empty means nothing needs the owner                                                                                                                                                            |
| What was read, and what not?                | `sources`          | `ci`, `pulls` and `findings`, each with `state` (`synced` or `read`, `unavailable` with `reason`, `off`)                                                                                                                                                                        |
| Is it time for a cleaning?                  | `garden`           | `excessPulls` the extra cost since the last cleaning and `costPulls` what its pull requests cost, both in pull requests; `calledByPulls` the extra cost that called it; `due`; `breakouts` and `questions`                                                                      |
| What does a change cost, does it grow?      | `cost`             | `rows[]` per `kind` and `size` with `work` (minutes of agent work) and `rounds`; `fewer` the kinds with under 5 PRs; `pulls[]` the data                                                                                                                                         |
| Where does the agent's time go?             | `work`             | One number per kind of work, minutes per pull request                                                                                                                                                                                                                           |
| Why does ship run again?                    | `rounds`           | `rows[]` per `reason` with `rounds` per pull request; `redSteps[]` the steps that made ship red with their `fix`                                                                                                                                                                |
| What stops the agent for a yes?             | `asked`            | `rows[]` with `asked`, `stops` per pull request and `fix` (`your yes`, `allow rule`, `split`)                                                                                                                                                                                   |
| Do runs at once slow the gate?              | `parallel`         | `step` the slowest step; `rows[]` per `level` with `medianSeconds` and `work` (how much more gets done together than one alone)                                                                                                                                                 |
| How tangled is the code, where to untangle? | `structure`        | Per part (`profile`): `reach`, `tangle`, `coupling`; `pairs` changed together with no dependency; `worst` the files in changes × reach order                                                                                                                                    |
| What mistakes got past the review?          | `findings`         | `caught[]` per kind with `count` (and `findings` for `other`), only findings a PR fixed; `noise` the findings left without a change, `noisy` them with `why` when the noise breaks its trend; `fresh` the fixes of code written since the last cleaning, `freshFixes` their PRs |
| Which exceptions to the rules exist?        | `exceptions`       | `groups[]` with `count` and `items` (what, place, reason, since, status)                                                                                                                                                                                                        |
| Which numbers grow faster than their trend? | `breakouts`        | `question`, `row`, `column` and the number itself                                                                                                                                                                                                                               |
| Which tests are flaky or machine-dependent? | `flaky`, `machine` | `test`, `step`, `commits`; `flaky` also the CI `runs` it failed in: tests with the same runs failed together, one shared cause                                                                                                                                                  |

Other fields: `schemaVersion` (3), `repository`, `days`, `generated`, `gardens`, `versions`.

## Rules

- The history is this machine's runs joined with the runs of CI; runs of other computers are not in it. When a source was not read, or a median is `null`, say so before you draw a conclusion.
- Never present a number that is not in the JSON. If the question needs one that is not, say what is missing.
- Report to the owner in at most ten lines, the most important first: what needs them now, then whether a cleaning pays off, then the rest.
- This skill only reads. Do not change `suwgate.yml`, a guard or a GitHub setting because of what you read; propose it.
