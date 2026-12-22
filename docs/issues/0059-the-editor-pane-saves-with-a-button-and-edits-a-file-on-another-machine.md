---
type: Issue
title: The editor pane saves with a button and edits a file on another machine
description: The editor pane shows Save while a file is unsaved, and a file on another machine unlocks with an Edit button and saves back there.
status: closed
timestamp: 2026-12-21T10:58:05Z
---

## 0059. The editor pane saves with a button and edits a file on another machine

The editor pane gets a Save button while a file has unsaved changes, and a file on another machine can be unlocked for editing with an Edit button and saved back on that machine.

### Scope

- A Save button in the pane's header, beside the unsaved mark and "Open in Fresh", shown only while the text differs from the last text read or saved; it does what `cmd-s` does.
- An Edit button in the header of a file opened from a workspace on another machine (today "File on another machine · read-only"); pressing it reopens the field editable on the same text.
- Saving such a file writes it on that machine through Herdr's `exec` with `on`, because `writeTextFile` writes only on this machine (`types/herdr.d.ts:30-32`). The write is refused when the file on that machine no longer holds the text it was opened with, and it replaces the file atomically (a temporary file beside it, then a rename).
- Out: unlocking the other read-only cases. A file of 1 MiB or more was read cut short (Herdr reads up to 1 MiB), a file that is not valid UTF-8 would lose its invalid bytes, and a path that does not resolve could have a link replaced by a file; they stay read-only with their reason in the header.
- Out: handing a remote file to Fresh.

#### Not yet specified

- The largest remote file the Edit button offers, once the transport's argument limit is measured (Linux caps one argument at 128 KiB; a macOS machine caps all arguments near 1 MiB).
- How the remote write is proved against a real machine without touching the owner's files.

### Decision

- 2026-12-21 (owner) the Save button shows only while there are unsaved changes; not taken: always shown and disabled without changes, no button (the shortcut only).
- 2026-12-21 (owner) the Edit button unlocks only a file on another machine; not taken: also a file that is not valid UTF-8 with a warning, nothing until the real case is known.
- 2026-12-21 (session, cheap) the button labels follow the pane's English labels: "Save" and "Edit".
- 2026-12-21 (session, cheap) the slices run after issue 0055's test stand-in slice (S2c), which edits the same test folder `src/plugins/editor/tests/ui/editor-pane/`.
- 2026-12-21 (owner) the playback is confirmed: the three slices and their order as planned; not taken: another order, another scope.
- 2026-12-21 (session, cheap, from the review of 30e0201) the remote write's follow-ups join S3, which touches the same area: a `cksum` that fails (an unreadable file, a folder at the path) answers a failure, not a conflict; `chmod` moves before the compare so only `mv` follows it; the temporary file is also removed on HUP, INT and TERM; the portability comment names the macOS versions (`readlink -f` from 12.3, `base64 -d` from 13); the duplicated test title and the formatter test that cannot fail are fixed. Whether the argument list reaches the remote machine intact (a file over about 96 KiB on an SSH machine) is proved in S3 against a real machine, with the owner's leave.
- 2026-12-21 (session, cheap, from S1's hand-back) a save in flight refuses a second save: the model gains a `saving` flag, set when a write is asked and cleared when it answers or fails, read by `canSave` and by the save and overwrite requests, like `handingOff`. So a second `cmd-s` during a save asks no second write either; not taken: hiding only the button (the shortcut keeps the double write), dropping the case.
- 2026-12-21 (session, cheap, from the review of 5e478b7, approved) S3 also pins that a reload keeps a save in flight refusing a second save (`canSave` false and no write asked after reload, load and edit, before the old write answers), that a failed hand-off clears `handingOff` (untested before this feature), and brings the test-design table of `save-button.test.ts` up to its cases. A write adapter that answers nothing when the document is missing (`effects.ts`, unreachable today) would leave `saving` set; it answers a failure if that path ever becomes reachable.
- 2026-12-21 (session, cheap, from the review of 82cbb94, approved, and S3's hand-back) S4 takes the follow-ups: a test that a small, valid local read-only file shows no Edit (it pins `canUnlock`'s machine check, which every current case also blocks another way); the doubled word in the cksum test titles ("…for a long text text"); the remote script's traps set before `mktemp`; a failed hand-off of an older generation also clears `handingOff` (today `commandFailed` returns the model unchanged, so a reload during a hand-off that then fails leaves "Open in Fresh" blocked); the editor README's opening line names files on another machine. Not taken: keeping the caret and scroll across Edit (a nit; the field is rebuilt editable).

### Acceptance

- A1: A local editable file with unsaved changes shows Save; pressing it saves as `cmd-s` does, and the button goes away once saved.
- A2: A file on another machine shows Edit; after pressing it, typing changes the text and Save writes it on that machine.
- A3: A remote save whose file changed on that machine since it was opened writes nothing and shows the conflict, as a local one does.
- A4: The other read-only cases show no Edit button.

### Plan

- S1 (done, 5e478b7): the Save button shown while the text is unsaved, pressing it asks the same save as `cmd-s` | files: src/plugins/editor/src/ui/editor-pane/view/header.ts, src/plugins/editor/src/ui/editor-pane/update.ts, src/plugins/editor/src/ui/editor-pane/model.ts, src/plugins/editor/tests/ui/editor-pane/** | after: issue 0055 S2c
- S2 (done, 30e0201): the remote write: a document opened from another machine saves there through `exec` with `on`, compare-and-swap on the opened text, atomic replace | files: src/plugins/editor/src/editor/document.ts, src/plugins/editor/src/adapters/local-files.ts, src/plugins/editor/tests/editor/** | after: none
- S3 (done, 82cbb94): the Edit button on a remote read-only file reopens the field editable and lets Save use the remote write; with the remote write's follow-ups from the review of 30e0201 (see Decision) | files: src/plugins/editor/src/ui/editor-pane/**, src/plugins/editor/tests/ui/editor-pane/**, src/plugins/editor/src/editor/remote-write.ts, src/plugins/editor/tests/editor/{remote-write,document}.test.ts | after: S1, S2
- S4 (done, db3bb42): the review follow-ups of 82cbb94 and S3's hand-back (see Decision): the machine check of `canUnlock` pinned, the cksum test titles, the traps before `mktemp`, a stale failed hand-off clears `handingOff`, the README's opening line | files: src/plugins/editor/src/ui/editor-pane/update.ts, src/plugins/editor/src/editor/remote-write.ts, src/plugins/editor/tests/ui/editor-pane/**, src/plugins/editor/tests/editor/{remote-write,document}.test.ts, src/plugins/editor/README.md | after: S3
