---
type: Issue
title: Composer completes the agent's commands and files
description: The chat view's composer opens a menu of the agent's commands on / and of its files on @, as t3code's composer does.
status: closed
timestamp: 2026-12-18T22:20:06Z
---

## 0049. Composer completes the agent's commands and files

## What / Why

The chat view's composer (plugins/agents/src/chat-view/composer.ts) takes plain text only: to run one of the agent's commands or name a file the owner must know the exact spelling. The owner wants the composer to complete them as t3code's does (screenshot 2026-12-18: typing `/` lists `/model`, `/compact`, `/clear` and plugin commands such as `/qa-walkthrough:run`, each with its description).

### Scope

- In: a menu in the chat view's composer opened by `/` (the agent's commands and skills, with their descriptions) and by `@` (files in the agent's working folder), picked with the keyboard or the pointer; Claude Code first, through its adapter.
- Out: Pi and OpenCode (later, one adapter each); `$` for Claude Code.
- Not yet specified: the menu's look and size; how the file list is ranked; how long a command list is kept before it is read again.

### Decision



- 2026-12-18 (session) evidence, recorded so it is not re-derived: t3code lists Claude Code's commands by starting the Claude Agent SDK in the project folder with no prompt and no saved session, reading the `initialize` answer's `commands` (`name`, `description`, `argumentHint`, plugin commands and skills included) and aborting; no model call (pingdotgg/t3code at 460f4cfe, `apps/server/src/provider/ClaudeProvider.ts:548-699`, `parseClaudeInitializationCommands` :407-466). Its composer has one menu whose trigger kind is `slash-command`, `skill` or `path` (`apps/web/src/components/chat/ComposerCommandMenu.tsx`). Heeler asks the user's own `claude -p --input-format stream-json` for usage the same way (research 0004).
- 2026-12-18 (owner) `/` and `@` ship together in one pull request. Not taken: `/` first, then `@`, then `$` (session recommendation).
- 2026-12-18 (owner) Claude Code gets no `$`: its skills appear in the `/` menu, as Claude Code itself shows them; `$` is left to an agent whose own syntax uses it. Not taken: `$` listing only skills and inserting `/name` (session recommendation).
- 2026-12-18 (session, cheap) the command list comes from Claude Code's own `initialize` answer, asked through `claude -p` in stream-json mode on the agent's machine, in its working folder, with no prompt and no saved session; the file list from `git ls-files` there, else a bounded listing. A pick inserts the text the agent's own prompt accepts (`/name `, `@path `); the agent resolves it, as when typed in its terminal.
- 2026-12-18 (owner) the chat's input card shows, at the left of its bottom row, a line in the look of the robbyrussell shell prompt (screenshots 2026-12-18): the agent's folder, `git:(branch)` and the signed-in account's email; its own pull request, after the menu. Not taken: the chat's header (session's alternative); the dirty mark `✗`, which needs a `git status` on the agent's machine every few seconds.
- 2026-12-18 (session, cheap) the folder is the last segment of the agent's working folder and the branch is the one the chat already reads from its pane; the email comes from the same Claude Code `initialize` answer as the commands (the Agent SDK's `accountInfo()` reads it there; inference until the probe shows it). A part that is unknown is left out.

- 2026-12-18 (session, cheap) the menu's look: a list drawn just above the input card, as wide as it, at most 8 rows with the rest scrolled; a command row shows `/name` and its argument hint, then its description dimmed on one line; a file row shows the file name bright and its folder dimmed; the highlighted row takes the theme's selection color. While a list is read it says so; an empty or unreadable list says that in one line instead of hiding the menu.
- 2026-12-18 (session, cheap) how long a list is kept: a terminal's commands are read when the `/` menu opens and none were read in the last 10 minutes; its folder's files when the `@` menu opens and none were read in the last 30 seconds; one read of each kind at a time. Baseline: one commands read starts a Claude Code and takes 280-320 ms, a git listing about 11 ms (`sh test/agents/run.sh commands-probe`), so reading per keystroke would start a Claude Code per character.

- 2026-12-18 (session, cheap) the robbyrussell line takes the branch out of the card's status line, so the branch shows once; its colors come from the theme's terminal colors (`ansi2`/`ansi10` arrow, `ansi6`/`ansi14` folder, `ansi4`/`ansi12` for `git:(` and `)`, `ansi1`/`ansi9` branch, the email dimmed), so it reads as the owner's own prompt in any theme.
- 2026-12-18 (session, cheap) the email is read when the chat first shows a Claude Code terminal, by the same commands read the `/` menu uses (one Claude Code start, about 300 ms, under the 10-minute rule), so the `/` menu also opens with its list ready.

### Acceptance

- A1: In the chat of a Claude Code agent, typing `/` in the composer opens a menu of that agent's commands and skills with their descriptions, narrowed as the owner types; picking one puts `/name ` in the composer, and sending it runs the command in the agent.
- A2: Typing `@` opens a menu of the files in the agent's working folder, narrowed as the owner types; picking one puts `@path ` in the composer, and the sent message reaches the agent with that file named.
- A3: Arrows move through the menu, Enter or Tab picks, Escape closes it, and with the menu closed Enter sends as today.
- A4: The chat's input card shows, at the left of its bottom row, the agent's folder, `git:(branch)` and the signed-in account's email, in the robbyrussell prompt's colors; a part that is unknown is left out and the rest stays.

### Plan


- S1: the chat learns a Claude Code agent's commands and its folder's files, and the composer's completion rules exist: the adapter asks Claude Code's own `initialize` answer on the agent's machine, in its working folder and config root, with hooks off and no saved session, and parses each command's name, description and argument hint; the folder's files come from `git ls-files`, else a bounded listing; pure rules find the trigger at the caret, narrow and rank the items, and give the text a pick inserts | files: plugins/agents/src/port/conversation.ts, plugins/agents/src/adapters/claude-code/, plugins/agents/src/chat-view/ (new completion and file-list modules), plugins/agents/tests/, test/agents/ (a probe proof) | after: none
- S2: the menu in the composer: drawn above the input card, opened by `/` and `@`, moved with the arrows, picked with Enter, Tab or a click, closed with Escape; the placeholder names the triggers; proved on screen in the Docker harness with a command and a file reaching the agent | files: plugins/agents/src/chat-view/main.ts, plugins/agents/src/chat-view/card.ts, plugins/agents/src/chat-view/session.ts, plugins/agents/src/chat-view/adapters.ts, plugins/agents/src/chat-view/ (a new menu module), plugins/agents/tests/chat-view/, test/agents/ (a composer proof and its run.sh mode), README.md, plugins/agents/README.md | after: S1
- S3: the robbyrussell line in the input card's bottom row: folder, `git:(branch)`, the account's email | files: plugins/agents/src/chat-view/card.ts, plugins/agents/src/chat-view/main.ts, plugins/agents/src/adapters/claude-code/, test/agents/ (shots) | after: S2
