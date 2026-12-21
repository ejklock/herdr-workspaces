// The spaces role: the spaces list as a program on the shared loop. Each copy follows the workspace store through a source of
// the program, so the program is started when the copy starts and the source ends with it.

import { programDelegate, startProgram } from "@herdr-ade/view-program";
import { roleWarning, startWarningLog } from "#adapters/host.ts";
import { spacesAdapters, spacesCommandFailed, spacesReads } from "#adapters/spaces.ts";
import { spacesProgram } from "#ui/spaces/program.ts";

export default programDelegate("the spaces list", (props, cx) =>
  startProgram(
    spacesProgram(spacesReads),
    {
      adapters: spacesAdapters,
      commandFailed: spacesCommandFailed,
      warn: roleWarning("spaces"),
      started: startWarningLog,
    },
    props,
    cx,
  ),
);
