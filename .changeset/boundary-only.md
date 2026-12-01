---
"@maniumek/suwgate": minor
---

New opt-in setting `steps.configure.criteria-ran.settings.boundaryOnly` (default `false`): when `true`, `criteria-ran` fails a unit test that names an acceptance criterion id, so a criterion is guarded at the public boundary (an e2e, API, CLI or consumer test). The kinds marked unit are `web test (vitest)` and `unit test (vitest)`; a kind of `criteria.json` joins them with `"unit": true`. `criteria-ran` now also reads the kinds of `criteria.json`. A repository adopts it by setting `boundaryOnly: true` and moving each id from its unit tests to a boundary test, or out of the spec.
