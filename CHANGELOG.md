# @maniumek/suwgate

## 0.52.3

### Patch Changes

- `suwgate ship` in a shallow clone, as every cloud session has, fetches the whole history first, so it checks there too that the branch holds the latest `master`. Until now it only said that it did not check.
- When CI reruns the failed browser tests, the traces and screenshots of the first run stay for `gate-failure`. Until now the rerun emptied their folder, so a test that passed on the second try left nothing to explain why it had failed.

## 0.52.2

### Patch Changes

- The `garden` skill has a header that is valid YAML, so a cloud session can list it, and so do the four other skills whose header was not. Garden says that it needs the whole git history, where to see a step of CI slow down over the weeks, and that each pull request can be reverted alone, with all fixes of the docs in one. `/suwgate:ship` says that a ship agent that cannot start another agent does the review itself.

## 0.52.1

### Patch Changes

- Only the tests of suwgate changed: they share one helper for temporary folders and git repositories, and the test of a Python tool that cannot be downloaded no longer depends on where Python is installed. Nothing changes for a repository that installs it.

## 0.52.0

### Minor Changes

- It is time for garden once 50 pull requests merged since the last cleaning, whatever their kind; the sum of extra cost that called it before was noise and is gone with its chart. The session start tells the agent to ask the project's coordinator for a separate thread for the cleaning, or to run it itself where there is none. A pull request titled `Garden: …` counts as a cleaning on any branch. `/suwgate:garden` now has a goal instead of a list of steps: it looks at the code, the docs and the times on its own, reads what the pull requests recorded, and merges by itself what changes no behaviour. `/suwgate:ship` writes `## What got in the way` into every pull request. In `suwgate dashboard --json` (`schemaVersion` 9) `garden` has `mergedPulls` and `every` instead of `excessPulls`, `costPulls`, `costMeasured`, `calledByPulls`, `countedPulls` and `gardenPulls`.

## 0.51.0

### Minor Changes

- The shared rules hold only what an agent cannot know: decisions of the owner, facts it cannot guess and bans on what cannot be undone. What the tools, their skills and the guards already say is gone, and one short section names the tools that exist. After the upgrade run `suwgate agents-shared` and commit the copy.

## 0.50.0

### Minor Changes

- `suwgate ship --plan` says what shipping a branch takes, and runs nothing: its size with the numbers, its kind, what the PR proof shows and the phases of `/suwgate:ship`. The ship skill follows it instead of describing how to count, and makes the recordings of the PR proof before the push, so a fault they show is fixed before the first CI run (needs a suwagent with `/suwagent:pr-proof record`: run `/suwagent:update`). A removed criterion now counts as a behaviour change. The session-start context tells the agent to fix a flaky test itself instead of listing it for the owner. The merged and the open pull requests are read through GitHub's REST API, so the garden signal, the dashboard's pull requests and their review findings also work in a Claude Code cloud session, where `gh pr list` is refused.

## 0.49.0

### Minor Changes

- The dashboard's numbers now say what happened, and describe the newest `master` instead of the checkout the command runs in. After the update the values and their trends change for past pull requests too:
  
  - Agent work ends where the agent last wrote when the end of its turn was not recorded (a cloud session often misses it), so the night before the person's next message is no longer work. The cost of a change and the garden sum drop with it.
  - "Waiting for CI" is "CI running" now: the time its machines worked, every job and attempt counted and jobs at the same time counted once, without the queue for a machine, so it grows only when CI itself gets slower. The first dashboard after the update asks GitHub once for the jobs of every run of the last 90 days.
  - Why ship runs again is worked out by the dashboard from every machine's records, so "red CI" and "review found something" are no longer always 0; each round has one cause, a red ship, red CI, review or PR proof before "main branch moved". Ship itself records only first, main and change.
  - "Runs at once" is gone: one median over the whole period, with no trend, called no cleaning and decided nothing. Code structure, mistakes, exceptions and garden are questions 5 to 8 now, and runs no longer record how many tests a step ran.
  - Opening and merging a pull request through `gh api` counts as "pull request and proof"; with no recorded opening the kind has no value instead of 0.
  - A pull request whose title, or whose commit on `master`, starts with `fix:` is a bug fix.
  - The structure, hidden coupling and exceptions are read from the newest `master` on GitHub, fetched into `refs/suwgate/master`.
  - A flaky test leaves Now once a merged bug fix changed its file and it has not failed on code with that fix; `flaky[].fixedBy` names the pull request.
  - A merged pull request that neither lists its review findings nor says that no review ran is no longer taken for one without mistakes: question 6 counts them, the Now item `silent` names them, and `/suwgate:ship` writes `## Review findings` always, with `no review: <why>` when none ran.
  - New Now items: `uncounted` (merged pull requests with agent work but no recorded ship, which the garden sum leaves out) and `outdated` (the page was counted by an older suwgate than `master` uses).
  
  Nothing to change in a repository. `suwgate dashboard --json` has `schemaVersion` 8: `cost.pulls[].commit` is now `mergeCommit`, the commit on `master`, and `parallel` is gone. New records make the numbers complete: old openings through `gh api` cannot be recovered.

## 0.48.0

### Minor Changes

- New core guard `spec-authors`: in every spec changed on the branch (the built ones in the folder `criteria.json` names, and the drafts in `docs/draft/spec/`), each fact of the "Cel i fakty" section is a lead whose grey note opens with its author (`Fakt:`, `Twoja decyzja`, `Założenie:`, `Propozycja agenta:`, or their English forms), and a built spec holds no agent's proposal. A spec that is not changed on the branch is not read, so a repository needs no change until it edits a spec; one that does follows the goal part of the suwagent visual pages.

## 0.47.4

### Patch Changes

- Garden is no longer switched off without a word when the last garden's cost was not measured: the threshold is then 1 PR, as before the first garden, and the dashboard and the "time for garden" line say the cost was not measured. A pull request is compared only with pull requests of its own kind, never with the mean of every pull request of its environment, so a fresh environment no longer measures each pull request against "no code" ones.

## 0.47.3

### Patch Changes

- `AGENTS.shared.md` no longer names what is gone: `suwgate dashboard --serve` (it is `--open` now) and the `/suwagent:visual-guardrails` skill. Run `suwgate agents-shared` to write the current copy.

## 0.47.2

### Patch Changes

- During an unfinished merge of `master` into a branch (a conflict being resolved), the guards that compare with the branch point (`gate-changes` among them) take `MERGE_HEAD` into account, so the files the merge brings from `master` no longer count as the branch's own changes and the merge commit is no longer refused.

## 0.47.1

### Patch Changes

- The `criteria` step reads `criteria-reworded.json` as prose: the file `suwgate reworded` asks to commit was refused as an unguarded mention of the criteria it confirms, so a reworded criterion could never be shipped.

## 0.47.0

### Minor Changes

- The dashboard's hidden coupling no longer counts the commit that creates a file as a change of it: files born together in one feature are not a pair by their birth alone, only when they keep changing together after it. The skipped commit counts neither toward the pair nor toward how often the file changes, and a commit that only creates files is not one of the commits the chance is taken over. Nothing to change in a repository; the number and its trend drop for every day at once.

## 0.46.0

### Minor Changes

- The dashboard shows what waited unseen. Now has a red CI run with no test named whose commit went green on a later run (a flaky step, with the CI minutes it cost), the broken runs since the last cleaning (5 or more tests of one step failed at once), and every open pull request with a PR proof and green CI, with how long it has waited for the owner's yes. Keep in mind has the branches and worktrees of merged pull requests that still exist and the local branches with commits and no pull request, each with its age. `dashboard --json` stays `schemaVersion` 7 and only gains fields: `flakyRuns`, `waiting`, `leftovers`, `at` on each `broken` run, and the panel kinds `broken`, `waiting` and `leftover`; a reader of version 7 reads them or ignores them.

## 0.45.0

### Minor Changes

- The dashboard's quality questions show what was not measured instead of a default. Question 8 says "not checked yet" for workarounds, numbers without a reason and promises without a guard when the repository has no `suwgate-garden.yml`, and a switched-off guard that nothing touched since the last cleaning is "not changed since the garden", not "yes, at garden", which stays only for what garden recorded it tried. Question 9 says "no measured garden cost" when a pull request of the last cleaning has no work record or nothing to compare with, and then nothing is due; a pull request with fewer than 5 to compare with shows "no reference" and adds nothing to the sum, instead of borrowing the mean of a smaller group. The files to untangle leave out a file changed once that reaches no other file. Review findings left unfixed in free text in a pull request description ("Review findings left unfixed: …", a list under it, or a heading with "left unfixed") count as review noise; the merged pull requests are read again once for it. `dashboard --json` is now `schemaVersion` 7: `garden.costPulls`, `countedPulls[].usualMs` and `adds`, and `exceptions.groups[].count` may be `null` (not measured), and an exception's status may be "not changed since the garden"; a reader of version 6 handles these nulls.

## 0.44.1

### Patch Changes

- The .NET dependency graph of the dashboard's structure and hidden coupling sees a type named in the hole of an interpolated string (`$"{Prompt.Listed(x)}"`, also when the hole holds a string of its own, and the `{{x}}` holes of a `$$"""` raw string), which it took for text, so such a file no longer shows a hidden coupling with the type it uses.

## 0.44.0

### Minor Changes

- 72f506e: The dashboard's speed questions show only what was measured. A number with no measurement says so instead of showing 0 or a default.
  
  - Question 1: the number in a row is the last point of its line, and its change is against the same measure on the last day before the last garden. Kind and size come only from a ship of 0.40.4 on. Sizes are thirds of every pull request with lines, with no window. A pull request is a bug fix from a `fix/` branch, from a `Behaviour unchanged: bug fix` or `Kind: bug fix` line in its description, or from a test that was red before.
  - Question 2: the gate and waiting for CI come from the run records of the pull request's branch.
  - Question 3: each ship reason counts only from the suwgate version that records it. An older round is `null`, not 0. `redSteps` names only a step that failed itself, not one marked failed in 0 s because a step it needs failed.
  - Question 4: every stop of the period counts by command (`inPeriod`), also off the branch of a merged pull request. `leftOut` is only the stops without the whole record.
  - Question 5: a step is compared only with the same work alone: the same mode and the same number of tests, which each step record now keeps as `tests`. `rows[].medianSeconds` is replaced by `slower`. With no sound comparison, nothing is advised.
  - A trend gets no channel when every point before the garden is the same.
  
  For a reader of `--json`: `schemaVersion` is 6.
  - `parallel.rows[].medianSeconds` is now `slower`.
  - `asked.rows[]` has `inPeriod`.
  - `rounds.rows[].rounds.value` can be `null`.
  - `cost.pulls[]`: `kinds` is now `minutes` (minutes per kind of work, only the kinds measured), `reasoned` is now `shipRounds` (`null` when a ship had no reason), `timed` is new, and `rounds` lists every reason its ships' version records, 0 included.
  - every `trend` has `flat`: no channel because every point before the garden is the same.
  - `parallel` is `{ step: null, rows: [] }` until two or more runs at once are compared with the same work alone.

## 0.43.0

### Minor Changes

- The dashboard's hidden coupling counts all of master's history up to each day, so a garden no longer drops it to 0 by restarting the count: a pair falls only when it gets a dependency, a file goes away or the files change apart. The big charts draw one dashed line per day of gardens and suwgate versions, whose text (e.g. "17 Dec: suwgate 0.36.0–0.40.6 · garden") shows on hover, tap or keyboard focus. Its touch band is 44 px on every screen.

## 0.42.0

### Minor Changes

- The dashboard's Now shows only what is still a problem. Each flaky test names the day it last failed, and leaves Now once it passed so many runs in a row since then that, at its failure rate from its first to its last failure, the streak has less than 1 chance in 100 to be luck; `--json` keeps it, with `lastFailed`, `passedSince` and `passesNeeded`. The timing hook records the branch of the checkout a call works in (the file it changes, the last `cd` or `git -C`, else its folder), and an event with no file and no command (a skill call, a subagent's start or end, a prompt, a turn's end) takes the branch of the same agent's last event, so a session started in the main checkout whose agent works in a worktree no longer records its work under master. The unseen item names its cause: that time's agent work was recorded under master, or none was. Nothing to change in a repository; records written before stay under the branch they name.

## 0.41.0

### Minor Changes

- 93adb19: The ESLint preset refuses React's effect hooks (`useEffect`, `useLayoutEffect`, `useInsertionEffect`, `useEffectEvent`) with the new rule `suwgate/no-effects`, and the `lint` step fails when a repository turns it off. Its message names what to use instead: a value computed during render, an event handler, `use()` or an action, `useSyncExternalStore`, a ref callback that returns its cleanup, a key. A repository that still uses an effect rewrites it before taking this version.

## 0.40.6

### Patch Changes

- ship runs a new or changed e2e test 10 times as 10 runs of the e2e step, each against a fresh database and server, so a test that adds fixed data no longer fails its second run. Each run costs the step's fixed start (about 22 s in suwstocks) on top of its tests.

## 0.40.5

### Patch Changes

- The tests of the gate remove the temporary repositories they make, through one shared helper in `testRepository.ts`, so a gate run leaves no folders behind in the temporary directory.

## 0.40.4

### Patch Changes

- What a branch changed is counted from its merge base with the newer of `master` and `origin/master`, in one place (`branchPoint`
  of `src/git.ts`, which the guards take through the contract). A worktree whose local `master` is behind `origin/master` no longer
  counts work already merged as the branch's: ship no longer reruns its e2e tests, and the size and kind of the change, the
  `criterion-tests`, `gate-changes`, `migrations-unchanged` and `one-clock` guards see only the branch. The `api-version` step compares
  the contract from that same merge base. The ship skill counts and sizes the branch against `origin/master`.

## 0.40.3

### Patch Changes

- The .NET guards that read types (`architecture/forbidden-type-names`, `unique-type-names`, `no-unused-types`,
  `interfaces-have-two-implementations`) skip the entry point xUnit generates under `Xunit.AutoGenerated.<hash of the checkout path>`,
  so a forbidden word in that hash (Ui, Core, Base) no longer fails the gate in one worktree and passes in another.

## 0.40.2

### Patch Changes

- The shared rules delete a merged branch without moving the main checkout: `git fetch --prune origin`, `git worktree remove`, `git branch -d`, and when it refuses only because the local `master` is behind, `git branch -D` once the branch is in `origin/master` or its pull request is merged; never a checkout, pull or merge in the repository root. The ship skill merges `origin/master` only in the branch's own folder.

## 0.40.1

### Patch Changes

- The exceptions register reads the reason of a C# suppression attribute or a skip whose arguments span several lines, so it is no longer reported as having no reason.

## 0.40.0

### Minor Changes

- The dashboard tells flaky tests from machine-dependent ones. A test is flaky when it both passed and failed on the same commit and the same machine (a pass on CI's rerun counts), wherever else it ran; it is machine-dependent only when it failed twice or more on one machine and passed twice or more on another, on the same commit; a pass counts only from a run of the whole gate, never from ship's run of the changed e2e tests. A step of one run where 5 or more tests failed is one broken run (in `--json` under `broken`), not that many flaky tests. Every run records the first line of each failed test's error (`errors` on the step, at most 200 characters, connection strings, passwords and tokens hidden); the panel lists each flaky or machine item's tests with that line behind ▸, and `--json` has it as `error`. `dashboard --json` is now `schemaVersion` 5: `flaky` and `machine` gain `error`, panel items may carry `list`, and `broken` is new; a reader of version 4 reads the new fields or ignores them. A catalog's `failedTests` now returns `{ name, message }`.

## 0.39.0

### Minor Changes

- The shared PostgreSQL of a repository's checkouts no longer goes down under their tests.
  
  - `suwgate dev db down` stops only `dev.compose.extraServices` and leaves the database running, because the tests of every checkout
    use it: stopping it with the dev stack failed their gates. It prints the compose command that stops the database anyway.
  - New guard `compose-postgres` (set `stack`): a PostgreSQL service of a compose file must bound its healthcheck's `pg_isready`
    with its own `-t` shorter than the healthcheck's `timeout` (under load the container engine killed the check while it held a
    connection, and PostgreSQL restarted every connection), and must raise `max_connections` to at least 400.
  
  What a repository must change: in the database service of `compose.yaml`, write the healthcheck as
  `pg_isready -t 2 ...` with `timeout: 10s`, and add `command: ["postgres", "-c", "max_connections=400"]`, then recreate the container
  (`suwgate dev db up`).

## 0.38.0

### Minor Changes

- 580d726: The dashboard shows what can be clicked: a chevron before every row that expands and every small line that opens a chart, turning down once open, and ↓ after each entry of the list of questions; every one of them has a visible keyboard focus.
  
  A tap or click on ⓘ opens its explanation and a second one closes it; a tap outside or Esc closes it too, and only one is open at a time, so ⓘ works on a phone. Hover still shows it on a computer.

## 0.37.0

### Minor Changes

- 97d8d52: `suwgate ship` first fetches `master` from `origin` and refuses a branch that does not hold it, before any step and without a ship record, because CI tests the pull request merged with that `master`: merge it into the branch (a plain merge, never a rebase) and run ship again. When the fetch fails (no network, no remote) or the clone is shallow, ship goes on and says in one line that it did not check.

## 0.36.3

### Patch Changes

- Nobody reads the diff: a change on the always-careful list is a pull request of its own and merges like any other.

## 0.36.2

### Patch Changes

- A bug fix that restores what a spec already says gets no PR proof and merges on a green CI, like a refactor; a fix of what no spec says yet edits the spec and ships as a behaviour change. The shared rules and the ship skill say so.

## 0.36.1

### Patch Changes

- The plugin tells an agent the quality layer exists: the `suwgate` skill says what the history answers (code structure, review findings, exceptions, garden), the `insights` skill says how to read questions 6 to 9 of `suwgate dashboard --json`, and the session start names these topics.

## 0.36.0

### Minor Changes

- b56f10d: The dashboard answers whether the repository stays healthy while agents change it fast, and garden starts by itself when cleaning pays off.
  
  - Quality part, questions 6 to 9: code structure (reach, largest tangle, hidden coupling beyond chance, backfilled from master), errors caught by kind with review noise apart, exceptions to the rules, and "What waits for garden": the sum of excess agent work since the last garden against that garden's cost, in pull requests, per kind, size and environment (laptop, cloud, CI), with the work garden takes on next.
  - Garden trigger: when the sum reaches the threshold, `suwgate context` tells the agent to run /suwgate:garden on its own branch without asking the owner; one cleaning at a time; the last garden is read from master's `chore/garden-*` pull requests. `suwgate garden-ran` and `suwgate-garden.jsonl` are removed.
  - Gate changes: the edit hook no longer blocks gate files and `ALLOW_GATE_EDIT` is gone. A new core guard `gate-changes` refuses a branch that changes gate files and product code together; the edit hook says so at edit time. Breaking: `settings.hooks.protected` is replaced by `settings.gate-changes.files`; move the list there.
  - Tests bound to promises: guard `criterion-tests` flags a criterion whose text changed while its test did not (`suwgate reworded <id>` confirms); ship runs new or changed e2e tests ten times.
  - Cloud sessions send their records in the background to branch `suwgate-history`; the dashboard reads them, and a merged pull request with no record of agent work is shown in the panel.
  - Flaky tests failing together are one item; a long chip of an ⓘ wraps; nothing on the page sticks out of its box, held by a headless-browser test.

## 0.35.1

### Patch Changes

- The suwgate plugin runs the gate's own hooks (`hook stop`, `hook guard-edit`, `hook guard-pr`) for the repository of the edited file or the call's folder, so a session started above several checkouts (a thread of a claude.ai project) is guarded too; a repository whose `.claude/settings.json` wires a hook keeps running it itself when the session starts in it.
- `suwgate dev db up` starts the Docker daemon itself when docker does not answer, it runs as root and there is no systemd (a cloud container, where the daemon is not running after a start or a resume). Elsewhere it says that the daemon is not running and how to start it, instead of pointing at the logs of a database that never started.

## 0.35.0

### Minor Changes

- The pre-commit hook formats the fully staged files with Prettier, in the folder of the repository's `format` step, and stages the result before the quick gate runs, so a commit never fails `format` and nobody formats by hand. A partly staged file is left alone, so a commit never takes a change that was not staged. Nothing for a repository to change.

## 0.34.0

### Minor Changes

- `/suwgate:ship` simplifies a normal and a careful change again, by the shipper itself and without being asked ("bez upraszczania" turns it off), and the sizes of a change live only in the ship skill: `AGENTS.shared.md`, the session context and the `suwgate` skill point to it. A repository runs `suwgate agents-shared` after the upgrade, for the new shared rule.
- The quick gate over its time budget now warns and stays green instead of turning red: a slow but correct change is still correct, and `suwgate stats` and the dashboard still count the overruns. The Claude Code plugin loses the nested simplifier agent (the shipper simplifies itself, with no result file, wait loop or 15-minute limit), the shipper no longer pins `model: opus`, the `suwgate` skill lists only what an agent runs (the rest is `suwgate --help`), and the plugin's tests keep only its contracts. Nothing for a repository to change.

## 0.33.0

### Minor Changes

- `suwgate dashboard --open` writes the page and opens it in the default browser (`xdg-open`, `open` or `start`); `--serve` now points to it, and `/suwgate:dashboard-open` uses it. The dashboard says more with less: the steps that keep breaking are one item of the panel and the flaky tests another, which points to their list; a permission prompt records the start of each part of its command (`cd + gh pr merge`), so a rule can be written from it, and older prompts, recorded with two words or none, are left out of the list (their wait stays in the total); rounds are counted from the first ship that recorded its reason, and the page says from when; the comparison before and after a version of suwgate measures the time up to the pull request, without the review it does not change, with the shortest and longest time beside each median; the last version change stays on the chart with its whole label, close versions share one, and a chart says what its gaps mean. Nothing to change in a repository.

## 0.32.1

### Patch Changes

- `one-clock` no longer reads a script that `master` or `origin/master` already has, so merging the main branch into a branch
  (committed or not) does not flag the main branch's own migrations.

## 0.32.0

### Minor Changes

- New guard `one-clock` (set `stack`, profiles `web` and `database`): the app takes the time from one injected clock. It finds a SQL
  clock function (`now()`, `current_timestamp`, `current_date` and the like) in a C# file or in a `.sql` script the branch adds,
  and `new Date()`, `Date.now()` or `Temporal.Now` in the web app's `src/` outside the tests. A repository that takes the `stack`
  set and has such a line passes the time of its `TimeProvider` as a parameter (`@now`), drops a `DEFAULT now()` in a new
  migration, and lets the web app ask the server for the time; a line that must stay gets an exception in `suwgate.yml`.

## 0.31.0

### Minor Changes

- The Stop hook runs the quick gate only after a turn that left uncommitted changes: a turn that changed nothing, or committed everything (pre-commit already ran the quick gate), ends without a run. `/suwgate:ship` runs the simplifier only when the owner asks for it ("with simplify", "z upraszczaniem"); the size of the change decides the review alone. The shipper names the three orders that are fixed and why, and follows the rest of the ship skill with its own judgment. A repository runs `suwgate agents-shared` after upgrading: the shared rules say both.

## 0.30.0

### Minor Changes

- CI keeps no recordings for the PR proof: nothing could be seen in them. `gate.yml` no longer uploads the `proof-media` artifact,
  the e2e preset records no video and keeps a screenshot only of a failed test, also in CI, and the ship skill hands the PR proof
  to `/suwagent:pr-proof`, which records with the project's own recorder (`just record`). A repository that read `proof-media`
  records with its own recorder instead; `AGENTS.shared.md` no longer says the boundary test is what the PR proof records.

## 0.29.1

### Patch Changes

- 9220f95: When the cleaning is due (50 pull requests merged into master since the last one), `suwgate context` asks the agent at session start to offer the owner, once and in one line, to run `/suwgate:garden` on a branch of its own, instead of only counting it among the things that need the owner. The dashboard shows the same item from the same rule.

## 0.29.0

### Minor Changes

- 8c606ab: Ship gets faster in two places. `/suwgate:ship` now runs the review before the first push, so its fixes ride the first CI run instead of a second one: on suwstocks, 26 of 27 reviews ran after a CI wait, and 19 of them were followed by another ship and another CI run. The pre-commit hook skips the quick gate when the files are the ones the gate last passed on: the Stop hook and pre-commit share one mark of the working tree's content instead of the commit, so committing what a turn already checked no longer runs the quick gate a second time. gitleaks still runs on every commit.

## 0.28.0

### Minor Changes

- 3aa6648: The dashboard is rebuilt around one goal: deciding how to make shipping faster. It opens with what needs the owner (a wall check that does not hold, an unwired hook, a live branch red for a day, a stopper that breaks on 3 branches in 7 days, a slow quick gate, a flaky test, a cleaning due after 50 pull requests merged into master since the last one), each with what to do, then answers six questions: the time of a pull request with its trend and the versions of suwgate, where the time goes, the rounds of ship and their reasons, what agents wait for permission on, the slowest step by runs at once, and the flaky tests. A median or a point of fewer than 5 samples is left empty. Breaking: `--serve` and `--port` are gone (they exit 2), the default period is 90 days, and `--json` has schemaVersion 2 with new fields (the parts wall, runs, stopped, branches, steps, guards, exceptions, hooks, criteria, plugin, garden, timing and about are removed). Every run now records its commit, whether the tree was clean and the version of suwgate; a ship run records why its round runs (`suwgate ship --reason review` after review fixes); the timing hook records the first two words of the command a permission prompt asked for.

## 0.27.0

### Minor Changes

- Every step of the gate now runs at the lowest CPU priority (`nice -n 19`). When several checkouts run their gates at once, the builds, linters and tests of all of them together give way to whatever the owner is doing, so the laptop stays responsive; on an idle machine they run as fast as before. Nothing to change in a repository.

## 0.26.0

### Minor Changes

- 22e6d91: The dashboard's part 9, Shipping time (`timing` in `suwgate dashboard --json`), shows where the time of shipping goes: every subagent, skill and shipping step (the gate, waiting for CI, the pull request, the recordings, the merge) with its count, total, median and share, nested under the agent or skill it ran in with that one's own work, and the waiting for a person apart, never inside a step: permission prompts and the time between turns; a step started in the background is listed as not measured. The plugin's hooks record it in the background through `suwgate hook timing` into `suwgate-timing.jsonl` in the git common directory. Nothing for a repository to change.

## 0.25.0

### Minor Changes

- Work in linked worktrees without leftovers, and merge only after the owner agreed with the PR proof.
  
  - `AGENTS.shared.md`: an agent merges a pull request with a PR proof only after the owner agreed with that proof, and the owner
    never has to click the merge. A repository runs `suwgate agents-shared` to take the new copy (the `agents-shared` guard asks for it).
  - `hook guard-pr` judges only a repository with `suwgate.yml`: a session started in one repository can open a pull request in
    another that does not use suwgate.
  - `hook guard-pr` and `hook guard-edit` run with the version on hand where the repository's own suwgate is not installed yet (a new
    worktree), so `pnpm install` there is no longer refused.
  - The `gitleaks` step scans the git history and the changes git could commit (changed and new files that git does not
    ignore), no longer the whole working tree: a file git ignores never enters the repository, so linked worktrees in
    `.claude/worktrees/` and the traces of old browser tests in `.artifacts/` no longer fail it.
  - `suwgate dev db prune` drops the test and e2e databases of this repository's linked worktrees that are gone (the suffixes `checkout-env` recorded), never another clone's; the e2e step runs it first.

## 0.24.0

### Minor Changes

- `suwgate dev smoke --ci --e2e` runs the web app's browser tests against the built compose stack once its smoke test passed, and
  `gate.yml` does it in the parallel stack job with `stack-e2e: true` (with `smoke` and `browser`): the tests then see the app as it is
  deployed (the images, nginx, the headers a proxy hands on), not only the development servers. The tests get `SUWGATE_STACK_URL` and
  `SUWGATE_STACK_<SERVICE>_URL`; `e2eTests()` takes `SUWGATE_STACK_URL` as the `baseURL` and starts no `webServer` then. The CI stack
  also starts the compose profile `twins`, for the stand-ins of external services. Nothing changes for a repository that does not ask
  for `stack-e2e`, unless its compose file already has a profile named `twins`.

## 0.23.1

### Patch Changes

- The garden skill finds the guard candidates of reviews again. The ship skill writes the guards its review named, for every finding fixed or not, under the heading `## Guard candidates` of the pull request description (one line `- <guard> · <finding> (<file:line>)` each, or `none`), and the garden skill reads that section from the pull requests merged since its last run, with `gh`, instead of looking for them in PR proof pages.

## 0.23.0

### Minor Changes

- The ship skill ships a bug fix instead of stopping on it: a test added or changed that is red on the merge-base, with no spec changed, is the kind bug fix, whose PR proof is one scenario before and after, where before is the bug. The contradiction stop names the two ways out (the failing test, or the promise in the spec), and the shared rules list the kind. The review of a ship returns its findings as a list instead of a page; findings left unfixed go to the PR proof as what remains, and the garden skill collects their guards from the merged pull requests. It needs the suwagent release whose `/suwagent:agent-review` returns a list. `AGENTS.shared.md` lists the new kind: run `suwgate agents-shared` after upgrading and commit the copy.

## 0.22.0

### Minor Changes

- New guard `media-recipes` (set `stack`, profile `web`): a web app has the recipes `just record` and `just screenshot`, its own tools built from blocks that make the videos and pictures of the locally running app for a PR proof or a recap. A repository with the `web` profile adds both recipes (the finding says how they are built; the example is `Myapp.Web/record/` of solid-dotnet-app-tpl), or takes the guard out with `guards.skip` and a reason.

## 0.21.3

### Patch Changes

- The ship skill no longer stops before its pull request: when the simplifier runs in the background, the ship waits in the foreground for the result file the simplifier leaves, instead of ending its turn and never being resumed.

## 0.21.2

### Patch Changes

- The Renovate preset bumps corepack where a web image pins it by hand (`RUN npm install -g corepack@<version>` in a `Dockerfile`): a regex manager reads the version and Renovate moves it from npm in the pull request of the minor and patch updates. A repository needs to do nothing: it gets the preset from suwgate's master at the next Renovate run.

## 0.21.1

### Patch Changes

- `gate.yml` keeps the recordings of the e2e tests (`proof-media`) from `.artifacts/e2e/test-results` in the repository root too, where the applications' Playwright config sends them. It looked only in `e2e/test-results` beside the config, so no run of an application kept its recordings. A repository gets the fix by pointing its workflow at this version of `gate.yml`.

## 0.21.0

### Minor Changes

- `suwgate` is one command on a machine and still one pinned version per repository. Installed globally (`npm install --global @maniumek/suwgate`), it hands every command over to the version the repository's own `package.json` pins, in the root or one folder below, with the arguments and the exit code. A repository that pins a version and has not installed it gets a refusal that names the folder to install in. Outside a repository, or in one that declares no suwgate, the command runs itself. A repository needs no recipe that wraps the binary's path.

## 0.20.0

### Minor Changes

- The dashboard's "need you" list names the tests that failed, not the step they belong to.

  - A red step of a test tool (vitest, playwright, xunit) records the names of its failed tests in the run history, at most 20, read from the tool's own report. Runs of CI carry them too.
  - The list shows up to five failed tests of a step by name, with the step and the branches still red beside each, and the rest as a count. A step with no tests of its own (lint, format, typecheck) and a guard are named as before.
  - `dashboard --json` has `stopped[].tests`, the failed tests of the newest red run.

## 0.19.0

### Minor Changes

- A change reaches CI already checked, and one red run shows every failure.

  - `suwgate ship` runs every step of the gate except the e2e tests whose files did not change and the `criteria-ran` check that needs all of them; before, it ran the quick gate, so a formatting or dead-code finding surfaced only in CI.
  - A step that only waits for another for the order of the run (`orderAfter`) now runs when that step failed, so a red unit test no longer hides the e2e result until the next run. A step still does not run when a step it needs failed.
  - The dashboard's "need you" list names a guard or step only while its newest run on a branch is still red, and says on which branches; what was fixed stays in Broken. `dashboard --json` has `stopped[].open`, the branches still red. The link of each line reads "details".

## 0.18.0

### Minor Changes

- The dashboard shows the runs of CI beside the runs of this machine.

  - `gate.yml` keeps the record of every run of the gate, green or red, as the artifact `gate-history-<attempt>` for 90 days. A repository gets it by pointing its workflow at this version of `gate.yml`.
  - `suwgate dashboard` (the file, `--serve` and `--json`) asks GitHub through `gh` only for the artifacts newer than the last one it read (the first time: the last 90 days) and keeps them 90 days in `suwgate-ci-runs.jsonl` in the git common directory. Each run of CI carries the branch, the commit and the address of its workflow run. The first line of the page says up to when CI was read, or why it was not; `--no-ci` reads this machine only. A line of an artifact that is not a run record is dropped. The live page reads CI in the background at most every 5 minutes.
  - Runs, Broken and Branches count both kinds of run, so the full gate has its own row; every row of Broken and Branches says how many of its runs came from CI. `suwgate stats` and `suwgate context` count the same joined history without asking GitHub.
  - `suwgate step` records its run under the mode `step` (counted in Broken and Branches, not in the gate's red share), and the e2e tests of `suwgate ship` are recorded as a ship run, so a ship that failed on them is no longer missing from the history.
  - The Criteria part counts a file of a kind the repository adds in `criteria.json` (a smoke test after a deploy, for example) as a test when it names the criterion.
  - `--days` takes at most 90. `dashboard --json` has the new field `ci` (`state`, `syncedTo`, `reason`, `runs`), and `stopped[]` and `branches[]` have `ci`.

## 0.17.0

### Minor Changes

- Guard sets, the run history, `suwgate doctor` and holdout scenarios.
  
  - `guardSets` in `suwgate.yml` names the sets of guards a repository takes. The guards of no set always run; the owner's stack rules form the set `stack`. An absent key takes every set, so nothing changes for a repository that does not set it.
  - Every run of `suwgate check`, `suwgate ship`, the Stop hook and the pre-commit hook is recorded in `suwgate-runs.jsonl` in the git common directory, and `suwgate stats [--days <n>] [--json]` shows what the gate caught and how long it took.
  - `suwgate doctor` checks through `gh` that the main branch takes only a pull request whose gate passed in CI. It is read-only and never part of the gate.
  - The key `holdout` in `suwgate.yml` adds the step `holdout` to the full gate: end-to-end scenarios kept outside the repository, found through `SUWGATE_HOLDOUT`, reporting JUnit XML to `SUWGATE_HOLDOUT_REPORT`; a red step names only the failed scenarios. `gate.yml` takes the inputs `holdout-repository` and `holdout-ref` and the optional secret `holdout-token`.
  - `suwgate dashboard [--days <n>] [--out <path>]` writes one self-contained, read-only HTML page with the whole method of the repository (the wall, runs, what broke and where, what the repository has, the acceptance criteria with their tests, the installed suwagent, the last cleaning) and prints its path; `suwgate garden-ran <kind>=<count> ...` records a cleaning run for it. The page is `suwgate-dashboard.html` in the git common directory, so nothing is committed. `suwgate dashboard --serve [--port <n>]` serves it live at `http://127.0.0.1:<port>/` (local only, follows new runs, cleaning traces and configuration changes within seconds, asks GitHub for the wall at most every 5 minutes) until interrupted. `suwgate dashboard --json` prints the same data as one JSON object. `suwgate context` prints a short plain-text map for an agent (how work reaches a pull request, version, unwired hooks, the last run on the branch), from local data only, and the plugin's one SessionStart hook injects it into every session. `suwgate doctor` prints and exits as before.
  - The Claude Code plugin `suwgate` is installed from this repository (`/plugin marketplace add Manomenu/suwgate`, then `/plugin install suwgate@suwgate`; the README has the whole instruction, auto-update included). Its skills: `suwgate` (every command and the rules for an agent), `insights`, `dashboard`, `dashboard-open`, `doctor`, `ship`, `garden` and `update`, and the agents `shipper` and `simplifier`, each with its own context; the review and the PR proof of `/suwgate:ship` are the skills of the suwagent plugin, which the plugin assumes. `/suwgate:ship` and `/suwgate:garden` replace the ones of the suwagent plugin, so the messages of the pre-push and guard-pr hooks name `/suwgate:ship`.
  - `AGENTS.shared.md` has new lines about `suwgate stats`, `suwgate doctor`, holdout scenarios and `guardSets`: run `suwgate agents-shared` after upgrading and commit the copy.

## 0.16.0

### Minor Changes

- The ESLint presets `strict()` and `app()` report a class name Tailwind does not know as an error (`better-tailwindcss/no-unknown-classes` of eslint-plugin-better-tailwindcss, which suwgate now depends on), so a class like `bg-popover` that the theme does not define fails `lint` instead of rendering nothing. The theme comes from `src/index.css` under `root`; an app whose Tailwind entry CSS is elsewhere names it with `tailwindEntryPoint` (relative to `root`), and a named file that does not exist fails the config. Without `src/index.css` and without `tailwindEntryPoint` the check is off. Only that rule is on, no stylistic rule.
  
  The `lint` step of a `web` app that depends on `tailwindcss` also requires `better-tailwindcss/no-unknown-classes` at error in `eslint --print-config`. What a repository changes: nothing when its Tailwind entry is `src/index.css`; otherwise set `tailwindEntryPoint`; then fix or remove the unknown classes `lint` reports.

## 0.15.0

### Minor Changes

- `suwgate step <id> --verbose` also prints the whole output of the passed step, under `passed: <step> (all N lines)`, so `suwgate step criteria --verbose` shows the table of the criteria. `suwgate check --verbose` still leaves passed output out, so the log of `gate.yml` stays as it was.
  
  `suwgate dev slow-tests [dotnet|e2e|unit] [-n <count>]` reports the slowest tests of every category the repository has, or of the one named. It no longer builds and runs `dotnet test` itself: it runs the gate's own step of the category (`dotnet-test`, `e2e`, `unit-tests`) with its run folder kept in `.artifacts/slow-tests/<category>` and reads the durations from the reports (xUnit XML, Playwright JSON, Vitest JSON). It needs no `dev` section for `unit`; an absent category exits 2 and names the ones the repository has.

## 0.14.0

### Minor Changes

- A merge is the release: the `changeset` step asks a branch to carry its new version (`changeset version`: `package.json` and `CHANGELOG.md`) and refuses a changeset left unversioned, so `release-npm.yml` publishes on the merge with no "Version Packages" pull request. What a repository changes: version each change in its branch, e.g. `pnpm changeset && pnpm changeset version`.
  
  The guard-pr hook checks the ship record of the folder the command runs in (its `cd`, or the session's folder), so a push from a worktree is no longer refused for the main checkout's record.

## 0.13.0

### Minor Changes

- e3b1d48: New opt-in setting `steps.configure.criteria-ran.settings.boundaryOnly` (default `false`): when `true`, `criteria-ran` fails a unit test that names an acceptance criterion id, so a criterion is guarded at the public boundary (an e2e, API, CLI or consumer test). The kinds marked unit are `web test (vitest)` and `unit test (vitest)`; a kind of `criteria.json` joins them with `"unit": true`. `criteria-ran` now also reads the kinds of `criteria.json`. A repository adopts it by setting `boundaryOnly: true` and moving each id from its unit tests to a boundary test, or out of the spec.
- 51adc25: The e2e preset records a video and a screenshot of every test in CI, and gate.yml keeps the Playwright output folder `e2e/test-results` as the artifact `proof-media` when the gate passes. A repository whose Playwright config is not in `e2e/` must set `outputDir` there.
- 51adc25: New `suwgate ship`: on a clean tree it runs the quick gate and the e2e tests whose files changed on the branch, then records the tree. New hooks `suwgate hook pre-push` (git, add `.githooks/pre-push` running it) and `suwgate hook guard-pr` (Claude Code PreToolUse for Bash) refuse a push or a pull request whose tree has no ship record; guard-pr also refuses `--no-verify`. A repository adopts it with `.githooks/pre-push` and a PreToolUse entry for Bash in `.claude/settings.json`; a person without the agent plugin runs `suwgate ship` before pushing. `settings.hooks.prCommands` lists more commands guard-pr refuses.

## 0.12.1

### Patch Changes

- 68bf584: `openapi-versions` says to reference `Microsoft.AspNetCore.OpenApi` from the server's project as well as pin it: a pin no project references fails `unused-nuget-versions`.

## 0.12.0

### Minor Changes

- 5222c96: Add `suwgate dev api-types` and `suwgate dev slow-tests`. `api-types` regenerates the API contract and the web app's types with the same discovery the `api-contract` step uses, and the step now says "regenerate them (suwgate dev api-types)". `slow-tests` reports the slowest .NET tests. A repository can delete `scripts/.internal/api-types.sh` and `scripts/.internal/slow-tests.sh` and point its recipes at `suwgate dev api-types` and `suwgate dev slow-tests`; a repository that keeps its own `just api-types` recipe keeps working.

## 0.11.0

### Minor Changes

- 7633a51: New guard `openapi-versions` (profile `dotnet`): when `Directory.Packages.props` pins `Microsoft.Extensions.ApiDescription.Server`, it pins `Microsoft.AspNetCore.OpenApi` at the same version. The tool loads the server's OpenAPI library to write the contract at build, and fails on a `Microsoft.OpenApi` mismatch when the library comes in through a package (Suwbackkit.Server) at another release. A repository adds `<PackageVersion Include="Microsoft.AspNetCore.OpenApi" Version="<the tool's version>" />` beside the tool; transitive pinning makes it win, and an update moves both.

## 0.10.0

### Minor Changes

- ec47b62: `suwgate dev sibling`: the Docker images of a sibling repository checked out next to this one, rebuilt from its checkout whenever
  they are not what it holds now (an image is missing, it was built from another commit, it was rebuilt or pulled since, or the
  checkout has uncommitted changes), so a repository never runs an old image of a sibling again.
  
  - `suwgate dev sibling <name> image` makes the images current; `up` also starts them with the repository's compose file and waits
    until the health address answers; `rebuild` builds whatever the state; `down` stops them, the data stays; `status` says what
    runs and whether the images are current; `suwgate dev sibling` lists the siblings. The state lives in
    `.artifacts/dev/siblings/<name>.json`.
  - Configure a sibling in `suwgate.yml` under `dev.siblings.<name>`: `images` (required), and `checkout` (default `../<name>`),
    `build` (default `docker compose build`, run in the checkout), `compose` (a compose file of this repository) and `health`.
  - What a repository can delete: its own scripts that rebuild or start a sibling's images (in suwchatbot the image part of
    `scripts/.internal/suwagcms.sh`, its `build-labels.yaml` and the `up`, `rebuild`, `down` and `status` recipes, which become
    `@suwgate dev sibling suwagcms <command>`), and the plain image runs of a sibling in the others, which now get rebuilt too.

## 0.9.0

### Minor Changes

- 4058837: The shared rules for agents: suwgate ships `AGENTS.shared.md`, `suwgate agents-shared` writes it into the repository root, and the new `agents-shared` guard fails while the copy differs from the shipped one or `AGENTS.md` lacks the line `Read @AGENTS.shared.md first: the rules every repository of the stack shares. This file adds this repository's own and wins where it says otherwise.` A repository must run `suwgate agents-shared`, add that line to `AGENTS.md`, and delete from `AGENTS.md` what the shared file now says.

## 0.8.0

### Minor Changes

- b952623: CI that runs once per tree, and one smoke test for every stack.
  
  - `suwgate dev smoke --ci` builds and starts the whole compose stack as its own project `<dev.name>-ci` with the image tag `ci`,
    moves every published port to a free loopback port (an override generated from `docker compose config`), smoke-tests the port
    that stands for `dev.ports.stack`, prints the logs on failure and always removes the project with its volumes, also when the job
    is cancelled. A repository deletes its `compose.ci.yaml`.
  - The `database-up` step starts the database in CI as well (it used to leave it to the workflow), through `suwgate dev db up`
    whenever `suwgate.yml` has a `dev` section, so the compose database and `dev.database.up` start the same way everywhere.
  - `gate.yml` (pin the new commit): a `proof` job skips the gate on a push whose tree already passed (a green `ci/tree` commit status
    that a `stamp` job writes after every green run), PR runs cancel their superseded predecessors (no caller `concurrency` needed),
    `smoke: true` runs the stack smoke test, `browser: chromium` replaces the two browser inputs, and the runner, the command, .NET,
    oasdiff and the database come from the repository. What a caller changes: grant the gate job `statuses: write` and
    `pull-requests: read` next to `contents: read` (without them the workflow does not start), drop `runs-on`, `command`, `dotnet`,
    `oasdiff`, `database`, `database-command` and the browser commands, and replace its own `build` job by `smoke: true` (and
    `smoke-env` for variables the stack needs). The old inputs still work in this release and go in the next minor one.

## 0.7.0

### Minor Changes

- 7e95e4f: - `test-timing` also finds `TimeProvider.System` in a test (the real clock: hand the code a `FakeTimeProvider`) and a
    `TimeSpan.From…` or `new TimeSpan(…)` handed to a constructor that gets no `TimeProvider` (a real-time interval). A ceiling
    against a hang stays allowed: `new CancellationTokenSource(<delay>)`, `CancelAfter`, `WaitAsync(<TimeSpan>)` and now, said
    explicitly, an `HttpClient`'s `Timeout`. A repository may get new findings; fix them with a `FakeTimeProvider`.
  - `suwgate dev server` and `suwgate dev tmux` find the server project themselves when `dev.server.project` is not set: the one
    `.csproj` on `Sdk="Microsoft.NET.Sdk.Web"` in `directories.dotnet`, or in the repository. With none or several they stop and name
    the candidates. `directories.dotnet` alone no longer names the server project: a repository that relied on it either has its one
    web project there (nothing to do) or sets `dev.server.project`.
  - `suwgate dev logs` without a log names the repository's own recipes that start the stack and the server (`just tmux-dev start`,
    `just server`) instead of the CLI commands.
  - The .NET guards honour `message` and `once` on an exception, as the repository guards do, from `Suwgate.Architecture` 0.4.0:
    `suwgate.yml` no longer refuses them on an `architecture/*` or `database/*` exception, and the report asks to delete a one-time
    exception of a .NET guard once master has it. Take `Suwgate.Architecture` and `Suwgate.Database` 0.4.0 with this version: an
    older package ignores `message` and excepts every finding of the target.

## 0.6.0

### Minor Changes

- 3bb37d8: The reusable workflows `gate.yml`, `release-npm.yml` and `release-nuget.yml` take the input `runs-on` (default `ubuntu-24.04`, as
  before) for all their jobs, so a private repository can move its CI onto self-hosted runners while the account's included Actions
  minutes are used up: pass `runs-on: ${{ vars.CI_RUNNER || 'ubuntu-24.04' }}`. `gate.yml` runs on a self-hosted Linux runner that is
  not Ubuntu and has no sudo: gitleaks, shellcheck and oasdiff go into the runner's temp folder instead of `/usr/local/bin`, and the
  new input `browser-deps-command` installs the browser's system packages on GitHub-hosted runners only.
  
  What a repository changes: nothing to keep its CI as it is. To use the fallback, split
  `browser-install-command: pnpm exec playwright install --with-deps chromium` into
  `browser-install-command: pnpm exec playwright install chromium` and `browser-deps-command: pnpm exec playwright install-deps chromium`,
  and pass `runs-on`. The switch that sets the repository variable `CI_RUNNER` from the account's billing usage, its systemd units and
  the setup of the runners are in `ci/self-hosted/` of the suwgate repository (`just ci-runner-switch`).

## 0.5.2

### Patch Changes

- b337c30: `dev checkout-env` hashes the repository's git directory together with the worktree's directory name, so worktrees with the
  same name in two repositories (say `suwgate-0.5` in the template, suwstockdrill and alfusion) no longer get the same e2e
  ports and test database names and collide when they run at the same time; one worktree still gets the same values on every
  run. Existing worktrees get new ports and database names once: their old `<database>_test_<suffix>` and
  `<database>_e2e_<suffix>` databases are no longer used and can be dropped.
  
  `test-timing` lets through the `timeout` option of a Vitest wait for an event (`vi.waitFor`, `vi.waitUntil`, `expect.poll`,
  Testing Library's `waitFor`, `findBy*` and `findAllBy*`): like `CancelAfter` and `WaitAsync(TimeSpan)` in C#, it is a ceiling
  against a hang, not a speed promise. A test's own limit (`timeout:` in the options of `it`, `test` or `describe`,
  `test.setTimeout`) is still a finding.

## 0.5.1

### Patch Changes

- 841e793: `suwgate step dotnet-test -- --filter-class "*Notes*"` no longer fails in a repository with more than one test project: with
  arguments, a test project the filter misses no longer fails the step (`--ignore-exit-code 8` for each test project), and the step
  still fails when no test of the whole run ran, by xUnit's reports. Without arguments the step stays strict for each test project.
- 74e583b: `dotnet-test` no longer loses an xUnit report at random in a repository with more than one test project. xUnit named each report
  after the moment its test project started, so two projects that `dotnet test` started together could write the same file, one
  overwriting the other, and `criteria-ran` and the count of tests run then took passing tests for tests that never ran. Each test
  project now writes its own report, `<project>.<target framework>.xunit.xml`: the step passes `--report-xunit-xml-filename` to each
  project through `TestingPlatformCommandLineArguments`, set by a targets file it hands to `dotnet test` as
  `-p:CustomAfterMicrosoftCommonTargets`, so a repository that sets `CustomAfterMicrosoftCommonTargets` itself loses its value in
  this step.

## 0.5.0

### Minor Changes

- 845ac3c: Two new repository guards, moved here from the apps' own gates:
  
  - `test-timing` (`dotnet`, `web`, `library`): no test measures, sleeps on, waits for or limits real time; tests drive a fake
    clock. It replaces `TestTimingTests.cs` of suwagcms and suwchatbot. A ceiling against a hang
    (`CancelAfter`, `new CancellationTokenSource(<delay>)`, `WaitAsync(<TimeSpan>)`) is allowed.
  - `human-docs` (every profile): `README.md`, `docs/development.md` and the README of a profile's directory never tell a
    person to run a script meant for agents (`scripts/.internal/`, `<name>.Gate/scripts/`); people run `just` recipes. It
    replaces alfusion's `HumanDocsTests.cs`.
  
  What a repository must change when it upgrades: delete its own copies of these tests, then fix what the guards find (each
  message states the fix), or give a finding an exception with its reason in `suwgate.yml`, such as an e2e setup script that
  polls until the server answers, where the copies had a list of spared files.

## 0.4.0

### Minor Changes

- a1bdd1b: `suwgate.yml` accepts `settings: architecture/no-escape-hatches: nullForgivingInTests: true`, the setting of Suwgate.Architecture 0.3.0 that allows the null-forgiving `!` in the sources of test projects, for repositories whose AGENTS.md allows it there; the per-file exceptions for it can go.
- e9dbdb7: - `suwgate step <id> [--only] [--verbose] [-- <args>]` runs one step with the steps it needs (or alone with `--only`), with the
    report and exit code of `suwgate check`; arguments after `--` go to the step's tool (`unit-tests`, `stories`: Vitest; `e2e`,
    `visual`, `consumer-app`: Playwright; `dotnet-test`: xUnit v3 on Microsoft.Testing.Platform), every other step refuses them.
    `suwgate step` alone lists the steps. It is not a gate pass for the Stop hook; a step named on the command line runs even when
    `steps.skip` leaves it out of the gate; `dotnet-test` asks the .NET guards' evidence only without arguments.
  - `steps.configure.<step>`: `limitSeconds`, `after`, `env`, `unset` (globs, without regard to case) and `settings`, checked by the
    step's own schema; top-level `env` and `unset` for every step. Settings: `e2e.before` (commands before Playwright),
    `dotnet-test.excludeTraits` (tests outside the gate, `--filter-not-trait`; `criteria-ran` names a criterion only they name),
    `api-contract.contract` (where the contract is), `api-version.breaking: never`.
  - `dev.database.up` and `dev.database.psql`: a database that is not a compose service; `suwgate dev db up|psql`, the
    `database-up` and `e2e` steps run them. `gate.yml` takes `database-command`.
  - Exceptions take `message` (only the target's findings whose message contains it) and `once: true` (a one-time exception: holds on
    the branch that adds it, excepts nothing and is never stale once master has it). YAML anchors may be used up to 10 000 times.
  - `--verbose` prints the whole output of a failed step.
  - `e2eTests()` keeps the app's `reporter` and adds the JSON report the `e2e` step reads; the step no longer passes `--reporter`.
  
  What a repository must change: an `e2e/playwright.config.ts` whose reporter is set outside `e2eTests()` moves it inside, or the
  `e2e` step finds no report. A repository with its own e2e script, contract check or database wrapper can replace it with the
  knobs above (README: "Run one step", "Configure a step of the profiles").

### Patch Changes

- e9dbdb7: Fixes found while moving eight repositories onto suwgate:
  
  - `comments-hash` reads no comment inside a YAML block scalar (`|`, `>`), and takes just recipe parameters with defaults
    (`logs service="":`) and `mod <name> '<path>'` as the line a recipe comment describes.
  - `no-raw-colors` leaves HTML entities (`&#106;`) alone.
  - `just-modules` accepts `mod <name> '<path>'`, a file or a folder with `mod.just`, `justfile` or `.justfile`.
  - `appsettings-bound` reads `BindConfiguration(XOptions.Section)` and `GetSection(...)` through a `const string`.
  - `image-pins` leaves a Helm template image (`{{ … }}`) to the deployment.
  - `scripts-called` counts only the commands of `suwgate.yml` (`steps.add` run, `steps.configure`, `env`, `dev`), not its
    exceptions and reasons, and counts a Claude Code plugin's `hooks/hooks.json` as a caller.
  - The knip preset ignores `prettier` as a step's tool and no longer earns "Remove from ignore" for the generated API types.
  - `app()` of the ESLint preset gives the import resolver the first project only, so it no longer prints "Multiple projects found".
- 959fcd2: `suwgate dev logs` shows the trace of an ASP.NET Core log line again: the JSON console formatter writes `TraceId` in `Scopes`, not at the
  top of the line, so no line of a real server showed `trace=`. Nothing changes for a repository.

## 0.3.0

### Minor Changes

- 3d80b32: - `criteria-ran` (every repository, after the test steps): an acceptance criterion of a living spec that a test names must have
    a test naming it that ran and passed in this gate run, by the reports of xUnit (`--report-xunit-xml`), Vitest and Playwright
    (JSON). `visual` and `consumer-app` now write Playwright's JSON report as well, and fail when 0 tests ran.
  - `suwbackkit-wiring` (dotnet): a web server that references `Suwbackkit.Server` calls `AddServerDefaults` and `MapServerDefaults`.
  - `suwfrontkit-wiring` (web, library): an app that depends on `@maniumek/suwfrontkit` loads `@maniumek/suwfrontkit/theme.css` from
    its main module or a stylesheet that module imports.
  
  What a repository must change: un-skip, or make pass, every test that names a criterion; a skipped test step leaves its criteria
  out of the check. Wire the kits where the new guards say so.
- 35efd25: The gate proves that a check ran, from what the tool reports, instead of trusting that a file or a line of text is there:
  
  - `dotnet-test` sets `SUWGATE_EVIDENCE` to a fresh folder of the run and fails unless every .NET guard of the profiles ran
    (`SuwgateGuards.VerifyAll` of Suwgate.Architecture 0.2.0, or `Guards.Verify`), so a deleted or skipped guard test fails the gate.
    It also runs `dotnet test --zero-tests-policy strict --report-xunit-xml` and fails when no test ran.
  - `guards.skip` in `suwgate.yml` turns one whole guard off with a reason: a repository guard, or a .NET guard. The CLI knows the
    .NET guard ids and validates the entries; `settings` take `database/migration-script-names: { directory }`.
  - `unit-tests`, `stories` and `e2e` fail when Vitest or Playwright ran 0 tests (their JSON reports).
  - `typecheck` reads `tsc --showConfig` of every tsconfig and fails when a strict option of the preset is off; `lint` reads
    `eslint --print-config` of a source file and fails unless `suwgate/no-comments` and `boundaries/dependencies` are errors.
  
  What a repository must change: on the `dotnet` profile, reference Suwgate.Architecture 0.2.0 and replace the per-guard tests with
  one `SuwgateGuards.VerifyAll` test (or keep `Guards.Verify` for every guard), skip the guards that do not apply in `guards.skip`
  with a reason; give every test step at least one test that runs, or skip the step with a reason; a library's ESLint config needs
  `boundaries/dependencies` at error for its `src/` files.

## 0.2.0

### Minor Changes

- f2c98df: - `docs-paths` takes `skip`, globs of documents it does not read at all (`docs-paths: { skip: [docs/notes/**] }`).
  - `app()` of `@maniumek/suwgate/eslint` takes `sharedImports`, the edges allowed between shared folders
    (`sharedImports: [["design", "api"]]`); every other import between shared folders still fails.
- f2c98df: New guard `config-contents`: the config files suwgate relies on must say what it needs (README, "What the config files must say"):
  an exact `sdk.version`, a `sdk.rollForward` short of a major and `test.runner` `Microsoft.Testing.Platform` in `global.json`;
  `max_line_length = 140` for C# and the MSBuild files in `.editorconfig`, and no `.csharpierrc*` (delete `.csharpierrc.json`: CSharpier
  reads the width from `.editorconfig`, and a `.csharpierrc` would win over it); `ManagePackageVersionsCentrally` in
  `Directory.Packages.props`; the suwgate presets in the tsconfig, ESLint, Prettier, knip, Vitest and Playwright configs; an exact
  `@maniumek/suwgate` version; no `minimumReleaseAge: 0`; the schema in `yaml.schemas`; and a CI job that calls
  `Manomenu/suwgate/.github/workflows/gate.yml` pinned by its full commit sha. A repository fixes each finding as its message says, or
  adds an exception with the reason.
- f2c98df: The `e2e` step works for a real app: with a `dev` section in `suwgate.yml` it applies `suwgate dev checkout-env`, starts the
  database (`suwgate dev db up`), drops and creates the checkout's empty `E2E_DATABASE`, then runs Playwright, whose `webServer`
  starts and stops the server and the web app. A repository deletes its own fresh-database step, its `skip: e2e` and its
  `scripts/.internal/e2e.sh`.
- f2c98df: `required-files` asks the `dotnet` profile for `Directory.Build.rsp` (`-nodeReuse:false`) and for exactly one `*.slnx` in its
  directory. A repository without them adds them (`dotnet new sln --format slnx`, or `dotnet sln migrate` for an old `.sln`).

### Patch Changes

- f2c98df: Fixes found while moving the template, suwbackkit and alfusion onto suwgate:
  
  - `dotnet-test --quick` finds a gate project that references the guards with `<PackageReference Update="Suwgate.Architecture" />`.
  - `docs-paths` reads a .NET guard id such as `architecture/layers` as a guard, not as a missing path.
  - `repository-layout` reads the map only from the section `## The map` of `docs/architecture.md`, and asks for that section when it
    is missing.
  - The .NET steps (`dotnet-build`, `dotnet-format`, `dotnet-test`, `api-contract`) set `MSBUILDDISABLENODEREUSE=1` and
    `DOTNET_CLI_USE_MSBUILD_SERVER=0`, so no idle MSBuild worker or build server stays behind.
  - `dotnet-test` runs under `suwgate dev checkout-env` when `suwgate.yml` has a `dev` section, so two worktrees never share a test
    database.
  - `no-raw-colors` leaves the tests out (`*.test.*`, `*.spec.*`, `*.e2e.*`).
  - `comments-eslint` leaves out the web app's generated `src/api/openapi.d.ts`, which the `api-contract` step checks: its exception
    in `suwgate.yml` can go.
- ae45c63: `quick.limitSeconds` in `suwgate.yml` sets the budget of `suwgate check --quick` for the repository (default 20 seconds);
  `SUWGATE_QUICK_LIMIT` on a machine still overrides it.
- e4af576: The guard `forbidden-names` refuses `base` only in the name of a folder or project, no longer in a file's: a file is named after the
  type it holds, and `architecture/forbidden-type-names` allows Base in a type's name (`KnowledgeBaseView.cs`), as it forbids it only as
  a namespace segment.

## 0.1.1

### Patch Changes

- a6a38e2: The `unit-tests` step runs only the Vitest project `unit` also when the config builds it with `unitTests()` of the preset
  (it ran every project, the stories in Chromium among them). `suwgate hook guard-edit` protects `knip.config.ts` and
  `prettier.config.js`, the files the knip and Prettier presets are extended in.
  The guard `required-files` accepts `prettier.config.js` in place of `.prettierrc.json`, as the README says for a Prettier
  config with a plugin.

## 0.1.0

### Minor Changes

- 79cf8f1: The comment guards: `comments-hash`, `comments-css`, `comments-json`, `comments-markup`, `comments-sql`, `comments-csharp`,
  `comments-eslint` and `no-in-place-switches` refuse every comment but the tool directives of AGENTS.md, "No comments", and every
  in-place switch (`@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `#pragma warning disable`). `@maniumek/suwgate/eslint` exports the
  rule `no-comments` (as the plugin `suwgate`), `strict()` (the strict and stylistic type-checked sets, `suwgate/no-comments`, no
  inline configuration) and `app()` (also the feature boundaries of `src/` and the browser-storage ban), so a repository drops its own
  copy of the rule. A repository that switches over: extend `strict()` or `app({ features, shared, storage })` in `eslint.config.js`,
  delete its local `no-comments` rule, its `eslint-disable` allowance and the comment tests of its own gate, and install the peer
  dependencies it lints with (eslint, @eslint/js, typescript-eslint, eslint-plugin-boundaries, eslint-import-resolver-typescript).
- 8e61d15: Two guards of the profile `database`: `migrations-unchanged` (a migration script that exists on master is not changed or deleted;
  the setting `folders` replaces the default `Database/Migrations/up/`) and `connection-host` (no connection string says `Host=` followed by the host's name; write `Host=127.0.0.1`).
- ada6ada: Three guards for the `dotnet` profile: `banned-nuget-packages` (no MediatR, AutoMapper, Mapster, Scrutor, Moq, NSubstitute,
  FakeItEasy, FluentAssertions, Newtonsoft.Json or EF Core, more through `settings.banned-nuget-packages.packages`),
  `unused-nuget-versions` (every version of `Directory.Packages.props` is referenced) and `appsettings-bound` (every section of
  `appsettings*.json` is read by `BindConfiguration`, `GetSection` or `GetRequiredSection`).
- d361d1d: The first suwgate CLI: `suwgate check [--quick] [--verbose]` reads and validates `suwgate.yml` (profiles, directories, steps to add
  or skip, exceptions from the guards, each with its reason), runs the steps of the profiles `web`, `library`, `dotnet` and
  `database` in parallel with the repository guards, and reports PASS or FAIL with times and the number of exceptions.
  `suwgate hook guard-edit` and `suwgate hook stop` are the Claude Code hooks. The first guard is `required-files`.
- c5cb645: The steps of the profiles replace the check scripts of the template and of suwfrontkit: `pnpm-install`, `typecheck` over every
  `tsconfig*.json` but the build one, `unit-tests` of the Vitest project `unit`, `stories`, `consumer-app`, `visual`, `e2e`,
  `database-up`, `compose`, `criteria` (pinned `vdoc.py`, default kinds of guardrail per profile, more in a root `criteria.json`),
  and the contract steps `api-contract`, `api-version` and `contract-pins`, which pass when a repository has no `contract/openapi.json`.
  `dotnet-test --quick` runs only the test projects of the .NET guards. `attw` leaves out CSS and JSON entry points and runs after
  `publint`, so the two never pack at once. The new guard `criteria-kinds` asks for a docs row of each kind `criteria.json` adds.
  Presets an application extends in one line: `@maniumek/suwgate/prettier`, `/tsconfig/strict`, `/tsconfig/browser`, `/tsconfig/node`,
  `/knip`, `/vitest` and `/playwright`. A step's `run` may return `{ skip: reason }`, and a run with nothing to check passes
  before its tools are looked for. What a repository changes: its `criteria.json` moves to the root and keeps only its own kinds;
  its scripts check.sh, criteria.sh, api-types.sh --check, api-diff.sh, contracts.sh, package.sh and visual.sh leave the gate.
- 7505315: The repository guards of the template and suwfrontkit move into the CLI: `agents-file`, `docs-paths`, `forbidden-names`,
  `repository-layout`, `scripts-called`, `scripts-help` (full gate only), `just-modules`, `image-pins`, `compose-ports`,
  `vscode-settings`, `banned-npm-packages`, `no-raw-colors`, and two new ones: `dependency-direction` (a library never depends at
  runtime on an application; `settings.dependency-direction.forbidden` rules packages out of any repository) and `hooks` (the Claude
  Code hooks and the git hook are wired). `required-files` now also asks for `suwgate.yml`, `criteria.json`, the VS Code settings and,
  with `dotnet`, `layers.json`, and says what each missing file is for.
  
  `suwgate hook guard-edit` guards only its own project and protects the gate files of the repository's profiles; `settings.hooks`
  adds a repository's own gate files (`protected`), generated files with their command (`generated`), recorded tests
  (`recordings`) and migration scripts (`migrations`). The new `suwgate hook pre-commit` runs gitleaks on the staged changes, then the
  quick gate.
  
  What a repository changes: its `.githooks/pre-commit` becomes `exec <suwgate> hook pre-commit`; a file the new guards report
  is fixed, or gets an exception with its reason.
- abfafda: `suwgate dev db|logs|smoke|server|tmux|checkout-env`: the template's dev scripts as commands, configured by a new `dev` section of
  `suwgate.yml` (the app's `name`, `portOffset` or `ports`, the compose file and services, the database, the server project, the smoke
  checks); paths come from `directories`. See docs/dev.md. A repository that adds `dev:` to `suwgate.yml` needs nothing else; the
  section is new, so no existing `suwgate.yml` changes.
