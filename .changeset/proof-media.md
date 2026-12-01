---
"@maniumek/suwgate": minor
---

The e2e preset records a video and a screenshot of every test in CI, and gate.yml keeps the Playwright output folder `e2e/test-results` as the artifact `proof-media` when the gate passes. A repository whose Playwright config is not in `e2e/` must set `outputDir` there.
