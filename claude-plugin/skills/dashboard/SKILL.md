---
name: dashboard
description: Start the live suwgate dashboard of the current repository in the background and give the user its address, without opening a browser tab (/suwgate:dashboard-open does that); with the argument file, write the static page instead and give its path. Start it only when the user explicitly asks for it (by name or by plain words), never on your own initiative.
argument-hint: "[file]"
---

# Dashboard

The dashboard is one read-only page with the whole method of this repository. Use the repository's own suwgate (see the `suwgate` skill); `suwgate` below stands for it.

Argument: $ARGUMENTS

## Live, the default

1. Check first that no server of this repository already runs. The repository name is the owner and the repository of `git remote get-url origin` with a slash between them, else the folder's name. For each port from 4780 to 4800, `curl -s -m 2 http://127.0.0.1:<port>/` and look for `<title>suwgate · <name></title>`. When one answers, give that address and stop here.
2. Otherwise start it in the background (the Bash tool with `run_in_background`):
    ```bash
    suwgate dashboard --serve
    ```
3. Read its first output line: `http://127.0.0.1:<port>/`. That is the address, and it is the port actually taken when 4780 was busy.
4. Answer in one line: the address, and that it follows the gate live while a browser tab stays open.
5. Tell the user how to stop it: end the background task, or `kill` the process of `suwgate dashboard --serve`. Never leave more than one server running for the repository.

It listens on 127.0.0.1 only and writes nothing.

## With the argument `file`

Run `suwgate dashboard` (it ends). Give the path it prints, in one line. The file is `suwgate-dashboard.html` in the git common directory unless `--out <path>` was given; it has no script and opens without a server.
