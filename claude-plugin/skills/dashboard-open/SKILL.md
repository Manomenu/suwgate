---
name: dashboard-open
description: Write the suwgate dashboard of the current repository and open it in the user's browser (/suwgate:dashboard writes it without opening a tab). Start it only when the user types /suwgate:dashboard-open or explicitly asks to open the dashboard, never on your own initiative.
---

# Open the dashboard

Use the repository's own suwgate (see the `suwgate` skill); `suwgate` below stands for it.

1. Run `suwgate dashboard --open`. It writes the page, prints its path and opens it in the default browser.
2. If it says no browser could be opened, do not try another way: give the path and say the tab could not be opened.
3. Answer in one line: the path, and that the page does not refresh itself (run this again for a fresh one).
