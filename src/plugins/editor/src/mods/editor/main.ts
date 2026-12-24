// An editable text file pane: syntax colors, line numbers, folding, Cmd+S, and no silent overwrite of a file that changed on disk. The
// same mod is the window that shows one diagram full screen. The entry is where the pane's program meets Herdr: its readings
// read what Herdr holds, and its commands run through the host interpreter.
import { LogWriter } from "@herdr-ade/kernel";
import { mountEachCopy } from "@herdr-ade/view-program";
import { hostExec, hostReadTextFile, hostWriteTextFile, runHost } from "#adapters/host.ts";
import { writeLocalFile } from "#adapters/local-files.ts";
import { CLAIMS_KEY, type Claims } from "#editor/routing.ts";
import { commandFailed, editorPane } from "#ui/editor-pane/index.ts";
import { makeEditorHandles } from "#ui/editor-pane/view/handles.ts";
import { HostView } from "#ui/editor-pane/view/host-view.ts";

/** The window's log for what the loop has to warn about, in `logs/editor.log` of the app home. */
const log = new LogWriter(
  {
    appHome: () => runHost({ verb: "appHome" }),
    readTextFile: (path) => runHost({ verb: "readTextFile", path }),
    writeTextFile: (path, text, expected) => runHost({ verb: "writeTextFile", path, text, expected }),
  },
  "editor.log",
);

/** The ids of the panes that run the editor. */
const editorPanes = (): string[] =>
  runHost({ verb: "panes" })
    .filter((pane) => pane.mod === "editor")
    .map((pane) => pane.pane);

/** The id of the space whose tabs hold a pane. */
function spaceOf(id: string): string | undefined {
  const tab = runHost({ verb: "panes" }).find((pane) => pane.pane === id)?.tab;
  return runHost({ verb: "spaces" }).find((space) => space.tabs.some((held) => held.id === tab))?.id;
}

export default mountEachCopy(HostView, () => {
  const { program, adapters } = editorPane({
    token: Math.random().toString(36).slice(2),
    readProps: () => runHost({ verb: "props" }),
    readTheme: () => runHost({ verb: "theme" }),
    readSettings: () => runHost({ verb: "settings" }),
    nextCommand: () => runHost({ verb: "nextCommand" }),
    exec: hostExec,
    readTextFile: hostReadTextFile,
    writeTextFile: hostWriteTextFile,
    writeBinaryFile: writeLocalFile,
    appHome: () => runHost({ verb: "appHome" }),
    hc: (args) => runHost({ verb: "hc", args }),
    readPlacement: () => ({
      editors: editorPanes(),
      claims: (runHost({ verb: "shared", key: CLAIMS_KEY }) ?? {}) as Claims,
      focused: runHost({ verb: "focused" })?.pane ?? undefined,
      panes: runHost({ verb: "panes" }).map((pane) => ({ pane: pane.pane, tab: pane.tab })),
      spaces: runHost({ verb: "spaces" }).map((space) => ({
        machine: space.machine,
        tabs: space.tabs.map((tab) => ({ id: tab.id })),
      })),
    }),
    readShared: (key) => runHost({ verb: "shared", key }),
    setShared: (key, value) => {
      runHost({ verb: "setShared", key, value });
    },
    editorPanes,
    spaceOf,
    run: (name, args) => {
      runHost({ verb: "run", name, args });
    },
    openOverlay: (spec) => {
      runHost({ verb: "openOverlay", spec });
    },
    closeOverlay: (id) => {
      runHost({ verb: "closeOverlay", id });
    },
    makeHandles: makeEditorHandles,
  });
  return {
    program,
    options: {
      adapters,
      commandFailed,
      warn: (message) => log.write("editor-pane", message),
      started: (cx) => log.useSleep((ms) => cx.sleep(ms)),
    },
  };
});
