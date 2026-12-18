---
"@maniumek/suwgate": minor
---

The dashboard's speed questions show only what was measured. A number with no measurement says so instead of showing 0 or a default.

- Question 1: the number in a row is the last point of its line, and its change is against the same measure on the last day before the last garden. Kind and size come only from a ship of 0.40.4 on. Sizes are thirds of every pull request with lines, with no window. A pull request is a bug fix from a `fix/` branch, from a `Behaviour unchanged: bug fix` or `Kind: bug fix` line in its description, or from a test that was red before.
- Question 2: the gate and waiting for CI come from the run records of the pull request's branch.
- Question 3: each ship reason counts only from the suwgate version that records it. An older round is `null`, not 0. `redSteps` names only a step that failed itself, not one marked failed in 0 s because a step it needs failed.
- Question 4: every stop of the period counts by command (`inPeriod`), also off the branch of a merged pull request. `leftOut` is only the stops without the whole record.
- Question 5: a step is compared only with the same work alone: the same mode and the same number of tests, which each step record now keeps as `tests`. `rows[].medianSeconds` is replaced by `slower`. With no sound comparison, nothing is advised.
- A trend gets no channel when every point before the garden is the same.

For a reader of `--json`: `schemaVersion` is 6.
- `parallel.rows[].medianSeconds` is now `slower`.
- `asked.rows[]` has `inPeriod`.
- `rounds.rows[].rounds.value` can be `null`.
