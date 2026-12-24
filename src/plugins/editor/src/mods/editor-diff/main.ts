// Side-by-side diff of one file, HEAD against the working tree; the Changes list picks the file. The entry is where the diff pane's
// program meets Herdr: its readings read Herdr's shared values and props, and its commands run through the host interpreter.
import hljs from "@highlightjs/cdn-assets/es/highlight.js";
import { LogWriter } from "@herdr-ade/kernel";
import { mountEachCopy } from "@herdr-ade/view-program";
import { hostExec, hostReadTextFile, runHost } from "#adapters/host.ts";
import { readShown } from "#adapters/shown.ts";
import { wrapsLines, type EditorClaims } from "#changes/nav.ts";
import {
  EARLIER_TARGETS_KEY,
  EARLIER_WRAP_KEY,
  TARGETS_KEY,
  WRAP_KEY,
  renamedKey,
  targetToShow,
} from "#changes/rows.ts";
import { syntaxLines } from "#changes/syntax.ts";
import { commandFailed, diffPane } from "#ui/diff-pane/index.ts";
import { makeDiffHandles } from "#ui/diff-pane/view/handles.ts";
import { HostView } from "#ui/diff-pane/view/host-view.ts";

/** The shared key under which the editor records which of its panes shows which file. */
const EDITOR_CLAIMS_KEY = "editor.claims";

/** The window's log for what the loop has to warn about, in `logs/editor.log` of the app home. */
const log = new LogWriter(
  {
    appHome: () => runHost({ verb: "appHome" }),
    readTextFile: (path) => runHost({ verb: "readTextFile", path }),
    writeTextFile: (path, text, expected) => runHost({ verb: "writeTextFile", path, text, expected }),
  },
  "editor.log",
);

export default mountEachCopy(HostView, () => {
  const { program, adapters } = diffPane({
    readTarget: () =>
      targetToShow(
        renamedKey(
          runHost({ verb: "shared", key: TARGETS_KEY }),
          runHost({ verb: "shared", key: EARLIER_TARGETS_KEY }),
        ),
        runHost({ verb: "props" }),
        runHost({ verb: "focused" })?.space,
      ),
    readWrap: () =>
      wrapsLines(
        renamedKey(runHost({ verb: "shared", key: WRAP_KEY }), runHost({ verb: "shared", key: EARLIER_WRAP_KEY })),
      ),
    readTheme: () => runHost({ verb: "theme" }),
    readFont: () => String(runHost({ verb: "settings" })["font_family"] ?? "JetBrains Mono"),
    watchFolder: (root) => {
      const watch = runHost({ verb: "watchFolder", path: root });
      return { wake: watch, cancel: () => watch.cancel() };
    },
    readShown: () => readShown("editor-diff"),
    exec: hostExec,
    readTextFile: hostReadTextFile,
    highlight: (text, path) => syntaxLines(hljs, text, path),
    readPlacement: () => {
      const focus = runHost({ verb: "focused" });
      return {
        panes: runHost({ verb: "panes" }),
        claims: (runHost({ verb: "shared", key: EDITOR_CLAIMS_KEY }) ?? {}) as EditorClaims,
        focused: focus ? { tab: focus.tab, pane: focus.pane } : undefined,
      };
    },
    run: (name, args) => {
      runHost({ verb: "run", name, args });
    },
    setShared: (key, value) => {
      runHost({ verb: "setShared", key, value });
    },
    makeHandles: makeDiffHandles,
  });
  return {
    program,
    options: {
      adapters,
      commandFailed,
      warn: (message) => log.write("diff-pane", message),
      started: (cx) => log.useSleep((ms) => cx.sleep(ms)),
    },
  };
});
