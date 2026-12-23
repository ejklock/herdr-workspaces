---
type: Issue
title: Rename to Herdr ADE and make its first screen sell it
description: Rename the project to Herdr ADE on GitHub, npm and herdr.dev, and give its README and gallery card a first screen that sells it.
status: open
timestamp: 2026-12-16T23:04:26Z
---

## 0039. Rename to Herdr ADE and make its first screen sell it

## What / Why

The project has 0 GitHub stars and ranks 705th of 714 layouts on herdr.dev's gallery, while packages of the same age and audience have dozens to hundreds (`jankeesvw/herdr-space-folders` 52, `JinJieBeWater/herdr-t3` 212, `stefanoginella/herdr-powertools` 208, checked with `gh repo view` on 2026-12-16). Those open with one pitch line and an image; ours opens with a 170-word paragraph of layout detail, and its name says "workspaces" while it is a toolset. The owner asked to do what it takes to make it attractive and to rename it (ADR 0008: Herdr ADE).

### Scope

- The rename to Herdr ADE in the repository, on GitHub and on npm (ADR 0008).
- A first screen that sells: the README's opening, `RECIPE.md`'s first sentence (the gallery card's text), a hero GIF, the repository's description and topics.
- Listing in the curated places: awesome-herdr (a pull request per its CONTRIBUTING.md) and herdrmods.com (its submit page).
- Not yet specified: publishing the editor's mods as their own gallery cards (a structural change, its own decision); the announcement posts, which the owner makes.

### Decision

- 2026-12-16 (owner) the project is renamed Herdr ADE (ADR 0008). Not taken: Herdr Studio; keeping `herdr-workspaces`; a second repository.
- 2026-12-16 (owner) the pitch names what the person gains, in this order: several workspaces in one window, each with its own spaces and projects and its own machine (for example one workspace per client, each with many projects); agents running across those machines; an editor with file tree, git changes and diff; project search and replace; a chat beside each running agent (issue 0038). The README's unit stays "workspace".
- 2026-12-16 (owner) every icon in the package is a Lucide SVG (ISC, license beside the files): issue 0040 for the editor, issue 0038 for the chat. Not taken: Font Awesome Free; VS Code's Codicons.
- 2026-12-16 (owner) "do whatever is needed to make it attractive": the session runs the outward steps (repository rename, description, topics, npm publish and deprecate, the awesome-herdr pull request, the herdrmods submission) once each step's repository change is merged, and tells the owner each one as it happens.
- 2026-12-16 (session) evidence for the plan: herdr.dev's gallery (https://herdr.dev/gallery/#share: a public repository with the `herdr-layout` or `herdr-mod` topic, `RECIPE.md` and `preview.png`, listed within the hour, the card's text from `RECIPE.md`); awesome-herdr (https://github.com/yigitkonur/awesome-herdr, 366 stars) does not list us; https://herdrmods.com/authors/ejklock/ answers "Not found". Inference, not proved: a first screen with a pitch and an image correlates with stars among pure-Herdr packages; an outside audience and arriving early explain the top three.
- 2026-12-17 (owner: "depois creditar no README o Heeler e outras inspirações que tivemos") the README gets an "Inspirations" section that credits, with a link and one line on what each inspired: Heeler (the chat beside a terminal agent read from its own files, the background-work strip, the question cards, the composer, the usage band), t3code (the agent cards in the sidebar, opening long threads at their newest rows), the owner's `token-usage` (the usage bar's parts), Lucide (the icons, already credited by its license files), and any other product a slice borrows from, each named by the slice that borrows. It opens with a light icebreaker in the author's voice, along the lines of: "Fair warning: I'm far more at home in the backend than the frontend, so making this look presentable took the products below as inspiration and a good deal of AI assistance." Written with the rename's outward steps, last. Not taken: no credits; credits only in commit messages.
- 2026-12-20 (owner: "the license has to change to Apache 2; a leaner but more elegant README; updated screenshots; a credits and inspirations section") the project's license is the Apache License 2.0, with a `NOTICE` that lists the third-party files and where their licenses sit (the owner is the only author, so the change needs no other consent). The README is cut to its first screen, what the person gets, install, settings and keys, requirements, a short "what it runs" with the full lists folded, and the credits; the reference detail moves without loss to collapsed sections, to `CONTRIBUTING.md` (development, release, the mod's files, what it derives from) and to each plugin's README (the chat and usage to the agents plugin's, the editor's mods to the editor's). The credits section is written now, ahead of the rename's outward steps.
- 2026-12-20 (session, cheap) the README's screenshots and GIFs are retaken from demo data once release 0.1.23's chat slices (the sub-agent view, the running pill, the question cards, the agent card style in Settings) are merged, so they show the finished screens; until then the README keeps the current gallery.
- 2026-12-21 (owner) S1, the rename inside the repository, runs now, while issue 0054 (the chat view becomes programs) is still migrating, and before the browser measurement of issue 0037 S4. Not taken: measuring the browser first; waiting until the migrations end. The plan rows' paths moved with issue 0051: the editor README is `src/plugins/editor/README.md`.
- 2026-12-21 (session, cheap, from the review of 9f3e152, approved) the rename stays on local main and is pushed together with S3's publish: from 9f3e152 the README's badge and `npx` lines and the gallery card name `@ejklock/herdr-ade`, which is not published yet, and every release tag now publishes the new package through trusted publishing, which npm sets up per package. If main must be pushed earlier, those three README lines keep the old name until the publish. Not taken: pushing now; keeping the old name in the README until S3. The constitution's title still says herdr-workspaces and moves with S3.

### Acceptance

- A1: The repository, the npm package and the gallery card are named Herdr ADE (`ejklock/herdr-ade`, `@ejklock/herdr-ade`); the old repository URL redirects, the old npm package is deprecated pointing to the new one, and a home installed under the old name updates under the new one without a refusal.
- A2: The README opens with the name, one pitch sentence, a GIF of the product in use within its first ten lines, the install line, and five benefit bullets in the Decision's order; layout detail moves below Install.
- A3: `RECIPE.md`'s first sentence says what the person gains in under 150 characters, and the gallery card shows it.
- A4: The repository's description and topics name the toolset (`herdr-layout`, `herdr-mod`, `herdr-plugin`, `claude-code`, `codex`, `agentic-coding` among them).
- A5: A pull request to awesome-herdr and a herdrmods.com submission are open or accepted.

### Plan

- S1 (done, 9f3e152): the rename inside the repository (package name and bin, launcher, release workflow, README, RECIPE, CLAUDE.md, editor README, tests) with the installer still accepting a home installed under the old name | files: package.json, package-lock.json, bin/, .github/workflows/release.yml, README.md, RECIPE.md, CLAUDE.md, plugins/editor/README.md | after: issue 0038 S1a committed (it edits package.json, bin/install and README.md)
- S2: the first screen: README opening, RECIPE first sentence, a hero GIF and `preview.png` recorded in the Docker Herdr from the spike of issue 0038 | files: README.md, RECIPE.md, docs/media/, preview.png | after: S1
- S3: the outward steps: GitHub rename, description and topics; release under `@ejklock/herdr-ade`; last `@ejklock/herdr-workspaces` version and `npm deprecate`; the awesome-herdr pull request; the herdrmods submission ; before any release tag: `@ejklock/herdr-ade` created on npm with this workflow as its trusted publisher, and the last `@ejklock/herdr-workspaces` version (which prints the new name) published from a branch kept for it; the README badge and both `npx` lines go back to `@ejklock/herdr-ade` once it is on npm (they name the published `@ejklock/herdr-workspaces` until then); the gallery address of README.md:45 checked after the RECIPE title and the repository rename | files: README.md, a last-version branch of the old package, docs/constitution.md | after: S2 merged
