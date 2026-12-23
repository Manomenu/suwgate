# Architecture

## The map

One line per top-level folder (at most 300 characters each).

- `src/` — the CLI: `cli.ts` (commands, wires all), `gate/` (the gate), `guards/` (repository guards, a folder per package), `profiles/` (steps per profile; `presets/`: tool configs for apps), `session/` (hooks), `eslint/` (exported ESLint rule, presets), `dev/` (`suwgate dev`: [dev.md](dev.md)).
- `schema/` — `suwgate.schema.json`, the JSON Schema of `suwgate.yml`; shipped in the npm package, read by the CLI and by VS Code (`yaml.schemas`).
- `dotnet/` — the .NET guards: `Suwgate.Architecture` (with the contract in `Verification/`), `Suwgate.Database`, and `Suwgate.Tests` (xUnit v3, one folder per package).
- `docs/` — for users: `usage.md`, `dev.md`, `ci.md`; for people working on suwgate: this map and the contracts, `development.md`, `inventory.md`, decisions in `adr/`, specs in `visual/spec/`, drafts in `draft/spec/`, the README's pictures in `visual/board/`.
- `.claude-plugin/` — `marketplace.json`: the marketplace `suwgate` with the one plugin `suwgate` (`source: ./claude-plugin`), installed from git, not from npm.
- `claude-plugin/` — the Claude Code plugin: `.claude-plugin/plugin.json`, eight skills in `skills/`, two agents in `agents/`, one SessionStart hook that prints `suwgate context`; `src/plugin.test.ts` keeps its skills equal to the CLI.
- `.changeset/` — the changesets config (base branch `master`, only `src/` and `schema/` need one); a changeset is versioned in its own branch, so none waits here.
- `ci/` — CI infrastructure for the repositories that call suwgate's workflows: `renovate-holds.sh`, the check of the preset's version holds; `self-hosted/`, the switch that moves private repositories onto local runners while the account's Actions minutes are used up, its systemd units and setup.
- `.github/` — `workflows/ci.yml`: the gate on every push and pull request (suwgate checks itself from the sources), then on `master` the release of the CLI with changesets and npm trusted publishing.
- `renovate/` — `default.json`, the Renovate preset every repository of the stack gets from `.github/renovate-global.json`, which `workflows/renovate.yml` runs ([ci.md](ci.md)); a folder of its own because presets are referenced by path; `holds.json`, what each version hold of the preset follows.
- `.claude/` — the committed Claude Code settings: the Stop hook runs the quick gate, the PreToolUse hooks refuse an edit of generated files and a pull request without a ship record, and say when an edit mixes the gate with product code; all are `suwgate hook` commands run from the sources.
- `.githooks/` — `pre-commit`: `suwgate hook pre-commit` from the sources (gitleaks on what is staged, Prettier on it, then the quick gate); `pre-push`: `suwgate hook pre-push` (a ship record for the pushed tree); `just sync` enables them.
- `.config/` — `dotnet-tools.json`: CSharpier at a pinned version, for the `dotnet-format` step.
- `.vscode/` — the editor's glue: recommended extensions, formatter per language, `yaml.schemas` for `suwgate.yml`, tasks that run the gate. No style rules.

Files at the root: `suwgate.yml` (this repository's own gate), `package.json`, `tsconfig.json` (all TypeScript, checked),
`tsconfig.build.json` (what `tsc` emits into `dist/`), `vitest.config.ts`, `eslint.config.js`, `knip.json`, `.prettierrc.json`,
`Suwgate.slnx`, `Directory.Build.props`, `Directory.Build.targets`, `Directory.Packages.props`, `global.json`, `nuget.config`,
`BannedSymbols.txt`.

## How a check runs

`suwgate check` finds the repository root (git), reads and validates `suwgate.yml`, and plans the steps:

1. the guards step first, which runs every repository guard whose profiles the repository has and whose set it takes, in-process;
2. then the steps of each profile in the fixed order `web`, `library`, `dotnet`, `database`, then those of every repository
   (shellcheck, gitleaks), each step once even when two profiles bring it (web and library share the Node steps);
3. then, when `suwgate.yml` has the key `holdout`, the step `holdout`, then the steps `steps.add` adds. `steps.skip` marks a step skipped with its reason, and `steps.configure` changes a step's
   ceiling, adds to its `after`, sets its environment and hands it its validated `settings`.

`suwgate step <id>` plans the same way but keeps only that step and the steps its `after` reaches (or the step alone with
`--only`), runs the named step even when `steps.skip` names it, and passes the arguments after `--` to its command as bash's
positional parameters.

Every step whose `after` steps are done starts at once, so independent steps run in parallel and the slowest one sets the
time. A step whose tool is missing is SKIP (a failure when `CI` is set); a step whose `after` step failed is not run and fails.
Each step has a ceiling (`limitSeconds`, `SUWGATE_STEP_LIMIT` overrides all); above it its process group is killed.

The report is quiet: a green gate prints one line with the step count, the time and the number of exceptions. Otherwise it
prints the last 25 lines of each failed step's output, then one line per failed or skipped step. `--verbose` lists every step
and prints the whole output of each failed step; `suwgate step <id> --verbose` also of the passed one.

`--quick` runs the guards (all but those marked `quick: false`) and only the steps with a `quick` run, which usually look at
the files changed since the branch left `master` (committed or not, plus untracked files); a step with nothing to look at
passes. Above its budget of `SUWGATE_QUICK_LIMIT` seconds (20 by default) the quick gate warns without turning red: the Stop hook runs it after
an agent's turn that left uncommitted changes, and a gate that takes minutes gets switched off.

Every run through `suwgate check`, `suwgate ship`, the Stop hook and the pre-commit hook appends one line of JSON to `suwgate-runs.jsonl` in the
git common directory (`src/gate/history.ts`), so every worktree of a repository shares one history and nothing is committed; `suwgate step` does
not record. The line holds the mode, the verdict, the times, the steps, the ids of the guards that ran and the number of findings per guard that
failed the run or that an exception let through, which the guards step hands over as data next to its text, and where the run happened: `ci`
when `CI` is set, `cloud` when Claude Code sets `CLAUDE_CODE_REMOTE=true` in a cloud session (Claude Code's environment variables reference),
and neither on a laptop, so a line written before the mark existed reads as the laptop. A write error is swallowed, so
recording never changes a verdict, and a file above 5 MB loses its oldest half; `suwgate stats` reads it.
Every run and timing event carries a random `id`. In a cloud session, whose clone vanishes with it and which can push only branches, each
write then starts a detached sender (`suwgate history send`, hidden, one at a time through a lock file in the git common directory), so no
run or hook waits for the network; it sends every record whose id is not yet in `suwgate-history-sent` as its own file (`runs/<id>.json`, `timing/<id>.json`) in its own
commit on the branch `suwgate-history` of origin (`src/gate/historyBranch.ts`), built with plumbing on the fetched tip in a temporary index, so
the working tree, the index and the checked-out branch stay as they were; a rejected push fetches and builds again, at most five times, and any
failure leaves the records for the next write. The dashboard fetches that branch into a ref of its own, outside the branches, and joins it with the local
records, each id once; the pre-push hook lets the branch through by name.

A full gate (`suwgate check` without `--quick`, so every run in CI) also measures the structure of the code (`src/gate/structure.ts`),
a measurement and not a guard: it never fails the run, and an error leaves it out of the record. For each profile whose code has
dependencies between files (`web` and `library`: the TypeScript and JavaScript files of its directory, linked by their relative and
`tsconfig.json`-mapped imports; `dotnet`: the C# files, linked by name to the files that declare the types they name, where the file's
namespace, its enclosing ones and the usings see them, or by the type's qualified name) the record's `structure` holds the reach of a
change (the mean share of the part's files a change of one file can reach, itself included: the propagation cost of MacCormack,
Rusnak and Baldwin 2006), the files of the largest tangle (the largest strongly connected component of at least two files) and at most
ten worst files: the tangle's, then those with the most dependencies, each with its dependencies inside its own tangle.

`suwgate dashboard` (`src/gate/dashboardFile.ts`) reads the same history, the merged pull requests (the REST API through `gh api`, which also answers in a cloud session, where `gh pr list` is refused), the branches not merged
into `master`, the timing file and `suwgate doctor`'s checks, and writes one read-only HTML page: `src/gate/dashboard.ts` collects every
answer from injected inputs, `src/gate/dashboardPage.ts` renders it with the line charts of `src/gate/dashboardChart.ts` (pure, no script,
no resource outside the file). It sits in `src/gate/` because the boundary rule keeps `src/session/` from importing the gate: what comes
from the hooks' side (the checks of `suwgate doctor`) arrives
as plain data that `src/cli.ts` hands over. It never runs the gate and never records a run. A run records its commit, whether the tree was
clean and the version of suwgate; a ship run also the reason of its round, which `src/gate/shipReason.ts` works out from git, the
history and the timing file, and the kind of the change with its lines of product code, which `src/gate/changeKind.ts` reads from the
diff against the merge base.

The exceptions to the rules of question 7 come from `ruleExceptions()` (`src/gate/ruleExceptions.ts`): the entries of the registry garden keeps ([usage.md](usage.md)), which
`/suwgate:garden` writes and the guard `garden-registry` validates, joined with the exceptions and skips of `suwgate.yml`, the skipped tests
and the linter directives it scans for; whether an exception's code changed since garden looked comes from git when it is read, so ship
records nothing for it.

`suwgate context` (`src/gate/context.ts`) renders a short plain-text block from the same collectors (`hookRows`, `attentionOf`, `classifyTests`) and local data only; the plugin's hook prints it at session start.

The runs of CI come through `src/gate/ciHistory.ts`. `gate.yml` uploads the run's `suwgate-runs.jsonl` as the artifact `gate-history-<attempt>`
(the file is removed before the gate, so a runner that keeps its checkout sends only this run). `syncCi()` lists the artifacts through
`gh api`, takes those not read yet (the time of the last one read and the ids read in the hour before it are kept beside that file,
`CI_SYNC_FILE`; never older than 90 days), downloads them with `gh run download` six at a time, keeps only the lines that are run
records, stamps each with the branch, commit and address of its workflow run, and joins them with what the file holds at that moment,
without the records older than 90 days. Both files are replaced by a rename, so two readers at once lose nothing. It stops at the
first download that fails and marks as read only what it read, so the next call continues there. `allRuns()` joins both histories; the dashboard, `suwgate stats` and
`suwgate context` read it, and only the dashboard calls `syncCi()`. `gh` is injected, so the tests run without a network.

`suwgate dashboard --json` prints `dashboardJson()` (`src/gate/dashboardJson.ts`), the collected data with a `schemaVersion`, instead of rendering it.

Exit codes: 0 green, 1 red, 2 a usage problem or an invalid `suwgate.yml`, with every problem listed as `suwgate.yml:<line>:<column>`.

## The contract of a repository guard

A guard is a value of type `Guard` (`src/gate/contract.ts`), exported from its work package's folder in `src/guards/`:

| Field            | What it is                                                                                                         |
| :--------------- | :----------------------------------------------------------------------------------------------------------------- |
| `id`             | kebab-case, unique, stable: `suwgate.yml` names it in `exceptions` and `settings`; renaming it breaks repositories |
| `description`    | one sentence: what the guard keeps true                                                                            |
| `profiles`       | the profiles it runs for, or `"every"`                                                                             |
| `set`            | optional name of the guard set it belongs to (`stack`); absent means core: it always runs                          |
| `quick`          | `false` keeps it out of `--quick` (default: it runs there too, so keep it fast)                                    |
| `settingsSchema` | optional JSON Schema of its `settings.<id>` in `suwgate.yml`; without it the guard takes no settings               |
| `check(context)` | returns the findings (or a promise of them); it never throws on purpose, never prints, never exits                 |

`context` (`GuardContext`) gives `root`, `files` (every path of `git ls-files --cached --others --exclude-standard` that exists,
relative, with `/`), `profiles`, `directories` (where a profile's project lives), `exceptions` (this guard's, read-only), `settings`
(already validated by `settingsSchema`) and `read(file)`. A guard reads only what `files` lists, so `.gitignore` decides for all.

A finding is `{ target, message, line? }`. `target` is what an exception would name: a path, a type, an interface, a step. The
message states the fix. The gate, not the guard, applies the exceptions: a finding whose target an exception of this guard names
(and whose message contains the exception's `message`, when it has one) is counted as excepted, an exception with `once: true`
that master's `suwgate.yml` already has excepts nothing and is never stale, every other finding fails the guards step as `<id>: <target>[:<line>]: <message>`, and an exception that
matches no finding fails it too, until it is deleted. A guard that throws becomes a finding of its own, so one broken guard does
not hide the others.

A guard is core or in a set. A core guard keeps the gate honest or checks a contract of suwgate itself, and always runs; a guard of a
set encodes the owner's stack or taste, and runs only when `guardSets` in `suwgate.yml` takes that set (absent: every set).

To add a guard: write it with its test in your package's folder, add it to the array that folder's `index.ts` exports. Nothing in
`src/gate/` changes. `required-files` (`src/guards/repository/requiredFiles.ts`) is the example, end to end: a list per profile,
a setting for more files, a finding per missing file.

## The contract of a step

A step is a value of type `Step` (`src/gate/contract.ts`) in a profile's list in `src/profiles/`:

| Field            | What it is                                                                                                                                                                                                                            |
| :--------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`             | kebab-case, unique among all steps; `steps.skip` and `after` name it                                                                                                                                                                  |
| `title`          | what the report calls it, with the tool in brackets                                                                                                                                                                                   |
| `run`            | a bash command, or a function of the context that returns one, `null` (nothing to check: it passes) or `{ skip: reason }` (it cannot run here: SKIP)                                                                                  |
| `quick`          | absent: full gate only; `true`: the same `run` in `--quick`; a command or function: what `--quick` runs instead                                                                                                                       |
| `profile`        | the profile it belongs to: it runs in that profile's directory (`directories` in `suwgate.yml`), else in the root                                                                                                                     |
| `needs`          | the tools its command calls; one missing from `PATH` makes it SKIP with the reason, never PASS (a run with nothing to check passes without them)                                                                                      |
| `after`          | steps that must finish first (the build before the tests); everything else runs in parallel; `suwgate step` runs them with the step                                                                                                   |
| `orderAfter`     | steps it waits for only when they run too, for the order of the full gate (no rebuild under a running server); `suwgate step` does not pull them in; a failure of one of them does not stop this step, so one run shows every failure |
| `limitSeconds`   | its ceiling (300 by default)                                                                                                                                                                                                          |
| `settingsSchema` | optional JSON Schema of its `steps.configure.<id>.settings`; without it the step takes no settings                                                                                                                                    |
| `args`           | the tool that takes `suwgate step <id> -- <args>`, shown in the list; the command puts `"$@"` where they go, and a step without it refuses them                                                                                       |

`StepContext` gives `root`, `cwd`, `quick`, `profiles`, `directories` (as a guard gets them), `skippedSteps` and `skippedGuards` (the ids `steps.skip` and `guards.skip` name), `settings` (the validated settings of `steps.configure`, by step id, so `api-version` reads the contract `api-contract` names) and `changed()`, the changed files relative to the root (`src/profiles/shell.ts` has the
helpers that filter them to a step's directory and quote them). A step's output is kept and shown only when it fails.

## Holdout scenarios

The key `holdout` of `suwgate.yml` makes the catalog's `holdoutStep` add the step `holdout`, which has the contract of any step and is full gate only. Because the scenarios live in
another repository and arrive through `SUWGATE_HOLDOUT`, the step is SKIP without that directory, and its command keeps the runner's
output in the run folder and calls `suwgate verdict holdout`, so the gate's report carries only the names of the failed scenarios. The
step reads a JUnit XML report that the command writes to `SUWGATE_HOLDOUT_REPORT`; `src/gate/` only carries the key and asks the catalog for the step.

## The contract of a .NET guard

`Suwgate.Architecture` holds the contract in `Verification/`, and `Suwgate.Database` builds on it:

- a guard implements `IGuard`: `Id` (`architecture/<name>` or `database/<name>`, kebab-case; the CLI accepts exceptions with these
  prefixes for the `dotnet` and `database` profiles) and `Check()`, which returns `Finding(Target, Message)` values;
- the application's xUnit test calls `Guards.Verify(guard)`: it reads this guard's exceptions from the nearest `suwgate.yml` above
  the test's output folder (`SuwgateFile`), lets through what they name, and throws `GuardFailedException` listing every other
  finding and every exception that matches nothing;
- the packages depend on no test framework: a failed guard is an exception, which every runner reports as a failed test;
- a profile of guards is an `IGuardProfile` (`Profiles/`): its `Name` is the suwgate profile, and `Guards(context)` returns a
  `PlannedGuard(Id, Create)` per guard, built only when it runs, from the repository, `suwgate.yml` and the app's `GuardInputs`.
  `SuwgateGuards.VerifyAll(inputs, profiles)` runs `DotnetProfile` and the profiles the app passes (`DatabaseProfile` of
  `Suwgate.Database`), skips what `guards.skip` names, and turns a missing input into a problem of that guard;
- the evidence: when `SUWGATE_EVIDENCE` names a folder, every guard that runs through `VerifyAll` or `Guards.Verify(guard)` appends
  `<id>\t<passed|failed>` to `guards-<process id>.tsv` there (`Guards.Verify(guard, exceptions)`, the overload of the tests, does
  not). The CLI lists the same ids in `src/profiles/dotnetGuards.ts`, which validates `guards.skip` and `settings` and tells
  `dotnet-test` what to ask for; a test of suwgate compares that list with the `GuardId` constants of the C# sources.

The examples: `InterfacesHaveTwoImplementations` (an interface with fewer than two implementations; an SDK's interface is the
case for an exception) and `MigrationScriptNames` (`NNNN_snake_case.sql`, each number once). `Suwgate.Tests` runs every guard of
suwgate's profiles on its own assemblies through `VerifyAll`, with the exceptions and skips of this repository's `suwgate.yml`.

## How a step proves its tool ran

`suwgate check` creates a folder for the run and passes it to every step as `SUWGATE_RUN`; it is deleted when the check ends. A
step that runs tests asks the tool for a machine-readable report in `$SUWGATE_RUN/<step>/` and then calls `suwgate verdict`
(`src/profiles/verdict.ts`), which reads the report and fails with the fix: `verdict tests` when no test ran, `verdict guards`
when a .NET guard left no evidence, `verdict tsconfig` and `verdict eslint` when `tsc --showConfig` or `eslint --print-config`
shows a required option or rule off, `verdict criteria` (the step `criteria-ran`) when a criterion a test names has no test
that ran and passed in the reports.

## Who may import what

The `boundaries` rule of `eslint.config.js` keeps the contracts honest:

- a guard package (`src/guards/<package>/`) and `src/profiles/` import only `src/gate/contract.ts`, never each other;
- `src/gate/` imports nothing of the guards, the profiles or the hooks: it runs the guards and steps it is given;
- `src/git.ts`, the one runner of a git command, imports nothing of the project, so `src/gate/` and `src/session/` both use it;
- `src/guards/index.ts` puts the guard packages together; `src/cli.ts` alone wires the gate to them, to the profiles and to the hooks.

## Disabled lint and analyzer rules, and why

| Rule                                                   | Why                                                                   |
| :----------------------------------------------------- | :-------------------------------------------------------------------- |
| `restrict-template-expressions` allows numbers         | messages and report lines are built from counts and seconds           |
| `no-confusing-void-expression` ignores arrow shorthand | `(error) => reject(error)` style callbacks read better without braces |
| `no-unused-vars` ignores rest siblings                 | dropping a key with `const { a: _, ...rest }` is on purpose           |
| CA1812 off in `dotnet/Suwgate.Tests`                   | sample types are inspected, never instantiated                        |

## Decisions the code relies on

- The gate applies the exceptions, not the guards: one place counts them, reports the stale ones and makes "every exception has a
  reason" true for every guard, including the ones not written yet.
- Guards run in-process and see the same file list; steps are shell commands in their own process group, so a hung tool can be
  killed with its children.
- The schema enumerates the profiles but not the guard ids: the ids come from the guards themselves, so the CLI checks them after
  the schema and lists the known ones in its message.
- The CLI runs from its TypeScript sources on Node 24 (type stripping): `src/` keeps to erasable syntax and imports with `.ts`
  extensions, which `tsc` rewrites to `.js` in `dist/`. The schema is read from `../../schema/` of the running file, the same depth
  from `src/gate/` and `dist/gate/`.
- The .NET packages read `suwgate.yml` with YamlDotNet and check only what they need (each exception has a guard, a target and a
  reason): the CLI validates the whole file against the schema.
- suwgate builds with the defaults `Suwgate.Architecture` ships: `Directory.Build.props` and `Directory.Build.targets` import the
  package's buildTransitive files from the sources, so the repository is checked by the rules every application gets.
- xUnit's generated entry point blocks on a task; `XUNIT_GENERATED_DISABLE_WARNINGS`, which the package defines in every test
  project, is xUnit's own switch to keep the banned-API analyzer off that generated file, because editorconfig severities do not
  reach it.
