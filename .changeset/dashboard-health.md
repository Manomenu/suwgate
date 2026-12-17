---
"@maniumek/suwgate": minor
---

The dashboard answers whether the repository stays healthy while agents change it fast, and garden starts by itself when cleaning pays off.

- Quality part, questions 6 to 9: code structure (reach, largest tangle, hidden coupling beyond chance, backfilled from master), errors caught by kind with review noise apart, exceptions to the rules, and "What waits for garden": the sum of excess agent work since the last garden against that garden's cost, in pull requests, per kind, size and environment (laptop, cloud, CI), with the work garden takes on next.
- Garden trigger: when the sum reaches the threshold, `suwgate context` tells the agent to run /suwgate:garden on its own branch without asking the owner; one cleaning at a time; the last garden is read from master's `chore/garden-*` pull requests. `suwgate garden-ran` and `suwgate-garden.jsonl` are removed.
- Gate changes: the edit hook no longer blocks gate files and `ALLOW_GATE_EDIT` is gone. A new core guard `gate-changes` refuses a branch that changes gate files and product code together; the edit hook says so at edit time. Breaking: `settings.hooks.protected` is replaced by `settings.gate-changes.files`; move the list there.
- Tests bound to promises: guard `criterion-tests` flags a criterion whose text changed while its test did not (`suwgate reworded <id>` confirms); ship runs new or changed e2e tests ten times.
- Cloud sessions send their records in the background to branch `suwgate-history`; the dashboard reads them, and a merged pull request with no record of agent work is shown in the panel.
- Flaky tests failing together are one item; a long chip of an ⓘ wraps; nothing on the page sticks out of its box, held by a headless-browser test.
