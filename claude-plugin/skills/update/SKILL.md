---
name: update
description: Update the installed suwgate plugin to the latest version on GitHub by running the Claude Code plugin update commands, say what the user has to do for this session to use it, and compare the plugin with the suwgate the current repository has installed. Start it only when the user explicitly asks for it (by name or by plain words), never on your own initiative.
allowed-tools:
    - Bash(claude plugin list)
    - Bash(claude plugin marketplace update suwgate)
    - Bash(claude plugin update suwgate@suwgate)
    - Bash(suwgate --version)
      - Bash(pnpm exec suwgate --version)
---

# Update suwgate

The installed copy of the plugin is cached and changes only when it is updated. Run these commands in order (Claude Code docs: "Install and manage plugins", `plugin marketplace update` and `plugin update`):

1. Note the installed version: the `Version:` line under `suwgate@suwgate` in
    ```bash
    claude plugin list
    ```
2. Refresh the marketplace from GitHub:
    ```bash
    claude plugin marketplace update suwgate
    ```
3. Update the plugin. The scope it is installed at is found by itself:
    ```bash
    claude plugin update suwgate@suwgate
    ```
4. Run `claude plugin list` again and compare the version.

If a command fails, show its error and stop. Typical causes: no network or no access to GitHub, or the plugin installed under another name (then `claude plugin list` shows the right `name@marketplace`; use it).

Then compare with the repository. The plugin describes suwgate 0.28.0 (the line "Describes suwgate" of the `suwgate` skill). Run the repository's own `suwgate --version` (see the `suwgate` skill for finding the binary). When the repository's version is older than the one the plugin describes, say in one line that `suwgate stats`, `suwgate doctor`, `suwgate dashboard` and `suwgate garden-ran` are missing there, or the dashboard's part Shipping time, and how to upgrade: the repository's package manager (`pnpm update @maniumek/suwgate`, or `npm`/`yarn` likewise), then `suwgate agents-shared` and commit the copy. Do not upgrade it yourself.

Report in at most 3 lines: the version before and after, or that it was already the latest. If it changed, tell the user to run **`/reload-plugins`** (or start a new session) to load it in this session: the skill can't run that command itself. Mention in one line that `/suwagent:update` updates the other plugin. Mention once that auto-update makes this automatic: `/plugin` → **Marketplaces** → `suwgate` → **Enable auto-update**, or `"autoUpdate": true` on the `suwgate` entry of `extraKnownMarketplaces` in `~/.claude/settings.json`.
