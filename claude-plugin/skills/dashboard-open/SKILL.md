---
name: dashboard-open
description: Write the suwgate dashboard of the current repository and open it in the user's browser with the platform's opener (/suwgate:dashboard writes it without opening a tab). Start it only when the user types /suwgate:dashboard-open or explicitly asks to open the dashboard, never on your own initiative.
---

# Open the dashboard

Use the repository's own suwgate (see the `suwgate` skill); `suwgate` below stands for it.

1. Run `suwgate dashboard`. Its output is the path of the page.
2. Open the path in the default browser with the platform's opener: `xdg-open <path>` on Linux, `open <path>` on macOS, `start "" <path>` on Windows (`cmd /c start`). If none works or none exists, do not try another way: print the path and say the tab could not be opened.
3. Answer in one line: the path, and that the page does not refresh itself (run this again for a fresh one).
