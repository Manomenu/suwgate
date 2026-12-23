# Using suwgate

The reference for a repository that installs `@maniumek/suwgate`: the gate and its configuration, the hooks, the shared rules
for agents, the tool presets and the .NET guards. The local stack (`suwgate dev`, with `api-types` and `slow-tests`) is in [dev.md](dev.md), the CI workflows and
Renovate in [ci.md](ci.md).

## Run the gate

```sh
pnpm exec suwgate check            # every step of the profiles and the repository guards, the same CI runs
pnpm exec suwgate check --quick    # the guards, and the quick steps for what changed since master
pnpm exec suwgate step             # the steps of this repository, with their titles
pnpm exec suwgate step e2e -- --headed -g notes   # one step and the steps it needs; after --, arguments for its tool
```

- `suwgate check` runs the guards step first, then the steps of each profile (in the order `web`, `library`, `dotnet`,
  `database`, then those every repository gets), then the steps `steps.add` adds. Every step whose `after` steps are done
  starts at once, so independent steps run in parallel.
- `--quick` runs the guards (all but the slow ones) and only the steps with a quick form, which look at the files changed since
  the branch left `master` (committed or not, plus untracked files). It warns above its budget, 20 seconds by default
  (`quick.limitSeconds`; a machine that is slow across the board sets `SUWGATE_QUICK_LIMIT=<seconds>`), because the Stop hook
  runs it after an agent's turn that left uncommitted changes, and a gate that takes minutes gets switched off. The warning
  does not turn the gate red: a slow but correct change is still a correct change, and `suwgate stats` and the dashboard count the overruns.
- Every step has a ceiling (300 seconds unless the step says otherwise; `SUWGATE_STEP_LIMIT` overrides them all). A step whose
  tool is missing is SKIP and the report ends with `NOT VERIFIED: <steps>`; when `CI` is set a SKIP fails the gate.
- A green gate prints one line; a red one the last lines of each failed step and one line per failed or skipped step.
  `--verbose` lists every step with its time and shows the whole output of each failed step; `suwgate step <id> --verbose` also
  shows the output of the passed step (`suwgate step criteria --verbose` shows the table of the criteria). `check --verbose`
  leaves passed output out, so a CI log stays readable.
- Exit code: 0 green, 1 red, 2 a usage problem or an invalid `suwgate.yml` (every problem as `suwgate.yml:<line>:<column>`).

### One step

`suwgate step <id>` runs one step with the steps it needs (its `after`, transitively, so `pnpm-install` and the build come
with it) and prints the report `suwgate check` prints, with the same exit code. `--only` runs that step alone.

- After `--`, arguments go to the step's tool: `suwgate step e2e -- --headed -g notes` (Playwright),
  `suwgate step unit-tests -- -t "saves a note"` (Vitest), `suwgate step dotnet-test -- --filter-class "*Notes*"` (xUnit v3 on
  Microsoft.Testing.Platform: `--filter-class`, `--filter-method`, `--filter-namespace`, `--filter-trait name=value` and their
  `--filter-not-*`). The steps that take them: `unit-tests`, `stories`, `e2e`, `visual`, `consumer-app`, `dotnet-test`; any
  other step refuses `--` and names these.
- A step named on the command line runs even when `steps.skip` leaves it out of the gate; the steps it needs keep their skips.
- A step waits for some steps only for the order of the full gate (`e2e` for `dotnet-test` and `api-contract`, which rebuild the
  server): `suwgate step e2e` does not run them.
- It is not a gate pass: the Stop hook does not count it.
- A test step that ran 0 tests still fails (a filter that matches nothing is a mistake). With arguments, `dotnet-test` counts the
  tests of the whole run, not of each test project, and does not ask for the .NET guards' evidence, since a filtered run leaves
  guards out on purpose. `criteria-ran` reads the reports of the same run, so `suwgate step criteria-ran` runs every test step
  first, and with `--only` it has no reports and fails.

A recipe for people: `e2e *args:` then `@suwgate step e2e -- {{ args }}`.

## suwgate.yml

```yaml
profiles: [web, dotnet, database]
directories:
    web: Myapp.Web
steps:
    add:
        - name: api-diff
          run: scripts/.internal/api-diff.sh
          after: [dotnet-build]
    skip:
        - step: knip
          reason: the generated API client exports more than the app uses, and knip cannot tell
exceptions:
    - guard: architecture/interfaces-have-two-implementations
      target: Myapp.Server.Payments.IPaymentGateway
      reason: the payment SDK takes an implementation of this interface; the second one is the SDK's test double
```

- `profiles` (`web`, `library`, `dotnet`, `database`) bring their default steps and guards. A web-only repository runs nothing of
  .NET; the database guards run only with `database`. `directories` says where a profile's project lives.
- `steps.add` runs more (`name`, `run`, optionally `title`, `quick`, `after`, `limitSeconds`); `steps.skip` leaves a step out,
  always with a `reason`; `steps.configure` sets the knobs of a profile's step (below).
- `env` sets variables for every step and `unset` removes them (`*` and `?` match any characters, without regard to case, as .NET
  reads configuration): `unset: [Models__*, LLM_MODEL_*]` keeps every step away from a real model. A step's own `env` and `unset`
  in `steps.configure` come after them.
- `exceptions` let one target through one guard, always with a `reason`; `suwgate check` counts them in its report, and an
  exception that no longer matches anything fails the gate until it is deleted. Two optional fields, for the repository guards
  and the .NET guards alike:
    - `message` narrows it to the target's findings whose message contains that text, so a second finding in the same file still
      fails: `{ guard: no-raw-colors, target: Myapp.Web/src/mail.tsx, message: "#1e66f5", reason: … }`.
    - `once: true` makes it a one-time exception, for a finding that goes away once the change is on master, such as an
      owner-approved edit of an applied migration (`migrations-unchanged`). It holds only while master's `suwgate.yml` does not
      have it, that is on the branch that adds it. After the merge it excepts nothing and is never stale, so the first run on
      master stays green; the report asks to delete it with the next change.
- A reason shared by many exceptions can be a YAML anchor (`reason: &sdk the SDK implements it`, then `reason: *sdk`), up to
  10 000 aliases.
- `guardSets` names the sets of guards the repository takes (below). Absent, it takes every set; `[]` takes the mechanism only.
- `holdout` adds the step `holdout`, run in CI only: end-to-end scenarios kept outside the repository ([Holdout scenarios](#holdout-scenarios)).
- `guards.skip` turns one whole guard off, always with a `reason`: a repository guard, or a .NET guard (`architecture/*`,
  `database/*`), which `SuwgateGuards.VerifyAll` then does not run and the `dotnet-test` step does not ask evidence for:
  `guards: { skip: [{ guard: architecture/endpoints, reason: a library has no server }] }`.
- `settings` configure a guard by its id, for example `dependency-direction: { applications: [Myapp.*] }`,
  `agents-file: { acronyms: [NUGET] }` or `docs-paths: { ignore: [Myapp.Web/node_modules/], skip: [docs/notes/**] }`; the schema of
  each guard's settings is in its source, and `suwgate check` validates them.
- `dev` configures `suwgate dev` ([dev.md](dev.md)).
- The schema ships in the package, `schema/suwgate.schema.json`. VS Code checks the file as you type with
  `"yaml.schemas": { "./node_modules/@maniumek/suwgate/schema/suwgate.schema.json": "suwgate.yml" }` in `.vscode/settings.json`.

### Configure a step of the profiles

```yaml
steps:
    configure:
        e2e:
            limitSeconds: 900
            after: [grammar]
            env: { E2E_MODEL: stand-in }
            unset: [Models__*]
            settings:
                before: ["rm -rf .artifacts/e2e/versions"]
```

`limitSeconds` replaces the step's ceiling, `after` adds steps it waits for, `env` and `unset` change its environment after the
top-level ones, and `settings` go to the step, checked by the step's own schema (the table in the README). A step that
`steps.skip` names cannot be configured. There is no `run`: replacing a step's command is `steps.skip` with the reason plus
`steps.add`, so the report shows that the profile's step did not run.

## The steps of the profiles

Each step looks where its profile lives (`directories`) and passes with nothing to check when the repository has nothing for it.

| Profile          | Steps                                                                                                                                                                                                                                                                                                                                           |
| :--------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web`, `library` | `pnpm-install` (only without `node_modules`), `typecheck` (every `tsconfig*.json` but `tsconfig.build.json`), `lint`, `unit-tests` (the Vitest project `unit` when the config names one), `format`, `knip`                                                                                                                                      |
| `web`            | `e2e`: Playwright with `e2e/playwright.config.ts`; with a `dev` section, first the checkout's variables (`suwgate dev checkout-env`) and a fresh, empty `E2E_DATABASE`, then `settings.before`; Playwright's `webServer` starts and stops the server and the web app                                                                            |
| `library`        | `stories` (with `.storybook/`), `publint`, `attw`, `consumer-app` (packs the library into a copy of `gate/consumer/app`, builds it, runs `gate/consumer/playwright.config.ts`), `visual` (`visual/playwright.config.ts` in the Playwright image of the installed `@playwright/test`), `changeset`                                               |
| `dotnet`         | `dotnet-build`, `dotnet-format` (CSharpier), `dotnet-test` (fails on 0 tests and unless every .NET guard of the profiles ran; with a `dev` section, under the checkout's variables; `--quick`: only the test projects that use `Suwgate.Architecture` or `Suwgate.Database`); no idle MSBuild worker or build server is left behind             |
| `dotnet`, `web`  | with `contract/openapi.json` (or `settings.contract`): `api-contract` (the contract and the web app's `src/api/openapi.d.ts` regenerated from the server), `api-version` (oasdiff against master; a break needs a new major version in the `package.json` beside the contract), `contract-pins` (every test tagged `contract <name>@<version>`) |
| `database`       | `database-up`: `docker compose --profile db up -d --wait db`, or `dev.database.up`; not in CI, where the workflow starts it                                                                                                                                                                                                                     |
| every repository | `guards`, `compose` (with a compose file), `criteria`, `criteria-ran`, `shellcheck`, `gitleaks`                                                                                                                                                                                                                                                 |

## Acceptance criteria as guardrails

`criteria` runs `vdoc.py criteria` of the suwagent plugin, pinned by commit and SHA-256: every acceptance criterion of the specs in
`docs/visual/spec/` is named by a guardrail. The kinds of guardrail come with the profiles; `criteria.json` in the repository root
adds the repository's own (`{ "kinds": [{ "kind", "paths", "how" }] }`, optionally `specs` and `prose`), and the guard
`criteria-kinds` asks for a row of each in a table of `README.md` or `docs/development.md`. The default kinds:

| Kind                            | Profile          | Where (in the profile's directory)  | How the id is written                      |
| :------------------------------ | :--------------- | :---------------------------------- | :----------------------------------------- |
| `test (xunit)`                  | `dotnet`         | every project that references xunit | `[Trait("criterion", "<id>")]` on the test |
| `lint (.NET analyzer)`          | `dotnet`         | `.editorconfig`                     | `# <id>` on its own line above the rule    |
| `banned API`                    | `dotnet`         | `BannedSymbols.txt`                 | in the message: `P:…;<id> use …`           |
| `build rule`                    | `dotnet`         | `Directory.Build.props`             | `<!-- <id> -->` above the property         |
| `e2e test (playwright)`         | `web`            | `src/**/*.e2e.ts`                   | in the title: `test("<id>: …")`            |
| `web test (vitest)`             | `web`            | `src/**/*.test.ts(x)`               | in the title: `it("<id>: …")` (unit)       |
| `unit test (vitest)`            | `library`        | `src/**/*.test.ts(x)`               | in the title: `it("<id>: …")` (unit)       |
| `story test (vitest, Chromium)` | `library`        | `src/**/*.stories.tsx`              | in the story's name: `name: "<id>: …"`     |
| `visual test (playwright)`      | `library`        | `visual/*.visual.ts`                | in the title: `test("<id>: …")`            |
| `consumer test (playwright)`    | `library`        | `gate/consumer/*.spec.ts`           | in the title: `test("<id>: …")`            |
| `lint (eslint)`                 | `web`, `library` | `eslint.config.js`                  | `// <id>` on the line above the rule       |
| `type check (tsc)`              | `web`, `library` | `tsconfig*.json`                    | `// <id>` on the line above the option     |

`criteria-ran`, after the test steps: every criterion a test names must have a test naming it that ran and passed in this run, by
the reports of xUnit, Vitest and Playwright. A criterion named only by tests of a skipped step is not checked; one named only by
tests that `excludeTraits` of `dotnet-test` keeps out of the gate fails with the fix: a gate test with a stand-in.

`criterion-tests`, a guard of the quick gate and of ship: when the branch (against its merge base with the newer of `master` and `origin/master`) changes the text of a
criterion of a living spec and no test that names its id changed, it fails with the id, the old and the new text. Either the test checks
the new text, or `suwgate reworded <id>` confirms that only the wording changed: it writes the SHA-256 of the criterion's current text
into `criteria-reworded.json`, which the pull request shows, so a later change of that text needs a new confirmation. A test counts as
changed when a changed line lies between the paragraph that names the id and the next line that names a criterion.

`boundaryOnly` (opt-in, `steps.configure.criteria-ran.settings.boundaryOnly: true`, default `false`): an id may be named only by a
test at the public boundary, never by a unit test. The kinds marked unit are `web test (vitest)` and `unit test (vitest)`; a kind of
`criteria.json` joins them with `"unit": true`. `xunit` is not marked, since it cannot tell a unit test from a CLI, SDK or API test.
Every file of a unit kind that names an id then fails, with the fix: guard the criterion with an e2e, API, CLI or consumer test and
drop the id from the unit test, or move the promise out of the spec. Why: the boundary test is the one the PR proof records, so a
criterion guarded only below it has no proof a reviewer can see.

## What the gate caught: suwgate stats

Every run of `suwgate check`, `suwgate ship`, `suwgate step`, the Stop hook and the pre-commit hook appends one line of JSON to
`suwgate-runs.jsonl` in the git common directory (`git rev-parse --git-common-dir`), so every worktree of the repository shares
one history and nothing is committed. A run of `suwgate step` is recorded under its own mode `step`: it counts in what broke and where, not in the gate's red share. `suwgate ship` records two runs of the mode `ship`, the gate without the unchanged e2e tests and the e2e tests of the change, so red e2e tests are a red ship. A write error never changes a run's verdict. A file
above 5 MB loses its oldest half. `suwgate stats [--days <n>] [--json]` (30 days by default) reads it:

```text
The gate in the last 30 days: 41 runs

  quick    35 runs, 6 red (17%)
  full      4 runs, 1 red (25%)
  ship      2 runs, 0 red (0%)

Quick gate: median 5.1s, slowest 21.4s, 1 over budget

Slowest steps (median seconds):
    74.0s  e2e
    12.3s  unit-tests
     4.7s  lint

Guards by findings (failed, excepted):
      9     0  comments-hash
      2    14  docs-paths

Guards with no finding in 30 days:
  compose-ports
  image-pins
Candidates for review: a quiet guard may still be worth keeping when it guards something rare.
```

The quiet guards are those that ran in the period with no finding and no excepted finding; each line records the ids of the guards
that ran. `--json` prints the same numbers as one JSON object. With no history it says so and exits 0.

## What the timing hook records

The goal is to know which part of the way from a written change to a merged pull request to make faster. The suwgate plugin's hooks
run `suwgate hook timing` in the background, so they never slow a turn down, and append one line of JSON to `suwgate-timing.jsonl` in
the git common directory, with the branch the agent works on, for: a subagent's start and stop (the shipper, the reviewer), a Skill call that runs in the
conversation (the PR proof; a forked skill is its subagent), a Bash command that is a step of shipping (`suwgate ship` and `step`,
waiting for CI, opening and merging the pull request, making the recordings, `git commit` with its pre-commit gate,
`git push`), a permission prompt and the tool call that ends it, the end of a turn and the next prompt. A permission prompt keeps the
tool and, for a shell command, the first three plain words of each of its parts (`cd + gh pr merge`) and nothing more of it, so no
path, message or secret lands in the file. A prompt recorded before that, with two words or none, stays out of the list of what was
asked, because it would name the wrong part; its wait still counts in the total.

The branch of a tool call is the branch of the checkout the call works in, found as the gate's hooks find their repository: the
file it changes, the last `cd` or `git -C` of its command, else its folder. An event with no file and no command (a skill call, a subagent's start or stop,
a prompt, the end of a turn) takes the branch of the same agent's last event in the session, else the branch of the session's
folder. So a session started in the main checkout whose agent works in a git worktree records its work under the worktree's
branch, and the dashboard can join it to the pull request; records written before suwgate did this stay under the branch they name.

The dashboard's answer Where the time goes groups the steps into kinds: the gate, CI running, the review, the pull request and its
proof, commit and push, and the agent's own work for the rest; the gate and CI running come from the run records of the pull
request's branch and from the runs of its workflows on GitHub (the time its jobs ran on a machine, without the queue for one, jobs at
the same time counted once), so they are there also when the timing hook missed the branch. In a cloud session the end of a turn is often not
recorded: the next prompt then records when the agent last wrote (`quietSince`, read from the transcript), and the turn ends there; without
it, at the agent's last event, so the person's break is never counted as work. A permission prompt waits from the prompt until the tool it asked for
starts (the hook's `duration_ms` counts the tool alone), or, when it was refused, until the next thing that agent did. A command
started in the background returns at once, so its time is unknown and it is left out.

## Is the wall up: suwgate doctor

The local hooks are speed bumps: an agent with a shell can get around them. The wall is on GitHub: the main branch takes only a
pull request whose gate was green. `suwgate doctor` reads the active rules and the branch protection of the default branch with
`gh` (`GET /repos/{owner}/{repo}/rules/branches/{branch}`, which needs read access to metadata, and
`GET /repos/{owner}/{repo}/branches/{branch}/protection`, which needs read access to administration) and reports, as `target: message
with the fix`, what is missing: a pull request required before merging (or direct pushes blocked), status checks required and the
gate's check among them (the caller's job name and the `gate` job of `gate.yml`, read from `.github/workflows/`), force pushes and
deletion blocked, and `core.hooksPath` set to `.githooks` with the hooks of the `hooks` guard wired. It never changes a setting.

Exit 0: the wall is up. 1: findings. 2: it cannot check (no `gh`, not logged in, no GitHub remote, a login that cannot read the
protection), with what to do. It needs the network and the owner's login, so it is not a step of the gate and never runs in it.

## Where shipping loses time: suwgate dashboard

`suwgate dashboard [--days <n>] [--out <path>]` writes one self-contained HTML file and prints its absolute path. The spec is
`docs/visual/spec/2026-12-02-dashboard.html`. The page tells the owner what needs him now, when a cleaning pays off and which part of
shipping or of the code to look at, and only that: a question without solid data says "No data", and its ⓘ says what records it. A
number from fewer than 5 samples is not shown.

The header is the repository's name; its ⓘ gives the period, when the page was made and the sources. Then the panel:

- **Now**: what blocks or misleads every run until fixed: a check of the wall (`suwgate doctor`) that does not hold, or once that the
  wall was not checked; a hook of suwgate that is not wired; a live branch whose newest run is red and on which no agent worked since;
  the flaky tests, which both passed and failed on the same commit and the same machine (a test CI reran and that passed on the
  second try counts; two or more that failed in the same runs are one item, a shared cause to find), and the machine-dependent tests,
  which failed twice or more on one machine and passed twice or more on another on the same commit and are flaky nowhere; each item
  lists its tests with the day each last failed and the first line of their latest error behind ▸. A flaky test leaves Now once it
  passed so many runs in a row since its last failure that, at its failure rate from its first to its last failure, such a streak
  has less than 1 chance in 100 to be luck (a test that failed once leaves after one pass), or once a merged bug fix changed its file and
  every failure after that merge ran code without the fix; the `--json` output keeps it. A step of one run where 5 or more tests failed is one broken run
  (a crashed database, a stack that did not start): its tests count neither way, because independent flaky tests rarely fail together,
  so many at once is one shared cause, not many flaky tests, and the broken runs since the last cleaning are one item of their own;
  a red CI run with no test named whose commit went green on a later CI run (a flaky step), with the CI minutes it cost;
  every open pull request with a PR proof in its description and green CI, with how long it has waited for the owner's yes;
  data that could not be read (CI, pull requests, review findings), with why and how far the data reaches; the pull requests merged
  since the last cleaning with no record of agent work (unseen), which the garden sum cannot count, with its cause: the
  agent work of that time was recorded under master instead, or none was recorded at all; the pull requests with agent work but no
  recorded ship (uncounted), whose kind is unknown, so the garden sum leaves them out; the pull requests whose description neither lists
  what the review found nor says that no review ran (silent), whose mistakes question 6 misses; and, when master uses a newer suwgate than the one
  that counted the page (outdated), both versions.
- **Keep in mind**: "time for garden", when the extra cost of the pull requests merged since the last cleaning reaches what that
  cleaning cost, both in pull requests (each pull request adds its agent work divided by the usual work of its kind and size, minus 1);
  the branches (local or on `origin`) and worktrees of merged pull requests that still exist, and the local branches with commits not
  on `master` and no pull request, each with its age and no threshold.

Then a list of the two parts (at the left on a wide screen, under the panel otherwise) and eight questions, one column, nothing collapsed:

- Speed: 1 the cost of a change (median agent work and rounds of ship per kind and size of change), 2 where the agent's time goes,
  3 why ship runs again (rounds per pull request of each reason), 4 what stops the agent for your yes (stops per pull request, with a
  fix: your yes, an allow rule or a split command).
- Quality: 5 the structure of the code per part (the reach of a change, the largest tangle and the hidden coupling: files changed
  together in all of master's history with no dependency between them, the commit that creates a file not counted as its change,
  never restarted by a cleaning), 6 mistakes (review findings the pull request fixed, per kind since the last cleaning and only from the
  first pull request recorded with kinds; the findings it left without a change, with their reason, as review noise; and the fixes of
  code written since then, each line followed by its content), 7 exceptions to the rules (workarounds, guards switched off, numbers without a reason, promises without a
  guard), 8 what waits for garden and how near its threshold is.

Every number with a history has its change since the last cleaning and a small line; a click opens its big chart, with one dashed line per day
of cleanings and new versions of suwgate, whose text (e.g. "17 Dec: suwgate 0.36.0–0.40.6 · garden") shows on hover, tap or focus. The trend is a channel fitted before the last cleaning (the median slope of every pair
of points, holding 8 of 10 of them); a number that leaves it upward gets a red dot and a ⚠ line under its question. Each section has
one ⓘ with what it answers, how it counts and what to do when it grows.

- The file is `suwgate-dashboard.html` in the git common directory, next to `suwgate-runs.jsonl`, so the working tree stays clean;
  `--out <path>` writes it elsewhere. `--days` (90 by default and at most) sets the period of every number. There is no live mode:
  `--serve` and `--port` exit 2; `--open` writes the page and opens it.
- It is read-only: the page has no script, no form and no button (its only inputs choose which chart is open), asks for nothing
  outside itself and opens without a server or a network. Generating it is not a gate run. Only `gh` and `git` are called: for the
  wall, the merged pull requests with their review findings and the runs of CI; `git` for the newest master, fetched into a ref of
  suwgate's own (`refs/suwgate/master`): the structure, the hidden coupling and the exceptions describe that code, never the files or the
  branch of the checkout the command runs in.
- The numbers come from two histories joined into one: the runs of this machine and the runs of CI. `gate.yml` leaves the record of
  every run, green or red, as the artifact `gate-history-<attempt>` (kept 90 days). Each call asks GitHub only for the artifacts newer
  than the last one it read and keeps them in `suwgate-ci-runs.jsonl` in the git common directory, also for 90 days. `--no-ci` asks
  GitHub for nothing but the wall, which the header's ⓘ says. The page holds branch names and the repository's name, so think before
  publishing it on an open host.
- Work done in a Claude Code cloud session counts too: there every run and timing event also goes to the branch `suwgate-history` of
  origin (one file and one commit per record, sent in the background, never from a laptop), and the dashboard fetches that branch (for at most 15 seconds; with no
  network it uses the copy it fetched last) and counts its records with this machine's, each once. A pull request merged since the last
  cleaning with no record of agent work anywhere is one item of **Now** with the count and the numbers. The spec is
  `docs/visual/spec/2026-12-17-history-branch.html`.
- Exit 0, or 2 for a usage problem or an invalid `suwgate.yml` (the problems are listed as the gate lists them and no file is written).

### What an agent is told at session start: suwgate context

`suwgate context` prints at most 1,800 characters of plain text for an agent: how work reaches a pull request here (the quick gate after a turn with uncommitted changes
and before a commit, never the full gate, never `--no-verify`, `/suwgate:ship`), this repository now (version, profiles, guard
sets, hooks not wired, the last run on the current branch and how many of the last runs there were red, the flaky tests the agent fixes itself, and how many things the runs and the hooks raise)
and where to look. It asks GitHub only for the merged and the open pull requests, runs no gate, and prints nothing without a valid `suwgate.yml`; the exit code is 0.
The `suwgate` plugin's SessionStart hook runs it with the repository's own binary and prints the result as context; the wall is left to `/suwgate:doctor`.

### The data for a program: --json

`suwgate dashboard --json [--days <n>]` prints one JSON object on stdout and writes no file (exit codes as the page; `--json` with
`--out` exits 2). It never has less than the page, and it has what the page leaves out on purpose: the worst files of each part with
their changes, reach, tangle and hidden coupling, the steps that made ship red with their fix, the names of flaky and machine-dependent
tests with the first line of their latest error, the broken runs, the findings of the kind "other", and the place of every exception. `/suwgate:garden` and the `insights` skill read it.

| Field                                        | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`                              | `8`; it changes when a field is renamed, removed or changes its shape                                                                                                                                                                                                                                                                                                                                                                          |
| `repository`, `days`, `generated`, `sources` | the repository's name, the period, when the data was read, what was read from GitHub or why not                                                                                                                                                                                                                                                                                                                                                |
| `now`, `later`                               | the panel: `kind`, `text`, `fix` and, for an item with a list behind ▸, `list`                                                                                                                                                                                                                                                                                                                                                                 |
| `garden`                                     | question 8: the extra cost since the last cleaning and its cost, in pull requests, whether it is due, `calledByPulls` the extra cost that called the last cleaning, `countedPulls` each pull request of the sum (kind, size, work, usual work, what it adds) and `queue` every item waiting for garden                                                                                                                                         |
| `gardens`, `versions`                        | the cleanings (`from`, `at`, `pulls`) and the new versions of suwgate the charts mark                                                                                                                                                                                                                                                                                                                                                          |
| `flaky`, `machine`, `broken`                 | the tests of the Now items, with their step, the commits and `error`, the first line of the latest error (or `null`); a flaky test also with the `runs` it failed in, `lastFailed`, `passedSince` (passes in a row since), `passesNeeded` (to leave Now) and `fixedBy` (the merged bug fix that cleared it, or `null`); `broken` the runs where a step failed 5 or more tests, with when, the step, commit, environment, count and first error |
| `flakyRuns`, `waiting`, `leftovers`          | the red CI runs with no test named that went green on the same commit (`steps`, `commit`, `seconds`, `run`), the open pull requests waiting for a yes on their proof (`number`, `since`), and `leftovers.merged` and `leftovers.unopened` (`what`, `name`, `remote`, `pull`, `since`)                                                                                                                                                          |
| `cost`, `work`, `rounds`, `asked`            | questions 1 to 4; `cost.pulls` has every merged pull request the numbers come from                                                                                                                                                                                                                                                                                                                                                             |
| `structure`, `findings`, `exceptions`        | questions 5 to 7                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `breakouts`                                  | every number that grows faster than its trend: question, row, column and the number itself                                                                                                                                                                                                                                                                                                                                                     |

A number is `{unit, value, change, samples, trend}`, and `trend` has its daily `points`, the counts `before` and `after` the last
cleaning, the fitted `channel` (or `null` when too few) and `off` (`worse`, `better` or `null`).

What was not measured is `null`, never a default: `garden.costPulls` when a pull request of the last cleaning has no work record or
no usual work to compare with (and then `due` is false), `usualMs` and `adds` of a counted pull request with fewer than 5 to compare
with, and `count` of an exceptions group that only `suwgate-garden.yml` knows, in a repository without it.

A cleaning is the pull requests of `chore/garden-<date>` and `chore/garden-<date>-<n>` branches merged on GitHub, one cleaning per
`<date>`; the newest of them merged is the date of that cleaning. The dashboard and `suwgate context` read them from the same list of
merged pull requests, kept in `suwgate-merged-pulls.json` in the git common directory and read again only from the day of the newest
one, so every machine, the cloud and CI count from the same last cleaning. When it is time for garden, `suwgate context` tells the
agent at session start to run `/suwgate:garden` before other work, or names the open pull request of a cleaning under way.

## Holdout scenarios: tests the agent cannot see or edit

An agent writes the code and the tests that guard its criteria, so it can fit one to the other. A holdout scenario is an end-to-end
test kept in another repository, checked out only in CI, so the agent learns of it only that it failed. The key `holdout` of
`suwgate.yml` adds the step `holdout` to the full gate (never to `--quick` or `suwgate ship`):

```yaml
holdout:
    run: cd "$SUWGATE_HOLDOUT" && pnpm install --frozen-lockfile && APP_DIR="$SUWGATE_ROOT" PLAYWRIGHT_JUNIT_OUTPUT_FILE="$SUWGATE_HOLDOUT_REPORT" pnpm exec playwright test --reporter=junit
    after: [pnpm-install]
    limitSeconds: 900
```

- `run` (required) is a bash command, run in the repository root. It finds the scenarios in `$SUWGATE_HOLDOUT`, runs them and must
  write a JUnit XML report to `$SUWGATE_HOLDOUT_REPORT` (Playwright's `junit` reporter does, through
  `PLAYWRIGHT_JUNIT_OUTPUT_FILE`). In the example the holdout repository's `playwright.config.ts` starts the app from `APP_DIR` with
  its `webServer` and reaches it through `baseURL`. `after` and `limitSeconds` (600 by default) are those of any step.
- `SUWGATE_HOLDOUT` is the directory where the scenarios are checked out: `gate.yml` sets it from its `holdout-repository` input
  ([ci.md](ci.md#holdout-scenarios-tests-the-agent-cannot-see)). Without a directory the step is SKIP, with the reason that CI
  provides it: not verified on a laptop, a failure in CI, so a caller that sets `holdout` and forgets `holdout-repository` fails with
  the fix in the message. A person who has the scenarios runs them here by checking them out and setting `SUWGATE_HOLDOUT`.
- JUnit XML because `src/profiles/reports.ts` reads Vitest, Playwright and xUnit reports of those tools only, and nearly every
  other runner writes JUnit.

What the agent sees: the command's output is never shown, because it would leak the scenarios. A red step prints the count and the
names of the failed scenarios, and "fix the behaviour; the scenarios are not in this repository and are never changed to pass".
Zero scenarios run is a failure; so is a missing or unreadable report (the command must write `$SUWGATE_HOLDOUT_REPORT`), and so is
an exit status other than 0 with no failed scenario in the report.

The owner adds a scenario in the holdout repository, never here: a person writes it, or an agent in a separate session that has no
access to the product code's branch (it may read the spec, never the implementation). The scenarios name behaviour a user sees, in
the words of the spec, and an agent that develops the product never asks to see or change one.

## What the gate proves ran

A check counts only when the tool shows it ran, not because a file or a line of text is there:

- Zero tests fail: `unit-tests`, `stories`, `e2e` and `dotnet-test` fail when the tool ran no test, also when every test was
  skipped. A repository with truly no tests for a profile skips the step in `suwgate.yml` with a reason.
- The .NET guards: `dotnet-test` points `SUWGATE_EVIDENCE` at a fresh folder of the run, and every guard that runs writes its id
  and outcome there. The step fails unless every guard of the profiles that `guards.skip` does not name is in it, so a deleted
  guard test, a `[Fact(Skip = …)]` or a filtered-out one fails the gate.
- `typecheck` reads `tsc --showConfig` of every tsconfig it checks: the strict options of the preset must be in effect, so an
  override that turns one off fails, naming the option.
- `lint` reads `eslint --print-config` of a source file: `suwgate/no-comments`, `suwgate/no-effects` and `boundaries/dependencies` must be errors there,
  and in a `web` app that depends on `tailwindcss` also `better-tailwindcss/no-unknown-classes`.
- The kits are wired, not only installed: `suwbackkit-wiring` asks a web server that references `Suwbackkit.Server` to call
  `AddServerDefaults` and `MapServerDefaults`; `suwfrontkit-wiring` asks an app that depends on `@maniumek/suwfrontkit` to load
  its `theme.css` from the main module of its `index.html`, or from a stylesheet that module imports.
- `openapi-versions` keeps `Microsoft.Extensions.ApiDescription.Server`, which writes the OpenAPI contract at build, at the same
  version as `Microsoft.AspNetCore.OpenApi` in `Directory.Packages.props`: the tool loads the server's OpenAPI library and fails on
  a `Microsoft.OpenApi` mismatch. Pin the library beside the tool and reference it from the server's project, so an update moves both.
- The reports live in a temporary folder of the run (`SUWGATE_RUN`), deleted when `suwgate check` ends. Every .NET test project
  tests with xUnit v3, since `dotnet-test` reads xUnit's XML reports.

## The repository guards

`suwgate check` runs them in-process as its first step, `guards`, and `--quick` runs them too (all but `scripts-help`). Each
reports every finding with the fix in its message; `suwgate.yml` holds the exceptions. The guard's one-line description is in its
source. Every guard of this table is listed, with its set:

| Guard                                | Set   | Keeps true                                                                                                                                        |
| :----------------------------------- | :---- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| `agents-shared`                      | core  | `AGENTS.shared.md` is the copy this suwgate ships, and `AGENTS.md` tells every agent to read it first (below)                                     |
| `agents-file`                        | core  | `AGENTS.md` stays short, draws no directory tree and does not shout; `CLAUDE.md` only points to it                                                |
| `hooks`                              | core  | the Claude Code hooks and the git hook are wired (below)                                                                                          |
| `gate-changes`                       | core  | a branch that changes the gate changes no product code, so a gate change is a pull request of its own with its reason (below)                     |
| `required-files`                     | core  | the files each profile needs are there (below)                                                                                                    |
| `config-contents`                    | core  | the config files say what the gate relies on (below)                                                                                              |
| `docs-paths`                         | core  | every file and folder the Markdown docs name, in backticks or as a link, exists                                                                   |
| `criteria-kinds`                     | core  | a repository's own kinds of guardrail are explained                                                                                               |
| `criterion-tests`                    | core  | a criterion whose text changed on the branch has a changed test that names its id, or a confirmation of `suwgate reworded <id>`                   |
| `spec-authors`                       | core  | every fact of the "Cel i fakty" section of a spec changed on the branch names its author first; a built spec holds no agent's proposal            |
| `migrations-unchanged`               | core  | a migration on master is never changed                                                                                                            |
| `test-timing`                        | core  | no test measures, sleeps on, waits for or limits real time: tests drive a fake clock, so the quick gate keeps its budget                          |
| `garden-registry`                    | core  | `suwgate-garden.yml` follows its schema and every workaround it names is still in its file (below)                                                |
| `suwfrontkit-wiring`                 | stack | a web app that depends on suwfrontkit loads its theme                                                                                             |
| `suwbackkit-wiring`                  | stack | a server that depends on suwbackkit wires it                                                                                                      |
| `no-raw-colors`                      | stack | no raw colour in the web app's code: the tokens of the theme are used                                                                             |
| `one-clock`                          | stack | the app takes the time from one injected clock: no SQL `now()` in C# or in a new script, no `new Date()` or `Date.now()` in the web app's `src/`  |
| `banned-npm-packages`                | stack | no banned npm package                                                                                                                             |
| `banned-nuget-packages`              | stack | no banned NuGet package                                                                                                                           |
| `forbidden-names`                    | stack | no folder, project or file is named by a vague word (utils, helpers, common) or by the kind of thing it holds (services, components)              |
| `repository-layout`                  | stack | every top-level folder has a line in the map of `docs/architecture.md`, no two files differ only in letter case, every shell script is executable |
| `just-modules`                       | stack | the `justfile` is split into modules the way the stack does it                                                                                    |
| `vscode-settings`                    | stack | the VS Code settings hold glue and no style rules                                                                                                 |
| `scripts-called`                     | stack | every script is called by something                                                                                                               |
| `scripts-help`                       | stack | every script answers `--help` with a usage text                                                                                                   |
| `human-docs`                         | stack | the docs for people never tell a person to run a script meant for agents (`scripts/.internal/`); people run `just` recipes                        |
| `media-recipes`                      | stack | a web app has `just record` and `just screenshot`, its own tools built from blocks for the videos and pictures of a PR proof or a recap           |
| `image-pins`                         | stack | every container image is pinned to a version                                                                                                      |
| `compose-ports`                      | stack | compose publishes ports on the loopback only                                                                                                      |
| `compose-postgres`                   | stack | a compose PostgreSQL service bounds its healthcheck's `pg_isready` (`-t`) below the healthcheck's `timeout` and takes at least 400 connections    |
| `dependency-direction`               | stack | a library never depends on an application, and no repository depends on a package its settings forbid                                             |
| `connection-host`                    | stack | a connection string names the host by its address                                                                                                 |
| `appsettings-bound`                  | stack | every section of `appsettings*.json` is read by the code                                                                                          |
| `openapi-versions`                   | stack | the tool that writes the OpenAPI contract is pinned to the version of the library it loads                                                        |
| `unused-nuget-versions`              | stack | every package version of `Directory.Packages.props` is referenced by a project                                                                    |
| `comments-*`, `no-in-place-switches` | stack | no comment in code and config files but the ones a tool reads, and no in-place switch-off of a type checker, lint rule or analyzer                |

### Guard sets

A guard keeps the gate itself honest (the mechanism: it always runs, the `core` rows) or encodes the owner's taste and stack (an
opinion: it belongs to a set, the `stack` rows). `guardSets` in `suwgate.yml` lists the sets a repository takes: `guardSets: [stack]`
takes the owner's stack rules, `guardSets: []` only the mechanism, and a repository without the key takes every set, so an upgrade
changes nothing. An unknown set name is a problem (exit 2) that lists the known sets, and so is an `exceptions` or `guards.skip`
entry for a guard of a set the repository does not take: delete it, or take the set. The `comments-*` guards are `stack` as well, and the
.NET guards (`architecture/*`, `database/*`) are in no set.

### What the config files must say

`required-files` asks for the files; `config-contents` checks that they say what the gate relies on, each where its profile lives,
and only when the profile is on and the file is there:

| File                                                      | Profile          | Must contain                                                                                                                 |
| :-------------------------------------------------------- | :--------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| `global.json`                                             | `dotnet`         | an exact `sdk.version`, a `sdk.rollForward` other than `major` and `latestMajor`, `test.runner` `Microsoft.Testing.Platform` |
| `.editorconfig`                                           | `dotnet`         | `max_line_length = 140` for the files CSharpier formats; a `.csharpierrc*` must go, it would win over it                     |
| `Directory.Packages.props`                                | `dotnet`         | `<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>`                                                      |
| `tsconfig*.json` (not `tsconfig.build.json`)              | `web`, `library` | `extends` `@maniumek/suwgate/tsconfig/...`, directly or through another tsconfig of the repository                           |
| `eslint.config.js`, `knip.config.ts`, the Vitest config   | `web`, `library` | an import of `@maniumek/suwgate/eslint`, `/knip`, `/vitest`                                                                  |
| `.prettierrc.json` or `prettier.config.js`                | `web`, `library` | exactly `"@maniumek/suwgate/prettier"`, or an import of it                                                                   |
| `e2e/playwright.config.ts`, `visual/playwright.config.ts` | `web`, `library` | an import of `@maniumek/suwgate/playwright`                                                                                  |
| the `package.json` that installs suwgate                  | every            | `@maniumek/suwgate` at an exact version: no `^`, `~`, range or tag                                                           |
| `pnpm-workspace.yaml`                                     | every            | no `minimumReleaseAge` of 0; `minimumReleaseAgeExclude` is fine                                                              |
| `.vscode/settings.json`                                   | every            | `yaml.schemas` mapping the schema of the installed suwgate to `suwgate.yml`                                                  |
| `.github/workflows/*.yml`                                 | every            | a job with `uses: Manomenu/suwgate/.github/workflows/gate.yml@<full 40-character commit sha>`                                |

`required-files` also asks the `dotnet` profile for exactly one `*.slnx` in its directory, and for `Directory.Build.rsp`
(`-nodeReuse:false`, so no idle MSBuild worker stays behind).

### What garden writes down: suwgate-garden.yml

`suwgate-garden.yml` at the root is where `/suwgate:garden` writes the exceptions to the repository's rules that no scan can find, and
the dashboard's question 7 shows them with the ones it finds by scanning. Its schema is `schema/suwgate-garden.schema.json`; every
field is required:

- `workarounds`: code that goes around a rule, each `symbol` (the one function or class it lives in, so no comment is needed), `file`,
  `reason` in plain words, `since` and `checked` (garden's last look, days as YYYY-MM-DD). Its status is "yes, at garden" with that day
  until a commit after it touches the file, then "its code changed: garden checks". Without the file, question 7 says its three
  groups are "not checked yet". A switched-off guard that no commit touched since the last cleaning is "not changed since the garden",
  never "yes, at garden", since garden records no try for it.
- `numbers`: a number in the code that shapes what the product shows or does and has no reason written down: `number` as the code has
  it, `file`, `context` (what changes if it goes up or down), `since` and `proposal`, one of `ask`, `remove`, `back`.
- `promises`: a promise of a spec that nothing guards yet: `promise`, `file`, `context`, `since` and `waitsFor`, the guard it waits for.

The guard `garden-registry` fails on an entry that breaks the schema, with its line, and on a workaround whose symbol is no longer in
its file: remove the entry. The guards switched off are not written here: the exceptions and skips of `suwgate.yml`, a skipped test
(`it.skip`, `describe.skip`, `test.skip`, `test.fixme`, `skipIf`, xUnit's `Skip =`) and a linter directive (`SuppressMessage`,
`# shellcheck disable=`) are found by scanning, each with its place, the day its line was last written and whether its code changed
after the last cleaning.

## Hooks

`.claude/settings.json` wires the two Claude Code hooks:

```json
{
    "hooks": {
        "Stop": [
            { "hooks": [{ "type": "command", "command": "\"${CLAUDE_PROJECT_DIR}/node_modules/.bin/suwgate\" hook stop", "timeout": 600 }] }
        ],
        "PreToolUse": [
            {
                "matcher": "Edit|Write|MultiEdit|NotebookEdit",
                "hooks": [{ "type": "command", "command": "\"${CLAUDE_PROJECT_DIR}/node_modules/.bin/suwgate\" hook guard-edit" }]
            },
            {
                "matcher": "Bash",
                "hooks": [{ "type": "command", "command": "\"${CLAUDE_PROJECT_DIR}/node_modules/.bin/suwgate\" hook guard-pr" }]
            }
        ]
    }
}
```

and `.githooks/pre-commit` and `.githooks/pre-push` (`git config core.hooksPath .githooks` enables them) the git hooks:

```sh
#!/usr/bin/env bash
exec node_modules/.bin/suwgate hook pre-commit
```

```sh
#!/usr/bin/env bash
exec node_modules/.bin/suwgate hook pre-push
```

- `hook stop` runs the quick gate after an agent's turn that left uncommitted changes, unless they are the files it last passed on. Red, it hands the agent the
  end of the report, and the agent keeps working.
- `hook guard-edit` refuses an agent's edit of generated files (lockfiles, the API contract and types) with the command that
  regenerates them, of an existing migration script and of a recorded characterization test that git tracks. It lets the agent
  edit the gate, and tells it, without refusing the edit, when the edit puts the gate and product code on one branch: the files of
  the `gate-changes` guard below. It guards only
  files of its own project (`CLAUDE_PROJECT_DIR`, else the checkout it runs in), so a session never blocks another repository. The suwgate
  plugin runs `stop`, `guard-edit` and `guard-pr` as well, for the repository of the edited file or of the call's folder, where the session did not start in that repository.
  `settings.hooks` adds the repository's own: `generated` (`path` and `command`), `recordings`, `migrations`.
- `hook pre-commit` runs gitleaks on the staged changes, formats the fully staged files with Prettier (in the folder of the
  `format` step, when the repository has one) and stages the result, then runs the quick gate, and refuses the commit if gitleaks
  or the gate fails. A partly staged file is not formatted, so a commit never takes a change that was not staged; nobody formats by hand
  ([adr/0001-suwgate-hook-pre-commit.md](adr/0001-suwgate-hook-pre-commit.md)). The quick gate is skipped when the files are the
  ones it last passed on: the Stop hook and pre-commit share one mark of the working tree's content (tracked and untracked files,
  not the commit), so committing what a turn already checked costs nothing. gitleaks always runs.
- `suwgate ship --plan` runs nothing and says what shipping the branch takes: the size, the kind, what the PR proof shows and the
  phases of `/suwgate:ship`. Small is at most 50 lines of product code with no spec changed; 50 is a starting threshold, which the owner may change.
- `suwgate ship` (on a clean tree) first fetches `master` from `origin` and refuses a branch that does not hold it, because CI tests
  the pull request merged with that `master`: merge it into the branch (a plain merge, never a rebase) and ship again. When the
  fetch fails or the clone is shallow it goes on and says in one line that it did not check. Then it runs every step of the gate except the e2e tests whose files did not change on the branch (CI runs those, and the check that every criterion's test ran); a new or changed e2e test runs 10 times in a row without retries, and one failure stops
  ship as flaky before merge. Each of the 10 is a run of the e2e step of its own, so each gets a fresh database and server, as CI's one run does: a test that adds fixed data passes every run. Then it records the tree in the git directory. It is the only way to a push: `/suwgate:ship` runs it for an agent, a person runs it by hand.
- `hook pre-push` refuses a push of a branch whose tree has no ship record; tags and branch deletions pass.
- `hook guard-pr` refuses an agent's `gh pr create`, and the commands of `settings.hooks.prCommands`, while the tree of HEAD has no
  ship record, and always refuses `--no-verify` on `git push` or `git commit`. It judges the repository the command runs in, and
  leaves one without `suwgate.yml` alone, so a session started in one repository can still open a pull request in another.
- `hook guard-pr` and `hook guard-edit` judge one tool call each, so they run even where the repository's own suwgate is not
  installed yet (a new worktree), with the version on hand; otherwise `pnpm install` itself would be refused.
- The `hooks` guard checks that the lines it knows are there.

## Gate changes

The gate's files are `suwgate.yml`, `criteria.json`, `.claude/settings.json`, the CI workflows, `.githooks/`, every
`.editorconfig`, and the lint, type, test and build configs of the repository's profiles (`eslint.config.*`, `tsconfig*.json`,
`vitest.config.ts`, `playwright.config.ts`, knip and Prettier configs; `.changeset/config.json` and `.storybook/` for `library`;
`Directory.Build.props`, `Directory.Build.targets`, `BannedSymbols.txt` and `layers.json` for `dotnet`), plus the globs of
`settings.gate-changes.files`. An agent changes them like any file, but on a branch of its own: the `gate-changes` guard, in the
quick gate and in ship, refuses a branch whose diff against its merge base with `master` (committed or not, the newer of `master`
and `origin/master`) changes a gate file and product code (code of the profiles outside tests, as ship counts it), and its message
says to move the gate change into a pull request of its own. That pull request gives the reason of each change under
`## Gate changes` in its description, has no PR proof and merges on a green CI; garden reviews every gate change merged since
the last cleaning.

## The shared rules for agents

`AGENTS.shared.md` holds the rules every repository of the stack shares (git, test last, specs, names, secrets, no comments), so a
change to one of them is one release of suwgate, not a pull request in every repository. suwgate ships it, and
`suwgate agents-shared` writes it into the repository root. The `agents-shared` guard fails while the copy differs from the one the
installed suwgate ships (after an upgrade: run the command and commit the copy; the Renovate preset does it in the upgrade's pull
request), and while `AGENTS.md` lacks the line

```text
Read @AGENTS.shared.md first: the rules every repository of the stack shares. This file adds this repository's own and wins where it says otherwise.
```

outside a code block. Claude Code loads the file through the `@` (`CLAUDE.md` imports `AGENTS.md`, which imports it); every other
agent follows the words. `AGENTS.md` keeps only what is the repository's own.

## The tool presets

The configs of the tools the steps run extend suwgate's, so an application keeps only its own paths:

| Tool       | The application's file                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| :--------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prettier   | `.prettierrc.json`: `"@maniumek/suwgate/prettier"` (with a plugin: spread it in `prettier.config.js`)                                                                                                                                                                                                                                                                                                                                                                                    |
| TypeScript | `{ "extends": "@maniumek/suwgate/tsconfig/browser", "include": ["src"] }`; `tsconfig/node` for the configs, scripts and tests run by Node; `tsconfig/strict` for the options alone                                                                                                                                                                                                                                                                                                       |
| knip       | `knip.config.ts`: `export { default } from "@maniumek/suwgate/knip"`, or `knip({ entry: [...] })`; it ignores the tools the steps run and the issues of the generated API types, and reads the steps' Playwright configs                                                                                                                                                                                                                                                                 |
| Vitest     | `unitTests({ environment: "jsdom" })` and `storyTests({ plugin, provider })` from `@maniumek/suwgate/vitest`: the projects `unit` and `stories` the steps run                                                                                                                                                                                                                                                                                                                            |
| Playwright | `defineConfig(e2eTests({ use: { baseURL }, webServer, reporter }))` or `defineConfig(visualTests())` from `@maniumek/suwgate/playwright`; `e2eTests` keeps the app's `reporter` and adds the JSON report the `e2e` step reads                                                                                                                                                                                                                                                            |
| ESLint     | `app({ root, features, shared, sharedImports, storage })` from `@maniumek/suwgate/eslint`: a feature imports itself and the shared folders, a shared folder only itself and what `sharedImports` allows it; `strict()` for the rules alone. Both report a class name Tailwind does not know (`better-tailwindcss/no-unknown-classes`), with the theme read from `src/index.css`, or from the CSS file `tailwindEntryPoint` names, relative to `root`; without that file the check is off |

## The .NET guards

`Suwgate.Architecture` brings the build defaults of every project (warnings as errors, the analyzers, the banned APIs) and the
architecture guards; `Suwgate.Database` the database guards. One xUnit test in the gate's test project runs every guard of the
`dotnet` and `database` profiles:

```csharp
public sealed class GuardTests
{
    [Fact]
    public void Every_guard_of_suwgate_passes() =>
        SuwgateGuards.VerifyAll(
            new GuardInputs { Production = [typeof(ServerApp).Assembly], Tests = [typeof(GuardTests).Assembly], Server = typeof(ServerApp) },
            new DatabaseProfile()
        );
}
```

`VerifyAll` reads the nearest `suwgate.yml` above the test's output folder (profiles, `guards.skip`, exceptions, settings), finds
the solution, `layers.json`, the sources and the migrations itself, and takes from the test only what it cannot find. The guards,
their inputs and the build defaults: [Suwgate.Architecture](../dotnet/Suwgate.Architecture/README.md).
