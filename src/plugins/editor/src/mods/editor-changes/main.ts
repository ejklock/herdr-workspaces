// The focused pane's repository: the current branch, the changed files with a commit box above a draggable divider, and its sections
// below it. The entry is where the list's upper column (its files, the commit's files, the commit box) meets Herdr: its readings read
// the theme and the shared values, and its commands run through the host interpreter. With `props().role` of "confirm" or "menu" the
// same mod is a confirmation dialog or a row's popup menu.
import { LogWriter } from "@herdr-ade/kernel";
import { themeHexColors } from "@herdr-ade/look";
import { startProgram } from "@herdr-ade/view-program";
import { hostExec, runHost } from "#adapters/host.ts";
import { SMART_COMMIT_KEY, routerOf } from "#list/main.ts";
import { changesPanel, commandFailed } from "#ui/changes-list/index.ts";
import { makeChangesHandles } from "#ui/changes-list/view/handles.ts";

/** The window's log for what the loop has to warn about, in `logs/editor.log` of the app home. */
const log = new LogWriter(
  {
    appHome: () => runHost({ verb: "appHome" }),
    readTextFile: (path) => runHost({ verb: "readTextFile", path }),
    writeTextFile: (path, text, expected) => runHost({ verb: "writeTextFile", path, text, expected }),
  },
  "editor.log",
);

export default routerOf((seam) => {
  const { program, adapters, press } = changesPanel({
    seam,
    exec: hostExec,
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
    makeHandles: () => makeChangesHandles(),
  });
  return {
    start: (cx) =>
      startProgram(
        program,
        {
          adapters,
          commandFailed,
          warn: (message) => log.write("changes-list", message),
          started: (startedCx) => log.useSleep((ms) => startedCx.sleep(ms)),
        },
        undefined,
        cx,
      ),
    press,
  };
});
