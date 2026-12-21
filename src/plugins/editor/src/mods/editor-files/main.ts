// A lazy file browser for the focused pane's folder; a click on a file opens it in an editor pane. The entry is where the file
// tree's program meets Herdr: its readings read the focus, the spaces and the look, and its commands run through the host interpreter.
import { LogWriter } from "@herdr-ade/kernel";
import { mount } from "@herdr-ade/view-program";
import { hostExec, runHost } from "#adapters/host.ts";
import type { TreeClaims } from "#files/tree.ts";
import { commandFailed, fileTree } from "#ui/file-tree/index.ts";
import { HostView } from "#ui/file-tree/view/host-view.ts";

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

const { program, adapters } = fileTree({
  readWhere: () => {
    const focus = runHost({ verb: "focused" });
    const pane = focus?.pane ? runHost({ verb: "panes" }).find((p) => p.pane === focus.pane) : undefined;
    const space = runHost({ verb: "spaces" }).find((s) => s.active);
    return {
      pane: pane && { pane: pane.pane, ...(pane.mod === undefined ? {} : { mod: pane.mod }), cwd: pane.cwd },
      focused: focus && { pane: focus.pane, terminal: focus.terminal, cwd: focus.cwd },
      space: space && { folder: space.folder, machine: space.machine },
    };
  },
  readLook: () => ({ theme: runHost({ verb: "theme" }), dark: Boolean(runHost({ verb: "settings" })["dark"]) }),
  watchFolder: (root) => {
    const watch = runHost({ verb: "watchFolder", path: root });
    return { wake: watch, cancel: () => watch.cancel() };
  },
  exec: hostExec,
  isWindows: () => runHost({ verb: "window" })?.platform === "windows",
  readPlacement: () => {
    const focus = runHost({ verb: "focused" });
    return {
      panes: runHost({ verb: "panes" }),
      claims: (runHost({ verb: "shared", key: EDITOR_CLAIMS_KEY }) ?? {}) as TreeClaims,
      focused: focus ? { tab: focus.tab, pane: focus.pane } : undefined,
    };
  },
  run: (name, args) => {
    runHost({ verb: "run", name, args });
  },
});

export default mount(HostView, program, {
  adapters,
  commandFailed,
  warn: (message) => log.write("file-tree", message),
  started: (cx) => log.useSleep((ms) => cx.sleep(ms)),
});
