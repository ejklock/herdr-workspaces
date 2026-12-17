# herdr-agents: the agents' chat and usage for the Herdr desktop app

The agents plugin holds the `chat` and `chat-view` mods, which the repository's README describes, and the `usage` mod, which this file describes.

The `usage` mod reads the usage snapshot of each terminal another mod shows, on the machine that terminal runs on, and publishes the snapshots to every mod through Herdr's `shared` state. An adapter inside each agent (Claude Code, Pi, OpenCode or any other harness) writes the snapshot; the mod never asks the agent itself, so a new agent joins by writing the same file.

## The snapshot

An adapter writes one file per Herdr terminal on the agent's own machine, replacing it atomically (write a temporary file in the same folder, then rename it):

```text
${XDG_STATE_HOME:-$HOME/.local/state}/herdr-usage/${HC_SESSION:-default}/<HC_TERMINAL_ID>.json
```

`<HC_TERMINAL_ID>` is the id the agent's own herdr-core gives its terminal (such as `t3`), and `HC_SESSION` the name of that core's session, both from the agent's environment; a core that sets no `HC_SESSION` writes under `default`. Each core numbers its terminals from `t1`, and a core attached through `sh -c` shares this computer's home, so the session folder keeps two cores' `t1` apart. Herdr shows a terminal of another core as `<machine>/<id>` (`box/t3`); the file is still named `t3.json`, in that core's session folder on its machine. The mod's read runs through the terminal's own core, which carries the same `HC_SESSION`. An id with a slash, a space, or a leading dot or dash is never read.

Version 1, as JSON:

```json
{
  "version": 1,
  "agent": "claude-code",
  "terminal": "t3",
  "at": "2026-12-16T10:00:00.000Z",
  "model": "claude-opus-4",
  "context": { "used": 50000, "size": 200000 },
  "tokens": { "input": 1200, "output": 340, "cacheRead": 98000, "cacheWrite": 4100 },
  "costUsd": 1.25,
  "windows": [
    { "id": "five_hour", "label": "5h", "usedPercent": 42.5, "resetsAt": "2026-12-16T15:00:00.000Z", "minutes": 300 },
    { "id": "seven_day", "label": "7d", "usedPercent": 10, "resetsAt": null, "minutes": 10080 }
  ]
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | `1` | The schema version. A file of any other version is read as no snapshot. |
| `agent` | non-empty string | The agent that wrote it (`claude-code`, `pi`, `opencode`, `codex`, ...). Any name is accepted. |
| `terminal` | non-empty string | The terminal id the file is named after. |
| `at` | ISO 8601 time with a zone | When the agent measured. |
| `model` | string or null | The model in use. |
| `context` | `{used, size}` or null | Tokens in the context window and the window's size. A size of 0 reads as null. |
| `tokens` | `{input, output, cacheRead, cacheWrite}` or null | The session's token tally. |
| `costUsd` | number or null | The session's cost in US dollars. |
| `windows` | list | Each rate-limit window the agent reports: `id` (non-empty), `label`, `usedPercent` (0 or more; above 100 when the limit is exceeded), `resetsAt` (ISO time or null) and `minutes` (the window's length, or null). |

A part the agent does not report is null; an absent `model`, `context`, `tokens` or `costUsd` reads as null and an absent `windows` as no windows. Every count is a finite number of 0 or more. A file is read as no snapshot when its text is longer than 262,144 characters (256 KiB of ASCII; the mod carries at most one byte more), is not JSON, has another version, or breaks a field above (a negative or non-finite count, a time that is not ISO 8601); a window without its id, label or used percent, or with a bad reset time or length, is left out and the other windows are kept. Fields the schema does not name are ignored.

A change that an older reader cannot read bumps `version`; the reader keeps reading the versions it knows.

## The shared keys

- `usage.want`: set by a consumer, such as the chat, to the terminals whose usage it shows: a list of `{ "terminal": "<Herdr's terminal id>", "machine": "<machine name>" | null }`, null for this computer. An entry without a terminal, or with a machine that is not a name, is ignored.
- `usage.byTerminal`: set by the `usage` mod to an object keyed by Herdr's terminal id (`t3`, `box/t3`), each holding that terminal's snapshot as above. A wanted terminal whose read failed is absent. With nothing wanted it is `{}`.

The mod reads every wanted terminal about every 2 seconds, one `exec` of `sh -c` per terminal on its machine, and sets `usage.byTerminal` only when the snapshots changed, since every mod redraws on each set. It runs nothing while nothing is wanted.

## Layout

- `src/port/snapshot.ts`: the snapshot's types, its parser and the shared key names. It imports nothing from Herdr.
- `src/reader/read.ts`: the read of one terminal's file through an injected `exec`, the parse of `usage.want`, the read of every wanted terminal, and `UsagePublisher`, which reads the want, reads the terminals and sets `usage.byTerminal` through injected `exec`, `shared` and `setShared`.
- `src/usage/main.ts`: the mod, the only file of the usage mod that imports `herdr` and `gpui-kit`; its timer calls the publisher.
- `src/chat/`, `src/chat-view/` and `src/look/`: the chat mods and the look they share.

`npm run build` writes `build/agents/mods/chat/`, `build/agents/mods/chat-view/` and `build/agents/mods/usage/` at the repository root (compiled JavaScript, plus copies of each mod's tracked `mod.json`, `main.js`, icons and license from `mods/`); `npm test` runs the tests in `tests/` with Node's test runner. `bin/install` at the repository root builds and installs the three mods and their layout blocks; `--without agents` skips them all.
