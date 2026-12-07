---
"@maniumek/suwgate": patch
---

When the cleaning is due (50 pull requests merged into master since the last one), `suwgate context` asks the agent at session start to offer the owner, once and in one line, to run `/suwgate:garden` on a branch of its own, instead of only counting it among the things that need the owner. The dashboard shows the same item from the same rule.
