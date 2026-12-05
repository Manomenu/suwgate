---
"@maniumek/suwgate": minor
---

`suwgate timing` shows where the time of shipping goes: every subagent, skill and shipping step (the gate, waiting for CI, the pull request, the recordings, the merge) with its count, total, median and share, nested under the agent or skill it ran in with that one's own work, and the waiting for a person apart, never inside a step: permission prompts and the time between turns. The plugin's hooks record it in the background through `suwgate hook timing` into `suwgate-timing.jsonl` in the git common directory. Nothing for a repository to change.
