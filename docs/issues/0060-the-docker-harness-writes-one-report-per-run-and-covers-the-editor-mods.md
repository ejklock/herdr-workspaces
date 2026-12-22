---
type: Issue
title: The Docker harness writes one report per run and covers the editor mods
description: The Docker harness writes one pass or fail report per run, keeps going past independent failures, and gains an editor mode.
status: closed
timestamp: 2026-12-21T12:34:34Z
---

## 0060. The Docker harness writes one report per run and covers the editor mods

The chat's Docker harness (`test/agents/run.sh`) runs one report per run with every check's result, and a new mode installs the editor mods from a scratch app home and drives them, so the end-of-feature run covers every mod the repository ships.

### Scope


- One report per run: each check's name, pass or fail, the failure message and the screenshot it took, written to `$AGENTS_OUT/report.md` and summed up in the last line of the run's output. Today a mode stops at the first failure, and the `herdr` mode prints no status on failure (the `sidebar` mode does).
- A run keeps going after a failed check when the next check does not depend on it, so one run shows every failure.
- A new `editor` mode: install the editor mods with `bin/install` into a scratch `HERDR_APP_HOME`, open a file in the editor pane, type, save with `cmd-s` and with the Save button, and open the changes list. Today the `herdr` mode installs `--without editor`, so no mode covers the editor mods.
- `herdr-app check` runs on every installed mod in each mode that installs mods.
- Out: an evaluation framework (graded scoring of model output): every check here has one right answer. Out: dogtail or another AT-SPI driver, unless a measurement shows the AT-SPI tree exposes the mods' views.

#### Not yet specified

- Nothing open: dependent checks and the editor mode's checks are settled in Decision.

### Decision

- 2026-12-21 (owner) keep the Docker harness and give it one pass/fail report and an `editor` mode; not taken: an evaluation framework, a new test framework.
- 2026-12-21 (owner) a failed check that later checks depend on marks each of them skipped with a "skipped" line naming the check it waits on, and the run goes on with the independent checks; not taken: stopping the mode at the failure, making every check independent.
- 2026-12-21 (owner) the `editor` mode proves, beyond saving with cmd-s and the Save button: the Edit button on a read-only file (no Save until Edit, then the typed change saved to disk), the changes list showing the saved file and a commit from its commit box landing in the scratch repository, and the file tree showing a new file and the search finding a typed text; not taken: Save and cmd-s only.

- 2026-12-21 (session, cheap, from the review of c922b6f, changes requested) S1 round 2: `composer-proof.sh` lost its last line and never calls `report_end`, so every composer run would fail with all checks passed; `report-test.sh` gains a check that every probe `run.sh` dispatches ends with `report_end`, a case for a probe that dies before counting and one for a failure screenshot; the host's `docker build`, `docker run` and the closing `chown` report instead of exiting without a count; `run.sh`'s paste line names the count, not "found every fact". Converted modes that never ran in Docker (all but `herdr`) are a risk for the end-of-feature run, and "Send anyway" failed 2 of 5 `herdr` runs.

- 2026-12-21 (session, cheap, from the review of 319021c, approved) S1 is done: a probe without `report_end` is caught by name, and the closing-block test drives `run.sh`'s real block. Follow-up for S2, which edits `test/agents/**`: when the container dies after the probe wrote `report.md` as root, the host cannot append the failed line, so the run ends non-zero but without a count line (`run.sh:203-211`); write the report to a temp file and move it over, since `$OUT` is the host user's. Also for S2: after S3d2 (4cbf671) the card's button reads "Stopping…" while a stop waits, so `herdr.sh`'s check "Stop still there after the interrupt" no longer matches a button stuck in that state by name.

- 2026-12-21 (owner) a release (v0.1.27) goes out only after the full Docker harness, every mode run one at a time, passes on a fixed commit of local main; then a PR, green CI, the owner's word on the merge, and the publish. The chat migration goes on beside it and stays out of that release. Not taken: a release at once without the harness, only a preview package, waiting for the end of the migration.

- 2026-12-21 (session, cheap, from the review of 3b9087c, approved) S2 is done: each editor check proves its fact on disk, in git or by a drawn change, except the changes-list check, which passes on any row drawn where the list's first row sits (a missed click leaves the Spaces view, whose rows match); its dependent commit check still fails then, so the run cannot go green. It waits for the next change to `editor-proof.sh`: compare the sidebar before and after the click. The Edit check drives a file on a second core, the only case where the product draws Edit (`header.ts` `unlockable`); the brief's "out of scope: remote editing (issue 0059)" meant building it, not driving what 0059 shipped. The editor mods publish no accessibility nodes, so the mode clicks by pixels at 1440x900; labels on the editor's buttons would let it click by name, a change under `src/` left as a suggestion.

- 2026-12-21 (session, cheap, from the release harness on d3b34c8) The image mode failed one check (`png: unbound variable` at `image-proof.sh:421`): S1 moved the fixtures into `make_fixtures`, where `declare -A` makes `COLOR` and `NAME` local, so the path-form checks read unset arrays. Fixed in c0b1771 with `declare -gA`; no other probe declares a shared array inside a function (`bg-proof.sh`'s `seen` is local by intent). The other 20 modes that finished passed with 0 failed checks.

- 2026-12-21 (owner) The full harness passed all 22 modes on d3b34c8 with c0b1771 on top (image re-run: 32 passed, 0 failed). The release branch is that proven tree: d3b34c8 plus the image fix; the chat migration from S3d3 on waits for the next release. Not taken: the whole local main (S3d3 never ran in the harness), and waiting.

### Acceptance

- A1: A run of any mode writes `report.md` with one line per check and ends with a line counting passed and failed checks.
- A2: A run with two independent failures reports both.
- A3: The `editor` mode installs the editor mods from a scratch app home, saves a typed change to a file, and its report passes.
- A4: `herdr-app check` passes on every installed mod, or its failure is a line of the report.

### Plan


- S1 (done, 319021c): every mode of `test/agents/run.sh` writes `$AGENTS_OUT/report.md` (one line per check: name, pass, fail with its message and screenshot path, or skipped with the check it waits on), ends its output with a line counting passed, failed and skipped checks, and goes on past a failed check that the next checks do not depend on; each mode that installs mods runs `herdr-app check` on every installed mod and reports it as a check (A1, A2, A4). Proof: a planted failure in a scratch copy of one probe shows two independent failures and a skipped dependent in one run; the `herdr` mode's report on main. | files: test/agents/** | after: issue 0061 S2 (it edits `test/agents/run.sh`)
- S2 (done, 3b9087c): a new `editor` mode installs the editor mods with `bin/install` into a scratch `HERDR_APP_HOME` and proves in the real app: a typed change saved with cmd-s and with the Save button; a read-only file shows no Save until Edit, then saves; the changes list shows the saved file and a commit from its commit box lands in the scratch repository; the file tree shows a new file; the search finds a typed text (A3). Proof: the mode's report, every check passed. | files: test/agents/** | after: S1
