// The search of the Workspaces sidebar: a query box with match case, whole word and regular expression toggles, include and exclude
// globs, and expandable replace controls. It searches the focused space's folder 300 ms after the last change, previews matches or
// replace diffs in editor-diff, and replaces per match, per file, or across all results while skipping unsaved open editor files.
// The entry is where the search's program meets Herdr: its readings read the focused space and the theme, and its commands run
// through the host interpreter.
import { LogWriter } from "@herdr-ade/kernel";
import { mountEachCopy } from "@herdr-ade/view-program";
import { hostExec, hostReadTextFile, hostWriteTextFile, runHost } from "#adapters/host.ts";
import { commandFailed, searchPane } from "#ui/search/index.ts";
import { makeSearchHandles } from "#ui/search/view/handles.ts";
import { HostView } from "#ui/search/view/host-view.ts";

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
  const { program, adapters } = searchPane({
    readPlace: () => {
      const all = runHost({ verb: "spaces" });
      const id = runHost({ verb: "focused" })?.space;
      const space = all.find((s) => s.id === id) ?? all.find((s) => s.active);
      return space && space.folder ? { root: space.folder, on: space.machine } : undefined;
    },
    readTheme: () => runHost({ verb: "theme" }),
    exec: hostExec,
    readTextFile: hostReadTextFile,
    writeTextFile: hostWriteTextFile,
    hc: (args) => runHost({ verb: "hc", args }),
    readShared: (key) => runHost({ verb: "shared", key }),
    setShared: (key, value) => {
      runHost({ verb: "setShared", key, value });
    },
    readFocus: () => runHost({ verb: "focused" }),
    readSpaces: () => runHost({ verb: "spaces" }),
    readPanes: () => runHost({ verb: "panes" }),
    run: (name, args) => {
      runHost({ verb: "run", name, args });
    },
    makeHandles: makeSearchHandles,
  });
  return {
    program,
    options: {
      adapters,
      commandFailed,
      warn: (message) => log.write("search", message),
      started: (cx) => log.useSleep((ms) => cx.sleep(ms)),
    },
  };
});
