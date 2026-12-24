// The focused pane's repository: the current branch, the changed files with a commit box above a draggable divider, and its sections
// below it. The entry is where the list's program meets Herdr: its readings read the focus, the theme and the shared values, its folder
// watch is Herdr's, and its commands run through the host interpreter. With `props().role` of "confirm" or "menu" the same mod is a
// confirmation dialog or a row's popup menu (both live in `list/dialogs.ts`).
import { LogWriter } from "@herdr-ade/kernel";
import { themeHexColors } from "@herdr-ade/look";
import { programDelegate, startProgram } from "@herdr-ade/view-program";
import { readFocusedPlace } from "#adapters/focused-place.ts";
import { hostExec, runHost } from "#adapters/host.ts";
import { readShown } from "#adapters/shown.ts";
import { Confirm, Menu } from "#list/dialogs.ts";
import { panelLocation } from "#list/target.ts";
import { changesPanel, commandFailed, type Place } from "#ui/changes-list/index.ts";
import { makeChangesHandles } from "#ui/changes-list/view/handles.ts";
import { routerOf } from "#ui/changes-list/view/router.ts";

/** The shared key that remembers "Always": once true, Commit with nothing staged stages all without asking. */
const SMART_COMMIT_KEY = "editor-changes.smart-commit";

/** The window's log for what the loop has to warn about, in `logs/editor.log` of the app home. */
const log = new LogWriter(
  {
    appHome: () => runHost({ verb: "appHome" }),
    readTextFile: (path) => runHost({ verb: "readTextFile", path }),
    writeTextFile: (path, text, expected) => runHost({ verb: "writeTextFile", path, text, expected }),
  },
  "editor.log",
);

let lastTerminal: { space: string; at: Place } | undefined;

/** Where the focus is: the folder and the machine the list shows. */
function readPlace(): Place {
  const { focus, pane, space } = readFocusedPlace();
  const on =
    focus?.pane === null
      ? focus.terminal?.includes("/")
        ? (focus.terminal.split("/")[0] ?? null)
        : null
      : (space?.machine ?? null);
  const read = { cwd: pane?.cwd || focus?.cwd || space?.folder, on };
  const { at, last } = panelLocation(focus, read, lastTerminal);
  lastTerminal = last;
  return at;
}

/** The Changes list: one program for each view that starts. */
const Changes = programDelegate("the changes list", (props, cx) => {
  const { program, adapters } = changesPanel({
    exec: hostExec,
    readPlace,
    watchFolder: (path) => runHost({ verb: "watchFolder", path }),
    watchesGitOutside: () => runHost({ verb: "window" })?.platform === "linux",
    readShown: () => readShown("editor-changes"),
    readColors: () => themeHexColors(runHost({ verb: "theme" })),
    readAlways: () => runHost({ verb: "shared", key: SMART_COMMIT_KEY }) === true,
    rememberAlways: () => {
      runHost({ verb: "setShared", key: SMART_COMMIT_KEY, value: true });
    },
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
    openOverlay: (spec) => {
      runHost({ verb: "openOverlay", spec });
    },
    makeHandles: makeChangesHandles,
  });
  return startProgram(
    program,
    {
      adapters,
      commandFailed,
      warn: (message) => log.write("changes-list", message),
      started: (startedCx) => log.useSleep((ms) => startedCx.sleep(ms)),
    },
    props,
    cx,
  );
});

export default routerOf(
  (given) => (given?.role === "confirm" ? new Confirm() : given?.role === "menu" ? new Menu() : new Changes()),
  () => runHost({ verb: "props" }),
);
