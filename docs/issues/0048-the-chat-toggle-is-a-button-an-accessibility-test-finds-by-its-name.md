---
type: Issue
title: The chat toggle is a Button an accessibility test finds by its name
description: The chat toggle becomes a labelled Button so screen readers and AT-SPI tests find and press it by name; Herdr drops the label on a div.
status: closed
timestamp: 2026-12-18T01:56:12Z
---

## 0048. The chat toggle is a Button an accessibility test finds by its name

## What / Why

The chat toggle in the tab bar (`plugins/agents/src/chat/main.ts`, the `div` with id `chat-toggle`, about line 69) carries `accessibility_label("Toggle chat")` but no role. On Herdr 0.1.21 the label is dropped: Herdr applies `accessibility_label` only to the `Button`, `Link` and `Checkbox` components, and a `div` without a role produces no accessibility node at all. So neither a screen reader nor an AT-SPI test can find or press the toggle.

qa-walkthrough-cli wants to replay the chat scenario of issue 0038 as a deterministic walkthrough (its issue 0146). It locates controls by role and name through AT-SPI. Its spike (qa-walkthrough-cli research 0025) proved on Herdr 0.1.21, under Xvfb and inside bubblewrap, that a `Button` with `accessibility_label` is found as exactly one `button[name='…']` and pressed through its AT-SPI action with no coordinates (xa11y 0.16.4), while a labelled `div` has an empty name.

The text the chat draws (`TextView.markdown`, plain text) is not readable through AT-SPI on 0.1.21 either. That gap is Herdr's and is asked upstream in herdrdev/herdr-app#2056; it is out of this issue.

### Scope

- In: the chat toggle becomes the `Button` component from `gpui-base`. It keeps `accessibility_label("Toggle chat")`, its tooltip, its `on_click` and its hover state, and looks and sizes as today.
- Out: the chat view's messages and their text (waits on herdrdev/herdr-app#2056); other controls without a role.

### Decision

- 2026-12-18 owner: the change goes to the front that works on the chat in this repository, not to the qa-walkthrough-cli session. Not taken: a separate worktree and branch from that session; leaving it for later.
- 2026-12-18: the accessibility check lives in the Docker harness (`test/agents/herdr.sh` with `test/agents/atspi.py`), not in `plugins/agents/tests/chat/`: the unit tests have no app, display or session bus, and the harness already runs the real app on a fake display. The harness runs under `dbus-run-session` and turns the app's accessibility on through `org.a11y.Status` before the app starts. It finds exactly one `Toggle chat` button, presses it, then hides and shows the chat once with the `chat.toggle` command. Not taken: xa11y in the image (python3-dbus is in Debian and reads the same tree).

### Acceptance

- A1: With the app's accessibility on (a scratch app home on a headless display), the AT-SPI tree holds exactly one `button` named `Toggle chat`, and its `press` action shows the chat as the toolbar click does.
- A2: The toggle looks and sizes as before, with the same tooltip and hover, shown by a shot before and after.

### Plan

- S1: the chat toggle as a labelled Button with the accessibility check | files: plugins/agents/src/chat/main.ts, plugins/agents/tests/chat/ | after: none
