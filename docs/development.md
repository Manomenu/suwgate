# Development

## Requirements

- Node 24 and pnpm 12 (`corepack enable`), `just`.
- The .NET 10 SDK (`global.json`; tests run on Microsoft.Testing.Platform).
- For the full gate: `shellcheck`, `gitleaks`, `python3` and `curl` (the `criteria` step downloads its pinned `vdoc.py` once into
  `~/.cache/suwagent/`; without network it is SKIP). A missing tool is reported as SKIP (a failure in CI), and the report ends with
  `NOT VERIFIED: <steps>`.
- A POSIX shell: steps are bash commands. On Windows use Git Bash.

Once per clone: `just sync` (the git hooks, the packages from the lockfiles, CSharpier).

## Everyday commands

```sh
just                  # every recipe, grouped
just check-quick      # node src/cli.ts check --quick: the guards, and what changed
just check            # node src/cli.ts check: the whole gate, the same CI runs
just dist check       # build dist/ and run the built CLI, as npm ships it
just pack             # the .NET packages into .artifacts/nupkg
just changeset        # describe a change of src/ or schema/ and version it in this branch
just fmt              # Prettier and CSharpier
```

suwgate checks itself: `suwgate.yml` names the profiles `library` and `dotnet`, adds a `dotnet pack` step and a start of the built CLI,
and skips `attw` with its reason. `node src/cli.ts` runs the CLI from its sources (Node strips the types), so a change is checked by
the gate it changes.

## Trying a change in another repository

In the other repository: `pnpm add -D link:../suwgate` after one `pnpm run build` here. Running `node ../suwgate/src/cli.ts`
from its root does not try the change: the CLI hands over to the suwgate that repository has installed. For the .NET packages, `just pack` and add `.artifacts/nupkg` of this repository
as a local source in that repository's `nuget.config`. Neither a `link:` nor a local source reaches its commit.

## Releases

The CLI: every change of the package carries its new version and CHANGELOG entry, written by `just changeset` in its own branch (the `changeset` step refuses a changeset left unversioned); the merge into `master` publishes
`@maniumek/suwgate` with npm trusted publishing (provenance included). The .NET packages: the version in
`Directory.Build.props` and a `nuget-v<version>` tag ([ci.md](ci.md#nuget-versions-and-tags)).

## Merging a branch

A branch is merged into `master` and then deleted, locally, on the remote and with its worktree. `gh pr merge --delete-branch`
fails when `master` is checked out in another worktree (it switches the current checkout to `master` first): merge without
`--delete-branch`, then `git push origin --delete <branch>` and delete the worktree and the local branch as `AGENTS.shared.md`
says, never moving the main checkout.
