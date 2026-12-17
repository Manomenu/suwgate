---
"@maniumek/suwgate": minor
---

`suwgate ship` first fetches `master` from `origin` and refuses a branch that does not hold it, before any step and without a ship record, because CI tests the pull request merged with that `master`: merge it into the branch (a plain merge, never a rebase) and run ship again. When the fetch fails (no network, no remote) ship goes on and says in one line that it did not check. The dashboard names the round after that merge "after merging the main branch it was behind".
