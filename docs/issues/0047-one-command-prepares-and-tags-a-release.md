---
type: Issue
title: One command prepares and tags a release
description: One command bumps the version, opens the release pull request, and after the merge tags it; npm 2FA approval stays with the owner.
status: closed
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
- 2026-12-17 session: the command is `bin/release.js` with Node built-ins only; the bump uses `npm version X.Y.Z --no-git-tag-version`, which changes only the root `package.json` and `package-lock.json` (proved on this repository's manifests). Not taken: editing the JSON by hand; the `semver` package.
- 2026-12-17 session: prepare refuses unless local `main` equals `origin/main` exactly (ahead as well as behind), so the release branch holds only the version change; `--tag` fetches `main` before it looks for the first commit at X.Y.Z along the first-parent history; a version is `0|[1-9][0-9]*` in each part, so `01.2.0` is refused.
- 2026-12-17 session: a failure after the release branch exists resets and cleans the tree, returns to `main` and deletes the local branch; the tree was clean before, so nothing else is lost.

### Acceptance

- A1: In a scratch clone with a fake remote, `npm run release -- 0.2.0` leaves a pushed `chore/…-release-0.2.0` branch whose only change is the version in `package.json` and `package-lock.json`.
- A2: It refuses, naming the reason and changing nothing, on a dirty tree, another branch, a branch behind its remote, a version not above the current one, and an existing tag.
- A3: `--tag` refuses unless `main` holds a commit whose `package.json` version is `X.Y.Z`, then pushes `vX.Y.Z` on it.

### Plan

- S1: the release command with its refusals and tests | files: bin/release, bin/release.test.js, package.json, README.md | after: none
