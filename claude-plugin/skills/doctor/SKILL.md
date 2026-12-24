---
name: doctor
description: "Check with suwgate doctor that the main branch takes only a change whose gate passed in CI: whether it is protected, or the gate can be bypassed."
---

# Doctor

Run the repository's own `suwgate doctor` (see the `suwgate` skill). It reads the rules and the branch protection of the main branch through `gh` and checks that `core.hooksPath` and the hooks are wired here. It is read-only and needs the network.

- Exit 0: say the wall is up, with the line it printed.
- Exit 1: report every finding as it printed it, the target and the fix sentence, one per line. Do not reword the fix and do not invent one.
- Exit 2: it could not check (no `gh`, not logged in, no GitHub remote, a login that cannot read the protection). Say which, with what to do as it printed it. Nothing was checked.

Say plainly that changing a GitHub setting (a ruleset, a required check) is the owner's click in the repository settings. Do it yourself only when the owner asks you to, and then with the owner's own `gh` login. Never edit `.githooks`, `.claude/settings.json` or `suwgate.yml` to make a finding go away.
