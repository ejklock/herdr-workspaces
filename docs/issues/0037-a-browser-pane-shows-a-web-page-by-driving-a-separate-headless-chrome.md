---
type: Issue
title: A browser pane shows a web page by driving a separate headless Chrome
description: A browser pane mod shows web pages by driving its own headless Chrome over the DevTools Protocol, since Herdr links no web engine.
status: open
timestamp: 2026-12-03T03:35:26Z
---

## 0037. A browser pane shows a web page by driving a separate headless Chrome

## What / Why

The owner wants web pages inside Herdr, beside the terminal and the editor. Herdr 0.1.18 links no web engine: it needs only libxcb, libxkbcommon, libgcc_s, libm, libc and ld-linux; its 261 Rust crates include no wry, tao, cef or servo (only html5ever, webp and webpki). gpui-kit's `"web_view"` is an accessibility role and draws nothing. The pane must therefore run a real browser outside Herdr and show its pixels.

### Scope

- In: a browser pane mod with an address bar, back, forward and reload, a page drawn from headless Chrome frames, and clicks, scrolling and typing passed through to the page.
- Out: tabs inside one pane, downloads, devtools, extensions, and running on a space's remote machine.

### Decision








- 2026-12-03 The engine is a separate headless Chrome driven over the Chrome DevTools Protocol (CDP), reached through the host's `websocket` client. Rejected: a reader mode that shows only the page text (no JavaScript or forms), and opening pages in the system browser only (Herdr already does that).
- The pane never launches the owner's installed browser or touches its profile or keychain. It starts its own Chrome (or Chrome for Testing) with a scratch `--user-data-dir`, bound to 127.0.0.1, and kills it when the pane closes.
- Chrome runs on the machine running the Herdr app, never through `on`.
- 2026-12-03 Owner: high performance and low resource use; closed means closed. Chrome starts only when a browser pane opens, and closing the pane kills its whole process group and removes its profile: nothing runs in the background, nothing is prewarmed. Frames are sent only while the pane is visible (screencast stopped when hidden), at a capped rate, and only when the page changes (CDP screencast sends frames on change). The lightest engine that draws a full page is preferred (chrome-headless-shell over full Chrome).
- 2026-12-03 Owner, after the measured comparison in Risks: stay with Chrome (chrome-headless-shell). Rejected: Servo (568 MB against Chrome's 239 MB on apple.com, missing `IntersectionObserver`), NetSurf (no JavaScript, broken layout), WebKitGTK and WPE (no CDP, so frames would need a native helper; WPE has no Ubuntu 24.04 package).


- 2026-12-03 (owner) the pane runs an installed Chrome, Chromium or Edge (found on PATH or in the platform's usual application folders), started headless (`--headless=new`) with its own scratch profile, never the user's; without one the pane says what to install. Its sandbox works as installed. Not taken: downloading chrome-headless-shell (lighter, about 239 MB on apple.com, but on Ubuntu 23.10+ its sandbox needs an AppArmor profile installed with root); both, installed first.
- 2026-12-03 (owner) the pane lives in a new optional plugin, plugins/browser, self-contained as ADR 0003 says, with its own kernel, tests, build and install. Not taken: an arm of plugins/editor.
- 2026-12-03 (session) Chrome is asked for any free port (`--remote-debugging-port=0`) and the pane reads the port it chose from `DevToolsActivePort` in the scratch profile, so two panes or another program never collide on a port. Chrome gets its own process group as the search's rg does (setsid, else perl's setpgrp, else confirmed job control); closing the pane kills the group and removes the profile, and each start removes the user's own leftover browser profiles whose Chrome is gone (a mod reload does not call `close`).
- 2026-12-03 (owner) `normalizeUrl` supports `file:`, `http:` and `https:` (plus `about:` and `data:`) unchanged, defaults `localhost`, `127.0.0.1` and `[::1]` (with or without port or path) to `http://`, and defaults every other host without a scheme to `https://`. On Linux, browser lookup prefers non-snap executables across all candidates before falling back to a snap binary under `/snap/bin`. Not taken: `https://` for `localhost:3000`; picking snap Chromium ahead of a non-snap browser.

- 2026-12-03 (owner, after the advisor's redesign of S3's pane identity) a browser pane copy keys its Chrome job record and its frames by its own token, never by pane, and learns its pane only from proof: Herdr's `props().pane` if supplied, the focus landing on this copy's pane, or exactly one browser pane being open; otherwise it waits with no id. A proof takes the pane over from any other claim, and the displaced token, like a token whose pane closed, is reaped at once (its Chrome stopped, its job key and frames removed). While a copy has no proven pane it keeps the screencast on (window-only visibility). The leftover-Chrome sweep also runs on every 60-second beat, bounding an unproven orphan to about 3 minutes. Not taken: a lease timestamp in the claim; a module build id in the claim; the first-unclaimed or only-free pane guess; pausing the screencast without identity; sweeping only at boot.

- 2026-12-03 (owner, after the round-3 review of S3) the focus proof is the editor's: `focused()?.pane` (documented as the actual pane focus) when it names an open browser pane, read on the next poll or render after this copy's own input or viewport gained focus, never `PaneInfo.focused` and never inside the event handler; a copy that lost its pane to another token never takes it back through the single-pane rule. A probe in a scratch Herdr (scratch `HERDR_APP_HOME`, the owner's windows untouched) confirms `focused()` before S3 is committed. The beat's sweep also removes the frames and `browser.job:<token>` records of every token with no live Chrome profile, so a copy that never proved its pane leaves nothing behind. Not taken: the same code without a probe; dropping the focus proof; keeping the leftovers and only correcting the README.

- 2026-12-03 (owner) S3's three repair rounds are spent, so the pane-identity fix continues as its own slice S3b on top of S3's uncommitted work, and S3 and S3b are committed together once S3b is reviewed and the scratch-Herdr probe passes. Not taken: the owner fixing it by hand.

- 2026-12-03 (session) probe in a scratch Herdr 0.1.18 (Docker, Xvfb, a logging probe mod in two tabs and a split): inside a pane mod's `on_mouse_down` handler `focused().pane` still names the previously focused pane; the next poll (14 ms later) and the first render after the click (18 ms) name the clicked pane, so the proof must be read after the handler, as S3b does. `PaneInfo.focused` follows the actual focus (one pane true across all tabs, the other tab's panes false), not a per-tab focus. `props()` is null for a mod pane opened with `tab.new {mod}` or `pane.split {mod}`, so `props().pane` never proves a browser pane. Every copy of a mod shares one module scope (a module-level value is the same in every pane), so identity must stay per instance.

- 2026-12-03 (owner, after S3b's review) a copy that still owns its pane ignores a focus proof naming a pane another token holds (a copy renders in one pane, so such a reading is wrong by construction); the leftover sweep counts a token dead only when `test -d` on its profile exits 1, and any other exit leaves that token alone. The same probe showed every copy sees another copy's `localStorage` key at once, which the sweep's liveness relies on. Not taken: committing S3 and S3b without the guard and leaving it as a follow-up.

- 2026-12-03 (owner, after S4 found it in a scratch Herdr 0.1.18) the pane reads Chrome's `DevToolsActivePort` through `exec` (as the search reads its scratch folder), because Herdr denies `fs.readFile` outside the mod's granted read roots and the profile lives in `$TMPDIR`; a start that fails or times out stops the Chrome it launched and removes its profile, so a pane that never connected leaves nothing running. A new slice S3c does both before S4 runs again. Not taken: looking for a manifest grant for `/tmp` first (not in herdr.d.ts or gpui-kit.d.ts); a profile under the mod's folder.

### Risks

- Measured 2026-12-03 in Herdr 0.1.18 in Docker (Xvfb, software Vulkan), with a probe mod: chrome-headless-shell starts in 110-350 ms; CDP over the host `websocket` client to 127.0.0.1 works; screencast JPEG frames written to a hidden folder under the mod (`.frames/`, so Herdr does not reload the mod) and shown with `image()` refresh at 26-28 fps on an animation, under 1 fps on a still page (frames come only on change), about 8 fps while a 60 fps YouTube video plays; Herdr used about 300% CPU in software rendering then. Clicks through `Input.dispatchMouseEvent` with `local_position` hit the right element (apple.com navigation, a page button). apple.com and a YouTube video render and play.
- A new image path per frame showed one blank frame in a screenshot (0 of 20 later samples): keep the previous frame drawn until the next decodes.
- Video is not smooth through file frames (about 8 fps); audio plays from Chrome itself, not through Herdr.
- Ubuntu 23.10+ hosts (`apparmor_restrict_unprivileged_userns=1`, as on this machine) block the sandbox of a downloaded Chrome for Testing; it needs an AppArmor profile or the SUID sandbox helper (root once), or a distribution Chrome or Chromium that ships one. Never `--no-sandbox` on real pages (the probe used it only in a disposable container).
- dash under a tty-less `sh -c` (how `exec` runs) ignores `set -m` for a new process group, and its `kill` rejects `--`: Chrome stayed in the shell's group and the group kill failed, leaving Chrome running after `close()`. A mod reload does not call `close()` either: the reload left the old Chrome running. The pane needs a kill that works without job control, plus a sweep of its own orphans on start.
- Lighter engines on apple.com (PSS of the whole process tree, same screen): chrome-headless-shell 239 MB, full fidelity; Servo nightly 568 MB, good layout but no `IntersectionObserver`; NetSurf 80 MB, no JavaScript and broken layout; WebKitGTK MiniBrowser not measured (its bubblewrap sandbox cannot start in the container). WPE WebKit has no Ubuntu 24.04 package and no CDP.

### Acceptance

- A1: Typing a URL in the pane's address bar shows the page within a few seconds; back, forward and reload work.
- A2: Clicking, scrolling and typing in the page act on it as they would in Chrome.
- A3: Closing the pane or quitting Herdr leaves no Chrome process and no scratch profile behind.
- A4: Without Chrome on the machine, the pane says so and names what to install.

### Plan



- S1 (done 2026-12-03): spike in Herdr 0.1.18 in Docker with a probe mod: CDP through the host `websocket`, screencast frames through files, clicks; measurements in Risks.
- S2: a pure browser kernel finds the installed Chrome, builds the start script (own process group, scratch profile, port 0) and the stop and sweep scripts, reads `DevToolsActivePort`, and speaks CDP over an injected socket: commands with ids and replies, events, navigate, back, forward, reload, screencast start, ack and stop, viewport size, and mouse, wheel and key input mapped from pane coordinates; proved in Node with a fake CDP server and fake Chrome scripts under dash, bash and busybox sh, and against a real Chrome when one is installed | files: plugins/browser/src/kernel/, plugins/browser/tests/kernel/, plugins/browser/package.json, plugins/browser/tsconfig*.json | after: none
- S3: the browser mod: a pane with an address bar, back, forward and reload, the page drawn from screencast frames (the previous frame kept until the next one decodes), input forwarded, Chrome's viewport following the pane's size, frames stopped while the pane or window is hidden, Chrome killed and its profile removed on close, and "Chrome is not installed" with what to install; built and installed by bin/install with `--without browser` | files: plugins/browser/src/, plugins/browser/mods/, plugins/browser/bin/, plugins/browser/README.md, bin/install, tests | after: S2
- S3b: a browser pane copy proves its pane only from `focused()?.pane` read on the next poll or render after its own input or viewport gained focus (or `props().pane`, or one open browser pane for a copy that never lost a pane); a copy that lost its pane never takes it back; the beat's sweep removes frames and job records of tokens with no live Chrome profile; the frame filter by token is a tested pure function | files: plugins/browser/src/pane/, plugins/browser/tests/pane/, plugins/browser/README.md | after: S3
- S3c: the pane reads `DevToolsActivePort` through `exec`, and a start that fails or times out stops its Chrome and removes its profile; proved by tests and by a first frame drawn in a scratch Herdr 0.1.18 | files: plugins/browser/src/, plugins/browser/tests/, plugins/browser/README.md | after: S3b
- S4: start time, memory, frames per second on a still page, an animation and a video, and idle CPU are measured in Herdr and recorded in this issue | files: docs/issues/0037-a-browser-pane-shows-a-web-page-by-driving-a-separate-headless-chrome.md | after: S3c
