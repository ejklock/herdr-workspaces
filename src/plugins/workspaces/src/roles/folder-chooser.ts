// The folder chooser role: the dialog that lists a remote machine's folders and makes a space in the one chosen, as a program
// on the shared view loop. This is where the program meets Herdr: its theme is read from Herdr, its listings run through the
// host interpreter, and its path field is the kit's own.
import { theme } from "herdr";
import { programDelegate, startProgram } from "@herdr-ade/view-program";
import { roleWarning, runHost } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import { makeFieldHandles } from "#ui/field/view/handles.ts";
import { folderChooser } from "#ui/folder-chooser/index.ts";
import { START_FOLDER } from "#ui/folder-chooser/model.ts";

export default programDelegate("the folder chooser", (props, cx) => {
  const { program, adapters } = folderChooser({
    theme: () => theme(),
    exec: (command, args, options) => runHost({ verb: "exec", command, args, options }),
    makeHandles: (handlesCx) => makeFieldHandles(handlesCx, START_FOLDER),
  });
  return startProgram(
    program,
    {
      adapters: { ...hostAdapters, ...adapters },
      commandFailed: failTheTask,
      warn: roleWarning("folder-chooser"),
    },
    props,
    cx,
  );
});
