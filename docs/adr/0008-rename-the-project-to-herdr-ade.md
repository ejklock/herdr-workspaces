---
type: ADR
title: Rename the project to Herdr ADE
description: "Agentic development environment for the Herdr app: rename the project, its npm package and its gallery card to Herdr ADE."
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-16T23:03:42Z
---

# 0008. Rename the project to Herdr ADE

## Context

The project began as a workspace switcher and became a toolset for the Herdr app: workspaces across machines, an editor with file tree, git changes and diff, project search and replace, and a chat beside running agents (issue 0038). Its name, `herdr-workspaces` (repository `ejklock/herdr-workspaces`, npm `@ejklock/herdr-workspaces` per ADR 0007, gallery card "Workspaces"), names one of those tools and collides with `madtocc/herdr-workspaces` (22 stars, another product, already in the awesome-herdr list). On 2026-12-16 a survey of herdr.dev's gallery (https://herdr.dev/gallery/, 714 layouts) found ours at 0 stars, 705th by stars; the starred pure-Herdr packages open with one pitch line and an image. The owner asked to make the project attractive ("faça tudo que for necessário pra deixar ele atrativo, viral") and to rename it as the toolset it is ("aqui é um conjunto de ferramentas, não só workspaces"). A name is costly to reverse: the npm name is permanent once published, the gallery card and links follow the repository, and every README and install line names it.

## Decision

We will name the project **Herdr ADE** (an agentic development environment for the Herdr app): repository `ejklock/herdr-ade`, npm package `@ejklock/herdr-ade` (published as ADR 0007 describes, which this replaces for the name), gallery card "Herdr ADE". The workspace switcher keeps its name as one of the tools (`layouts/Workspaces.json`, the `workspaces` mod), and the installers keep the internal marker text `herdr-workspaces`, so a copy installed under the old name is still recognized as ours. `@ejklock/herdr-workspaces` gets one last version whose install prints the new name, then `npm deprecate` pointing to `@ejklock/herdr-ade`; GitHub redirects the old repository URL.

Rejected: Herdr Studio. Clear to anyone ("an IDE"), but it reads as another VS Code and says nothing of agents; a "Herdr Studio" card (1 star) and three repositories already use it.

Rejected: keeping `herdr-workspaces` and changing only the presentation. Free, but the name keeps colliding and keeps saying "only workspaces".

Rejected: a second repository for the toolset beside `herdr-workspaces`. ADR 0003 keeps one repository.

## Consequences

**Easier / gained:**
- The name says what the package is for (agents) and stops colliding with `madtocc/herdr-workspaces`.
- One pitch covers every tool.

**Harder / accepted trade-offs:**
- "ADE" needs the card's first sentence to explain it.
- A "Herdr ADE" gallery card (FadhelHaidar, 0 stars) and three repositories named `herdr-ade` (0 stars each) already exist.
- Two npm packages exist for a while; the old one only points to the new one.

**Follow-ups:**
- Issue 0039: the rename and the presentation.

## Verification

**Implementation impact:** `package.json`, `package-lock.json`, `bin/herdr-workspaces.js` and its test, `bin/install` usage text, README, RECIPE.md, CLAUDE.md, `.github/workflows/release.yml`, `plugins/editor/README.md`, the repository's name, description and topics on GitHub, npm.

**Verification criteria:** `npm view @ejklock/herdr-ade name` answers; `npm view @ejklock/herdr-workspaces deprecated` names `@ejklock/herdr-ade`; `gh repo view ejklock/herdr-workspaces --json name` answers `herdr-ade`; the herdr.dev gallery shows the card "Herdr ADE" by ejklock; a home installed by `@ejklock/herdr-workspaces` is updated by `npx @ejklock/herdr-ade <home>` without a refusal.
