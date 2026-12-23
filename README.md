<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/hero-dark.png">
  <img alt="suwgate, npm CLI and NuGet guards. One quality gate for every repository: one command runs the steps of its profiles and its guards, configured in one suwgate.yml. Tags: suwgate check, agent hooks, suwgate dev, CI workflows, Renovate preset. Terminal: suwgate check --quick prints PASS, all 8 steps in 4s (14 exceptions in suwgate.yml); suwgate step dotnet-test prints PASS, all 2 steps in 55s. Numbers: 4 profiles (web, library, dotnet, database), 25 steps the profiles bring, 37 repository guards, 14 .NET guards in xUnit, 3 hooks for agents and git, 3 reusable CI workflows." src="docs/visual/board/img/readme/hero-light.png" width="100%">
</picture>

suwgate is the one quality gate of a stack of repositories that agents and one developer work on: the CLI
[`@maniumek/suwgate`](https://www.npmjs.com/package/@maniumek/suwgate) on npm, and the .NET guards `Suwgate.Architecture` and
`Suwgate.Database` on NuGet. A repository says what it is in `suwgate.yml`; suwgate brings the steps, the guards, the hooks, the
tool presets, the local dev commands, the CI workflows and the Renovate preset.

## Install

Node 24 or later, pnpm, and a git repository:

```sh
pnpm add -D --save-exact @maniumek/suwgate
```

pnpm installs a version only once it is a day old (`minimumReleaseAge`). To take a new suwgate the day it is published, exclude the
package by name in `pnpm-workspace.yaml`: `minimumReleaseAgeExclude: ["@maniumek/suwgate"]`.

Once per machine, so that `suwgate` is a command in every repository:

```sh
npm install --global @maniumek/suwgate
```

The command on the machine is only a way in: started in a repository, it hands over to the version that repository pins, which is
the one CI runs, so the verdict is the same in both places. A repository that pins a version and has not installed it gets a
refusal with the folder to run `pnpm install` in, never a verdict from another version. Hooks keep calling the repository's own
binary by its path, so they work on a machine without the global command.

## Quick start

```sh
printf 'profiles: [web]\n' > suwgate.yml      # or library, dotnet, database, several at once
pnpm exec suwgate agents-shared                 # writes AGENTS.shared.md, the rules every repository shares
pnpm exec suwgate check                         # the whole gate; every finding says how to fix it
```

The first run lists what the repository still lacks (the hooks, the tool configs, the line in `AGENTS.md` that reads the shared
rules), each finding with its fix. Then, while working:

```sh
pnpm exec suwgate check --quick    # the guards, and the quick steps for what changed since master (20 s budget)
pnpm exec suwgate step             # the steps of this repository
pnpm exec suwgate step unit-tests -- -t "saves a note"   # one step and what it needs; after --, its tool's arguments
```

Wiring the hooks (`.claude/settings.json`, `.githooks/pre-commit`) and every other detail: [docs/usage.md](docs/usage.md).

## Why

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/why-dark.png">
  <img alt="Why one gate. Each repository on its own: its own check script, ci.yml, hooks and lint configs, copied and drifting apart; an agent says done with the tests red; an agent loosens a lint rule or edits a lockfile to get through; eslint-disable, #pragma and skipped tests hide exceptions in the code; a test file deleted or filtered out passes in silence; CI runs the gate again on a merge commit it already tested; dependency pull requests every day, merged by hand. With suwgate: one package, the repository keeps suwgate.yml and its own code; the Stop hook runs the quick gate after a turn that left uncommitted changes and red blocks the end of the turn; guard-edit refuses an agent's edit of generated files, and a branch that changes the gate with product code is refused; every exception is in suwgate.yml with a reason and a stale one fails; 0 tests run fails, and every .NET guard must leave evidence it ran; a tree stamp skips a tree that already passed; one Renovate run a week, two pull requests, merged when green." src="docs/visual/board/img/readme/why-light.png" width="100%">
</picture>

## How a change goes through it

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/flow-dark.png">
  <img alt="How a change goes through it. On your machine: an agent edits, and guard-edit runs before every edit (lockfiles, API types and migrations refused; gate mixed with product code flagged); the turn ends, and stop runs the quick gate within 20 seconds (guards and changed files, skipped when nothing changed); git commit runs pre-commit (gitleaks, then the quick gate; staged secrets refused); before done, suwgate ship runs every step except the e2e tests that did not change and records the tree; an agent never runs the full gate, CI does. In CI, gate.yml: proof asks whether the tree already passed, in a few seconds (a green ci/tree stamp of the same tree skips the gate); gate runs suwgate check --verbose, every step in parallel, browser tests and the holdout scenarios included (a SKIP fails in CI); stack runs the smoke test when smoke is true (its own compose project, free ports); stamp writes ci/tree after green (the merge push is proven); release with release-npm or release-nuget (the publish job stays in the caller). Every step has a ceiling; a missing tool is SKIP, and SKIP fails in CI; exit 0 green, 1 red, 2 usage or suwgate.yml problem." src="docs/visual/board/img/readme/flow-light.png" width="100%">
</picture>

The quick gate is what an agent meets after a turn that left uncommitted changes, so it has a time budget; the full gate is what CI runs. A step that cannot
run here (its tool is missing) is reported as not verified, never as passed.

## The gate

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/gate-dark.png">
  <img alt="The gate: profiles and their steps. web, a web app: pnpm-install, typecheck, lint, unit-tests, format, knip, e2e (Playwright, fresh database). library, an npm package: the Node steps, stories, publint, attw, consumer-app, visual, changeset (packed as npm ships it). dotnet, a .NET solution: dotnet-build, dotnet-format, dotnet-test, which runs the .NET guards (xUnit v3, CSharpier). database, PostgreSQL: database-up, the database guards, migrations stay unchanged (compose or your script). web and dotnet together: api-contract, api-version (oasdiff), contract-pins. Every repository: guards, compose, criteria, criteria-ran, shellcheck, gitleaks; holdout when suwgate.yml has the key holdout (scenarios kept outside the repository, CI only). Proof, not presence: 0 tests fail (Vitest, Playwright and xUnit reports, a run with no test is red); .NET evidence (every .NET guard of the profiles writes that it ran, or dotnet-test fails); configs in effect (tsc --showConfig and eslint --print-config keep the strict options on); criteria-ran (each acceptance criterion a test names ran and passed in this run). --quick: the guards and the quick steps, only for what changed since master, budget 20 s (quick.limitSeconds, SUWGATE_QUICK_LIMIT)." src="docs/visual/board/img/readme/gate-light.png" width="100%">
</picture>

Independent steps run in parallel, and each looks only where its profile lives. The steps of each profile, the criteria kinds and
what each step proves: [docs/usage.md](docs/usage.md#the-steps-of-the-profiles).

## The guards

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/guards-dark.png">
  <img alt="The guards. Repository guards, 37, in-process, the step guards. Agents: agents-shared, agents-file, hooks, human-docs, docs-paths. Layout and names: repository-layout, forbidden-names, required-files, just-modules. Configs: config-contents, vscode-settings, image-pins, compose-ports. Scripts: scripts-called, scripts-help (answers --help), media-recipes (a web app has just record and just screenshot). Dependencies: banned-npm-packages, banned-nuget-packages, unused-nuget-versions, dependency-direction. No comments: comments-hash, comments-css, comments-json, comments-markup, comments-sql, comments-csharp, comments-eslint, no-in-place-switches. Tests: test-timing, tests drive a fake clock, never real time. Kits wired: suwfrontkit-wiring, suwbackkit-wiring, openapi-versions, no-raw-colors, appsettings-bound. Database: connection-host, migrations-unchanged. Criteria: criteria-kinds, a repository's own kinds of guardrail are explained. .NET guards, NuGet, one xUnit test calls SuwgateGuards.VerifyAll. Suwgate.Architecture: architecture/ layers, endpoints, project-references, every-project-guarded, interfaces-have-two-implementations, nothing-obsolete, no-unused-types, forbidden-type-names, unique-type-names, one-type-per-file, no-escape-hatches, no-fixture-in-field, build-settings; and the build defaults: warnings as errors, analyzers, banned APIs. Suwgate.Database: database/ migration-script-names, NNNN_snake_case.sql, each number once. suwgate.yml: exceptions let one target through one guard, with a reason; a stale one fails; once: true for one branch; guards.skip and steps.skip, with a reason." src="docs/visual/board/img/readme/guards-light.png" width="100%">
</picture>

Guards that keep the gate honest always run; those that encode the owner's stack form the set `stack`, which a repository takes (the default) or leaves out with `guardSets` in `suwgate.yml`.
A guard reports every finding with its fix and never decides an exception itself: `suwgate.yml` holds the exceptions, each with
its reason. The .NET guards and build defaults: [Suwgate.Architecture](dotnet/Suwgate.Architecture/README.md).

## For agents

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/agents-dark.png">
  <img alt="For agents. hook guard-edit, Claude Code PreToolUse: refuses an edit of generated files and says when an edit mixes the gate with product code; a gate change is a pull request of its own. hook stop, Claude Code Stop: runs the quick gate after a turn that left uncommitted changes, unless they already passed it; red, the agent keeps working. hook pre-commit, git: gitleaks on the staged changes, then the quick gate; .githooks/pre-commit. AGENTS.shared.md: the rules every repository shares (test last, git, specs, names, secrets, no comments); suwgate agents-shared writes the copy; the agents-shared guard fails until it is current and AGENTS.md reads it first. Acceptance criteria as guardrails: every criterion id of a spec in docs/visual/spec/ is named by a test, a lint rule or a build rule (criteria), and the tests that name it ran and passed (criteria-ran). suwgate stats shows what the gate caught; suwgate doctor checks that the main branch takes only a change whose gate passed. Holdout scenarios: tests outside the repository that only name what failed." src="docs/visual/board/img/readme/agents-light.png" width="100%">
</picture>

Holdout scenarios keep end-to-end tests outside the repository, run only in CI: the agent learns which scenarios failed, never what they say ([docs/usage.md](docs/usage.md#holdout-scenarios-tests-the-agent-cannot-see-or-edit)).

## suwgate dev

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/dev-dark.png">
  <img alt="suwgate dev: the local stack. db (up, down, reset, psql, logs, status): the PostgreSQL of the compose file, or your own script. server (dotnet watch): restarted when it exits, output teed to a JSON log. tmux (start [--restart], stop): shell, server and web app in one session. logs (why did it fail?): the last warnings and errors; --trace one request. smoke (read-only requests): --ci builds and starts its own stack on free ports. checkout-env (eval in a worktree): own test databases and e2e ports per linked worktree. sibling (image, up, rebuild, down, status): a sibling repository's images, rebuilt when its checkout moved on. api-types, new: regenerates the API contract and the web app's types, as the api-contract step generates them. slow-tests (-n count), new: a report of the slowest .NET tests. dev: in suwgate.yml: only name is required; portOffset keeps repositories on one machine apart." src="docs/visual/board/img/readme/dev-light.png" width="100%">
</picture>

```sh
suwgate dev tmux start                 # the whole local stack in one tmux session
eval "$(suwgate dev checkout-env)"     # in a linked worktree: its own test databases and e2e ports
suwgate dev sibling suwagcms up        # a sibling's images, rebuilt if its checkout moved on, then started
suwgate dev api-types                  # the API contract and the web app's types, from the server
suwgate dev slow-tests e2e -n 20       # which browser tests take the longest (dotnet, e2e, unit)
```

Every subcommand answers `--help`. The `dev` section and what each command does: [docs/dev.md](docs/dev.md).

## CI, releases and dependencies

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/ci-dark.png">
  <img alt="CI, releases and dependencies. Reusable workflows, pinned by commit: gate.yml (proof, gate, smoke, stamp; tools installed with checksums; consumer: a kit tested in a real app); release-npm.yml (changesets: publish the version a merged branch moved, then build and pack; npm trusted publishing); release-nuget.yml (full history, dotnet pack in Release, the artifact nupkg; NuGet trusted publishing). Self-hosted fallback: private repositories move to local runners when the month's Actions minutes run out: CI_RUNNER=suw-local, set and cleared by a timer. Renovate for every repository: once a week (new pull requests on Monday before 6:00 Warsaw time); two pull requests (minor and patch in one, majors in the other); merged on green (Renovate merges once the checks pass, a red one stays open); holds follow peers (TypeScript held to what typescript-eslint accepts, moved by pull request). Left to people: the minimum SDK in global.json, PostgreSQL majors, Langfuse's stack, hash-pinned Python requirements." src="docs/visual/board/img/readme/ci-light.png" width="100%">
</picture>

A repository's whole `ci.yml` can be one job:

```yaml
jobs:
    gate:
        permissions:
            contents: read
            statuses: write
            pull-requests: read
        uses: Manomenu/suwgate/.github/workflows/gate.yml@<full commit sha>
        with:
            browser: chromium
```

The inputs, the tree stamp, the consumer test, trusted publishing and the Renovate preset: [docs/ci.md](docs/ci.md); the
self-hosted runners: [ci/self-hosted](ci/self-hosted/README.md).

## Which command, when

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/choose-dark.png">
  <img alt="Which command, when. While an agent works, after a turn with uncommitted changes: suwgate check --quick (the Stop hook). Before calling a change done: suwgate ship (every step except the e2e tests that did not change; CI runs them all). What did the gate catch: suwgate stats. Is the main branch protected: suwgate doctor. Which steps does this repository have: suwgate step (lists them). One step, with what it needs, and its tool's flags: suwgate step e2e -- --headed. Run the whole local stack: suwgate dev tmux start. The server failed, why: suwgate dev logs. A linked worktree needs its own databases and ports: suwgate dev checkout-env, with eval. A sibling repository's images are behind its checkout: suwgate dev sibling name up. suwgate was upgraded and agents-shared is red: suwgate agents-shared (writes the copy)." src="docs/visual/board/img/readme/choose-light.png" width="100%">
</picture>

<details>
<summary>suwgate --help</summary>

```text
usage: suwgate check [--quick] [--verbose] | suwgate step [<id> [--only] [--verbose] [-- <args>]] | suwgate hook <guard-edit|guard-pr|stop|pre-commit|pre-push|timing> | suwgate ship [--plan] | suwgate stats [--days <n>] [--json] | suwgate doctor | suwgate context | suwgate dashboard [--days <n>] [--no-ci] [--out <path>] [--open | --json] | suwgate review-kinds [--json] | suwgate reworded <criterion id> | suwgate dev <command> | suwgate agents-shared | suwgate --help | --version
  suwgate check            every step of the repository's profiles (suwgate.yml) and the repository guards
  suwgate check --quick    the guards, and the quick steps only for what changed since master; has a time budget
                           (SUWGATE_QUICK_LIMIT seconds, default 20) because the Stop hook runs it after an agent's turn
  --verbose                list every step with its time, also when all pass, and the whole output of a failed step; suwgate step also of a passed one
  suwgate step             the steps of this repository, with their titles and the tool that takes -- arguments
  suwgate step <id>        one step and the steps it needs (after, transitively), with the same report; not a gate
                           pass: the Stop hook does not count it. --only: that step alone. After --, arguments for the
                           step's tool: suwgate step e2e -- --headed -g notes (Playwright), suwgate step unit-tests --
                           -t "name" (Vitest), suwgate step dotnet-test -- --filter-method "*Notes*" (xUnit v3)
  suwgate hook guard-edit  Claude Code PreToolUse hook: refuses an agent's edit of generated files and of an existing
                           migration, and tells it when an edit mixes the gate with product code on one branch; only
                           files of its own project (CLAUDE_PROJECT_DIR, else the git checkout it runs in), with the
                           lists of its profiles
  suwgate hook guard-pr    Claude Code PreToolUse hook for Bash: refuses gh pr create and the commands of
                           settings.hooks.prCommands while the HEAD tree has no ship record, and --no-verify always;
                           only in a repository with suwgate.yml
  suwgate hook stop        Claude Code Stop hook: runs the quick gate when the turn left uncommitted changes that did not pass it yet
  suwgate hook pre-commit  git pre-commit hook: gitleaks on the staged changes, Prettier on them, then the quick gate unless the files are the ones it
                           last passed on (the Stop hook and pre-commit share that mark)
  suwgate hook pre-push    git pre-push hook: refuses a push of a branch whose tree has no ship record
  suwgate hook timing      Claude Code hook, wired by the plugin to run in the background: appends one line to suwgate-timing.jsonl in
                           the git common directory for a subagent's start and stop, a Skill call, a Bash command that is a step of
                           shipping (suwgate ship and step, waiting for CI, opening and merging the pull request, the recordings, git
                           commit and push), a permission prompt and the tool call that ends it, the end of a turn and the next
                           prompt; never blocks and never fails
  suwgate ship             needs a clean working tree and a branch that holds master of origin (it fetches it first, and only
                           says so when it cannot): runs every step of the gate except the e2e tests whose files did
                           not change on the branch (CI runs those); the new or changed ones run 10 times in a row without
                           retries, and one failure stops ship as flaky; then records the tree (the pre-push and guard-pr hooks let a
                           push of it through); the run records why this round runs (first, main, ship, review, proof, ci,
                           flaky or change) and the kind of the change with its lines of product code, both worked out from the
                           branch
  suwgate ship --plan      what shipping this branch takes, and runs nothing: its size (small: at most 50 lines of product code
                           and no spec changed), its kind, what its PR proof shows and which phases of /suwgate:ship run
  suwgate stats            what the gate caught: runs and red share per mode, quick gate times and budget overruns, the slowest
                           steps, the guards by findings and the guards with none, from suwgate-runs.jsonl in the git common
                           directory (every run of check, ship, step, the Stop and pre-commit hooks appends a line there)
                           --days <n> the period (30 by default), --json the same numbers as one JSON object
  suwgate doctor           is the wall up: reads the rules and the branch protection of the main branch through gh and fails
                           when it needs no pull request, requires no status check or not the gate's, allows force pushes or
                           deletion, or when core.hooksPath and the hooks are not wired here; exit 2 when gh cannot answer
                           (not installed, not logged in, no GitHub remote); read-only, needs the network, never part of the gate
  suwgate context          a short plain-text map for an agent (at most 1,800 characters): how work reaches a pull request here,
                           the version, profiles, unwired hooks and the last run on this branch, where to look; local data only, no
                           network, no gate run; empty output without a valid suwgate.yml; the plugin's SessionStart hook prints it
  suwgate dashboard        one self-contained, read-only HTML page with what needs the owner now (a wall check that does not
                           hold, an unwired hook, a live branch left red, flaky and machine-dependent tests, data not read), when a
                           cleaning pays off, then the eight questions: Speed (cost of a change, where the agent's time goes, why
                           ship runs again, what stops the agent for your yes) and Quality (structure of the code,
                           mistakes, exceptions to the rules), each number with its change since the last cleaning and its trend;
                           written to suwgate-dashboard.html in the git common directory (--out <path> elsewhere, --open opens it),
                           the path is printed; --days <n> the period (90 by default and at most); never runs the gate; exit 2 on a
                           bad suwgate.yml; asks GitHub (gh) for the merged pull requests, their review findings and the
                           gate-history artifacts newer than the last one it read; --no-ci asks GitHub for nothing but the wall
  suwgate dashboard --json
                           the data of the page and more (worst files, flaky test names, other findings) as one JSON object on
                           stdout (schemaVersion 8, repository, days, generated, sources, now, later, garden, cost, work, rounds,
                           asked, structure, findings, exceptions, breakouts, flaky, machine, broken), no file
  suwgate dev <db|logs|smoke|server|tmux|sibling|api-types|slow-tests|checkout-env>
                           the local stack of the repository (the dev section of suwgate.yml), and the images of the
                           sibling repositories it runs, rebuilt from their checkouts when stale, the API contract and types regenerated
                           from the server, and a report of the slowest tests; suwgate dev --help
  suwgate agents-shared    writes AGENTS.shared.md, the rules every repository shares, as this suwgate ships it, into the
                           repository root (the agents-shared guard fails until the copy is current)
  suwgate reworded <criterion id>
                           confirms that only the wording of a criterion changed on the branch: writes the SHA-256 of its
                           current text into criteria-reworded.json, which the criterion-tests guard reads; commit that file
  suwgate verdict <tests|holdout|guards|tsconfig|eslint> ...
                           what the steps call after their tool: did tests run, did the .NET guards run (evidence),
                           are the strict compiler options and the eslint rules in effect, which holdout scenarios failed
Every step has a ceiling (SUWGATE_STEP_LIMIT seconds overrides them all). A step whose tool is missing is SKIP,
and a SKIP fails the gate when CI is set. Exit code: 0 green, 1 red, 2 a usage or suwgate.yml problem.
```

</details>

## The dashboard

`suwgate dashboard` writes one read-only page: what needs you now, then eight questions in two groups, Speed and Quality, each
number with its trend. A number that grows faster than its trend is marked ⚠, and its line opens a chart; every ⓘ opens its
explanation. The pictures are the dashboard of suwstocks, a repository that uses suwgate, on 2026-12-18.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/dashboard-speed-dark.png">
  <img alt="The suwgate dashboard, its first half. Now: flaky tests that failed together in one run, flaky tests that passed and failed on the same commit and machine, pull requests with no record of agent work, each with its fix. The index of Speed (1 to 5) and Quality (6 to 9). 1 Cost of a change by kind and size. 2 Where the agent's time goes. 3 Why ship runs again: one sparkline per reason; after a red ship is marked as growing faster than its trend, and its chart is open, rounds per pull request from 8 to 18 Dec with the suwgate releases marked, jumping from 0 to 1 on 17 Dec. 4 Waiting for you. 5 Runs at once: the median e2e time and the work done at 1, 2, 3 and 4 or more runs at once." src="docs/visual/board/img/readme/dashboard-speed-light.png" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/dashboard-quality-dark.png">
  <img alt="The suwgate dashboard, its second half. 6 Structure of the code: reach of a change, largest tangle and hidden coupling for the web and the .NET part, each with its trend. 7 Mistakes: what the review caught by kind since the last garden, review noise, fixes of fresh code that got past the review. 8 Exceptions to the rules: workarounds in the code, guards switched off with their reasons and whether garden looked at them, numbers without a reason, promises without a guard. 9 What waits for garden: the sum toward the next garden, gate changes to check and files to untangle." src="docs/visual/board/img/readme/dashboard-quality-light.png" width="100%">
</picture>

## Claude Code plugin

The `suwgate` plugin teaches Claude Code the CLI and lets an agent read what the gate knows. It is installed from this repository's marketplace, not from npm. One hook at session start prints `suwgate context` (a short map of how work reaches a pull request here and where the gate stands; nothing when the repository has no suwgate), and others record in the background, through `suwgate hook timing`, what the dashboard's part Shipping time shows. The gate's own hooks are wired per repository in `.claude/settings.json` and `core.hooksPath`, and the `hooks` guard and `suwgate doctor` check them. Claude Code reads a repository's `.claude/settings.json` only when the session starts in it, so a session started above several checkouts (a thread of a claude.ai project in the cloud) would run none of them: the plugin runs `hook stop`, `hook guard-edit` and `hook guard-pr` too, each for the repository of the file or the folder the call works in (a leading `cd` or `git -C` of a command included; `hook stop` from a folder above the checkouts runs for each of them), and leaves a hook to the repository when the session runs in it and its settings wire that hook, so none runs twice. Every hook of the plugin goes through `context/hook.ts`, which finds the repository and its own suwgate, and does nothing where there is none.

The suwgate plugin works with the suwagent plugin ([Manomenu/suwalski-agent-plugin](https://github.com/Manomenu/suwalski-agent-plugin)): the spec pages with acceptance criteria, the review of the diff and the PR proof that `/suwgate:ship` asks for come from it. Install both, suwagent first, each with auto-update on. suwagent never depends on suwgate.

Follow these steps in order; each has the form a person types in a session and the form an agent runs in a shell.

1. **Add the marketplaces and install the plugins**, suwagent first.
    - A person, in a Claude Code session: `/plugin marketplace add Manomenu/suwalski-agent-plugin`, `/plugin install suwagent@suwalski-agent-plugin`, then `/plugin marketplace add Manomenu/suwgate` and `/plugin install suwgate@suwgate`, choosing a scope each time.
    - An agent, in a shell: `claude plugin marketplace add Manomenu/suwalski-agent-plugin`, `claude plugin install suwagent@suwalski-agent-plugin`, `claude plugin marketplace add Manomenu/suwgate`, then `claude plugin install suwgate@suwgate` (user scope; `--scope project` or `--scope local` to change it).
2. **Turn on auto-update of both marketplaces.** It is off by default for a marketplace that is not Anthropic's.
    - A person: `/plugin` > **Marketplaces** > each of `suwalski-agent-plugin` and `suwgate` > turn on auto-update.
    - An agent: the documented non-interactive way is the key `autoUpdate` on the marketplace's entry in `extraKnownMarketplaces`, in a settings file. Step 1 already wrote both entries to `~/.claude/settings.json`; merge `"autoUpdate": true` into each and change nothing else in the file:
        ```json
        {
            "extraKnownMarketplaces": {
                "suwalski-agent-plugin": {
                    "source": { "source": "github", "repo": "Manomenu/suwalski-agent-plugin" },
                    "autoUpdate": true
                },
                "suwgate": {
                    "source": { "source": "github", "repo": "Manomenu/suwgate" },
                    "autoUpdate": true
                }
            }
        }
        ```
        Claude Code docs, "Plugin loading reference", "When auto-update runs": whether a marketplace auto-updates follows `autoUpdate` on its `extraKnownMarketplaces` entry in a settings file, then the toggle under `/plugin` **Marketplaces**, then the default. Do not edit `~/.claude/plugins/known_marketplaces.json`: it is Claude Code's own record. If an entry is missing or the file is not plain JSON, ask the user to do the `/plugin` step instead.
3. **Verify.** `claude plugin list` shows `suwagent@suwalski-agent-plugin` and `suwgate@suwgate`, each with `Status: enabled`. Then run `/reload-plugins` in the session (or start a new one) to load the skills.
4. **Update by hand** with `/suwgate:update` (and `/suwagent:update` for suwagent), or `claude plugin update suwgate@suwgate`.

| Skill                     | Started by             | What it does                                                               |
| :------------------------ | :--------------------- | :------------------------------------------------------------------------- |
| `suwgate`                 | the agent              | every command of the CLI, the rules an agent keeps, how to read the output |
| `insights`                | the agent              | answers questions about the gate's state from `suwgate dashboard --json`   |
| `/suwgate:dashboard`      | you                    | writes the dashboard page and gives its path                               |
| `/suwgate:dashboard-open` | you                    | the same, and opens it in your browser                                     |
| `/suwgate:doctor`         | you                    | runs `suwgate doctor` and reports each finding with its fix                |
| `/suwgate:ship`           | you, or a refused push | takes a finished change to a pull request (agent `shipper`)                |
| `/suwgate:garden`         | you or the context     | the cleaning when it pays off: documentation drift, the gate's own numbers |
| `/suwgate:update`         | you                    | updates the plugin and checks it against the repository's suwgate          |

The plugin has one agent, the shipper, with its own clean context. `/suwgate:ship` decides by the size of the change whether the shipper simplifies it and the review runs; the sizes are what `suwgate ship --plan` says. The review and the PR proof are the suwagent skills `/suwagent:agent-review` and `/suwagent:pr-proof`; `/suwgate:ship` stops before pushing, with one message, when they are needed and suwagent is not installed.

| Agent             | Tools                          | What it does                                                                                           |
| :---------------- | :----------------------------- | :----------------------------------------------------------------------------------------------------- |
| `suwgate:shipper` | shell, files, `Agent`, `Skill` | takes the change to a pull request: `suwgate ship`, push, CI, simplify, and starts the suwagent skills |

The plugin describes the suwgate version named at the top of its `suwgate` skill; a repository on an older package lacks `stats`, `doctor` and `dashboard`, or answers other questions on the dashboard, and the skills say so instead of working around it.

## Configuration

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/visual/board/img/readme/settings-dark.png">
  <img alt="What suwgate.yml configures. profiles: what the repository is, the steps and guards follow (web, library, dotnet, database). directories: where each profile's project lives (web: Myapp.Web). steps.add, skip, configure: more steps; one left out with a reason; a step's ceiling, after, env, settings. quick.limitSeconds: the budget of the quick gate (20). exceptions: guard, target, reason; optional message and once; a stale one fails. guards.skip: a whole guard off, with a reason. settings.guard: a guard's own knobs, validated by its schema (docs-paths: ignore). env and unset: variables of every step; unset: [Models__*]. dev: name, portOffset, ports, compose, database, siblings (name: myapp). schema: checked as you type in VS Code, exit 2 when invalid, always on. Tool presets your configs extend: ESLint app() and strict(); Prettier, the shared options; knip(); Vitest unitTests() and storyTests(); Playwright e2eTests() and visualTests(); tsconfig strict, browser, node." src="docs/visual/board/img/readme/settings-light.png" width="100%">
</picture>

```yaml
profiles: [web, dotnet, database]
directories:
    web: Myapp.Web
steps:
    skip:
        - step: knip
          reason: the generated API client exports more than the app uses, and knip cannot tell
exceptions:
    - guard: architecture/interfaces-have-two-implementations
      target: Myapp.Server.Payments.IPaymentGateway
      reason: the payment SDK takes an implementation of this interface; the second one is the SDK's test double
```

| Key                      | What it does                                                                                       |
| :----------------------- | :------------------------------------------------------------------------------------------------- |
| `profiles`               | `web`, `library`, `dotnet`, `database`: the steps and guards the repository gets                   |
| `directories`            | where a profile's project lives when it is not the root                                            |
| `steps.add`              | more steps: `name`, `run`, optionally `title`, `quick`, `after`, `limitSeconds`                    |
| `steps.skip`             | a step of the profiles left out, with its `reason`                                                 |
| `steps.configure.<step>` | a profile's step: `limitSeconds`, more `after`, `env`, `unset`, `settings` (below)                 |
| `env`, `unset`           | variables set for every step, and variables no step sees (`*` and `?` match)                       |
| `quick.limitSeconds`     | the budget of `suwgate check --quick` (default 20; `SUWGATE_QUICK_LIMIT` on a machine)             |
| `exceptions`             | `guard`, `target`, `reason`, optionally `message` and `once: true`; one that matches nothing fails |
| `guards.skip`            | a whole guard off, repository or .NET, with its `reason`                                           |
| `settings.<guard>`       | a guard's own settings, checked by its schema                                                      |
| `dev`                    | the local stack of `suwgate dev` ([docs/dev.md](docs/dev.md))                                      |

The schema ships in the package (`schema/suwgate.schema.json`); VS Code checks the file as you type with `yaml.schemas` in
`.vscode/settings.json`. The tool presets (`@maniumek/suwgate/eslint`, `/prettier`, `/knip`, `/vitest`, `/playwright`,
`/tsconfig/strict`, `/tsconfig/browser`, `/tsconfig/node`): [docs/usage.md](docs/usage.md#the-tool-presets).

<details>
<summary>The settings of the steps</summary>

| Step           | Setting                               | What it does                                                                                                                                                                                           |
| :------------- | :------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `e2e`          | `before: [<command>, …]`              | commands run in the repository root, in order, after the database is fresh and before Playwright (clear a folder the server keeps, build what the `webServer` runs with `--no-build`)                  |
| `dotnet-test`  | `excludeTraits: [live=true]`          | tests with one of these traits are outside the gate (they call a real model or service): `--filter-not-trait`, and `criteria-ran` names a criterion only they name, with the fix                       |
| `criteria-ran` | `boundaryOnly: true`                  | opt-in: a criterion id may be named only by a test at the public boundary; a unit test (`web test (vitest)`, `unit test (vitest)`, or a `criteria.json` kind with `"unit": true`) that names one fails |
| `api-contract` | `contract: Myapp.Server/openapi.json` | where the contract is, relative to the dotnet directory (default `contract/openapi.json`); `api-version` compares the same file and reads its version from the `package.json` beside it                |
| `api-version`  | `breaking: never`                     | every breaking change fails; the default, `major`, lets one through with a new major version                                                                                                           |

</details>

## Documentation

- [docs/usage.md](docs/usage.md): the gate, `suwgate.yml`, the steps and guards, the hooks, the shared rules, the presets, the .NET guards
- [docs/dev.md](docs/dev.md): `suwgate dev` and the `dev` section
- [docs/ci.md](docs/ci.md): the reusable workflows, the tree stamp, releases and Renovate
- [CHANGELOG.md](CHANGELOG.md): what each version changed, and what a repository must change with it

## Work on suwgate

[AGENTS.md](AGENTS.md) holds the rules, [docs/development.md](docs/development.md) the setup, [docs/architecture.md](docs/architecture.md)
the contract of a guard and a step, and [docs/inventory.md](docs/inventory.md) what is still to be moved here from the template and
the kits. The pictures of this README are panels of `docs/visual/board/readme.html`: edit the board, then redraw them with
`vdoc.py render docs/visual/board/readme.html` of the suwagent plugin.

## License

MIT, see [LICENSE](LICENSE).
