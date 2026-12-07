---
name: dashboard
description: Write the suwgate dashboard of the current repository, the page that shows where shipping loses time and what to change, and give the user its path, without opening a browser tab (/suwgate:dashboard-open does that). Start it only when the user explicitly asks for it (by name or by plain words), never on your own initiative.
---

# Dashboard

The dashboard is one read-only page: what needs the owner, then six questions about where shipping loses time. Use the repository's own suwgate (see the `suwgate` skill); `suwgate` below stands for it.

1. Run `suwgate dashboard` (it ends; it asks GitHub for the runs of CI and the merged pull requests, `--no-ci` asks for neither).
2. Answer in one line: the path it prints, and the first line of the attention panel ("Nothing needs you" or how many things do).

The file is `suwgate-dashboard.html` in the git common directory unless `--out <path>` was given; it has no script and opens without a server. There is no live mode: run the command again for a fresh page.
