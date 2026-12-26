---
type: Issue
title: An orphaned browser leaves no profile behind
description: Without setsid and perl the watchdog removed an orphaned browser's profile once, and a last write of the runner kept the folder.
status: closed
timestamp: 2026-12-26T04:51:29Z
---

## 0091. An orphaned browser leaves no profile behind

On a machine with neither `setsid` nor `perl`, a headless browser whose pane is gone could leave its scratch profile behind. The watchdog beside the browser killed it and removed the folder once, while what was left of the runner still wrote `code.tmp` there; a write that fell inside the removal kept the folder. It showed as a heavy test that failed once in CI. The other two places that stop a browser already remove the folder again while it is there.

### Scope

- In: the removal the watchdog makes for a browser with no process group of its own.
- Out: the removal before the kill, for a browser with a group on such a machine: the kill takes the watchdog too, so nothing is left to try again. The next start's sweep removes what stays.

### Acceptance

- A1: an orphaned browser with no process group leaves no profile, even when its runner writes a last file during the removal.

### Plan

- S1: the watchdog removes the profile again while it is there | files: src/plugins/browser/ | after: none | proof: `npm run test:heavy --workspace src/plugins/browser` passes, with "leaves no profile of an ungrouped orphaned browser whose runner writes a last file during the removal", which fails without the change
