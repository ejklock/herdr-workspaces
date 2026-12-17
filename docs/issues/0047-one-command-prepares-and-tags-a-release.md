---
type: Issue
title: One command prepares and tags a release
description: One command bumps the version, opens the release pull request, and after the merge tags it; npm 2FA approval stays with the owner.
status: open
timestamp: 2026-12-17T20:30:17Z
---

## 0047. One command prepares and tags a release

## What / Why

A release today is five manual steps (README "Release"): set `version` in `package.json`, run `npm install --package-lock-only`, open and merge a pull request, tag the merge commit `vX.Y.Z`, push the tag; then the owner approves the staged npm version with 2FA. The owner (2026-12-17): "criar cli nele pra gerar as releases com build no npm". One command should do the mechanical steps and stop where a person must act.

### Scope

- `npm run release -- X.Y.Z` (a script in `bin/`) refuses unless the tree is clean, on `main`, in sync with `origin/main`, and `X.Y.Z` is a valid version above the current one with no existing `vX.Y.Z` tag.
- It sets the version in `package.json` and the lockfile, runs the tests, commits on a `chore/<initials>-release-X.Y.Z` branch, pushes it and opens the pull request.
- A second call, `npm run release -- X.Y.Z --tag`, after the merge, tags the merge commit on `main` and pushes the tag, which starts `.github/workflows/release.yml`.
- The npm 2FA approval stays with the owner; the command prints the `npm stage approve` line and the workflow run link.
- Not yet specified: whether it waits for the workflow and reports its jobs; a `--dry-run`.

### Decision

- 2026-12-17 owner: releases get a command in this repository. Not taken: keeping the manual steps in the README.

### Acceptance

- A1: In a scratch clone with a fake remote, `npm run release -- 0.2.0` leaves a pushed `chore/…-release-0.2.0` branch whose only change is the version in `package.json` and `package-lock.json`.
- A2: It refuses, naming the reason and changing nothing, on a dirty tree, another branch, a branch behind its remote, a version not above the current one, and an existing tag.
- A3: `--tag` refuses unless `main` holds a commit whose `package.json` version is `X.Y.Z`, then pushes `vX.Y.Z` on it.

### Plan

- S1: the release command with its refusals and tests | files: bin/release, bin/release.test.js, package.json, README.md | after: none
