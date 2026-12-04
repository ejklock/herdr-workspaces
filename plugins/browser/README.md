# herdr-browser

A `browser` pane mod for the Herdr desktop app that renders live web pages by driving a separate headless Chrome (or Chromium / Microsoft Edge) over the Chrome DevTools Protocol (CDP).

## Design

- **Kernel (`src/kernel/`)**: Pure TypeScript with zero host imports. Locates an installed browser (`findBrowser`), launches it headless in an isolated process group with a private scratch `--user-data-dir` and `--remote-debugging-port=0` (`startBrowser`), sweeps stale profiles (`sweepBrowsers`), refreshes the heartbeat (`heartbeat`), stops process groups safely (`stopBrowser`), speaks CDP over an injected WebSocket (`Cdp`, `Page`), and maps coordinates/keys to CDP payloads (`mouseParams`, `keyParams`, `charParams`).
- **Pane identity (`src/pane/claims.ts`)**: Pure TypeScript. Each copy of the mod has its own token that keys its job record (`localStorage` `browser.job:<token>`) and names its frames (`.frames/<token>-f<n>.jpg`). A copy learns its pane only from proof: `props().pane` when Herdr supplies it, the pane `focused()` names (when it is an open browser pane) read on the next poll or render after this copy's own viewport or address bar gained focus or the host's `focus` command arrived, or the only open browser pane. Without proof it keeps no pane and its visibility follows the window alone. A proven pane takes over any other claim on it: the displaced copy, and every copy whose pane closed, is reaped at once (its Chrome stopped, its job record and frames removed). A copy that lost its pane to another never takes a pane without a new proof, and a copy that still owns its pane ignores a proof naming a pane another copy holds. On every 60-second beat `sweepBrowsers` removes stale profiles and the copy removes the frames and `browser.job:<token>` records of every other token whose job record names no live profile, so a copy that never proved a pane leaves nothing behind.
- **Pane logic (`src/pane/input-map.ts`, `src/pane/controller.ts`)**: Pure TypeScript with injected ports and zero host imports. Maps GPUI pointer/wheel/key events to CDP parameters and manages browser startup, flicker-free frame rotation (`previousFrame` kept beneath the current `frame`), navigation, debounced viewport resizing, visibility-based screencast pause/resume, and idempotent close cleanup (`close()` also waits for an in-flight launch and stops that browser).
- **Profile reads**: Herdr lets a mod read only its own folders, so the pane reads the browser's profile files (`DevToolsActivePort`, `code`, `err`) through `exec` with `cat` (`readThroughExec`). A start that fails, times out or cannot read them stops the browser it launched and removes its profile.
- **Host View (`src/pane/main.ts`)**: Thin Herdr `View` wiring the address bar, Back/Forward/Reload controls, `.frames/` JPEG storage, `window()?.visible` + active tab/space polling, heartbeat timer, and `close()` cleanup.

## Build and install

Run from `plugins/browser/` after `npm install` at the repository root (the root `bin/install` builds and installs this plugin alongside `editor` unless `--without browser` is passed):

```sh
npm run build         # copies Herdr .d.ts into types/ and compiles src/ into mods/browser/
npm run emit          # builds mods/browser/ with --noCheck and temporary stub types (no Herdr install needed)
npm run typecheck     # checks src/ against Herdr .d.ts and tests/ against @types/node
npm test              # runs the plugin unit and import-boundary suite
npm run install:files # builds and copies mods/browser into ~/.config/herdr-app/mods/browser
```

Open a browser pane in Herdr with:

```sh
herdr-app do pane.split --direction right --mod browser --props '{"url":"https://example.com"}'
```
