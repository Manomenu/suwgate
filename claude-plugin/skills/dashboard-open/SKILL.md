---
name: dashboard-open
description: Open the live suwgate dashboard of the current repository in the user's browser: reuse a server of this repository that already answers, else start suwgate dashboard --serve in the background, then open its address with the platform's opener (/suwgate:dashboard starts it without opening a tab). Start it only when the user types /suwgate:dashboard-open or explicitly asks to open the dashboard, never on your own initiative.
---

# Open the dashboard

Use the repository's own suwgate (see the `suwgate` skill); `suwgate` below stands for it.

1. Find a server of this repository. The repository name is the owner and the repository of `git remote get-url origin` with a slash between them, else the folder's name. For each port from 4780 to 4800 (the server takes the next free port when one is busy), run `curl -s -m 2 http://127.0.0.1:<port>/` and look for `<title>suwgate · <name></title>`. The first match is the address to reuse: `http://127.0.0.1:<port>/`.
2. When none answers, start one in the background (the Bash tool with `run_in_background`): `suwgate dashboard --serve`. Its first output line is the address.
3. Open the address in the default browser with the platform's opener: `xdg-open <address>` on Linux, `open <address>` on macOS, `start "" <address>` on Windows (`cmd /c start`). If none works or none exists, do not try another way: print the address and say the tab could not be opened.
4. Answer in one line: the address, and how to stop it (end the background task, or `kill` the `suwgate dashboard --serve` process). If you reused a running server, say so.

Never leave more than one server running for the repository. The page listens on 127.0.0.1 only, is read-only and writes nothing.
