---
"@maniumek/suwgate": minor
---

Ship gets faster in two places. `/suwgate:ship` now runs the review before the first push, so its fixes ride the first CI run instead of a second one: on suwstocks, 26 of 27 reviews ran after a CI wait, and 19 of them were followed by another ship and another CI run. The pre-commit hook skips the quick gate when the files are the ones the gate last passed on: the Stop hook and pre-commit share one mark of the working tree's content instead of the commit, so committing what a turn already checked no longer runs the quick gate a second time. gitleaks still runs on every commit.
