---
type: Issue
title: The Docker harness writes one report per run and covers the editor mods
description: The Docker harness writes one pass or fail report per run, keeps going past independent failures, and gains an editor mode.
status: open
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

- Whether a failed check that later checks depend on skips them with a "skipped" line or stops the mode.
- The editor mode's checks beyond the Save button, once issue 0059's Edit button lands.

### Decision

- 2026-12-21 (owner) keep the Docker harness and give it one pass/fail report and an `editor` mode; not taken: an evaluation framework, a new test framework.

### Acceptance

- A1: A run of any mode writes `report.md` with one line per check and ends with a line counting passed and failed checks.
- A2: A run with two independent failures reports both.
- A3: The `editor` mode installs the editor mods from a scratch app home, saves a typed change to a file, and its report passes.
- A4: `herdr-app check` passes on every installed mod, or its failure is a line of the report.
