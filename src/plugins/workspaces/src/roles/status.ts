// The status role: the status bar as a program on the shared view loop. This is where the program meets Herdr: its readings
// read from Herdr's functions and its command runs through the host interpreter.
import { agents, panes, shared, terminals, theme, window } from "herdr";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { programDelegate, startProgram } from "@herdr-ade/view-program";
import { PROJECT_FOCUS_KEY } from "#kernel/focus.ts";
import { SPACE_REPOS_KEY } from "#kernel/project-spaces.ts";
import { statusFacts, statusProgram, type StatusReads } from "#ui/status/index.ts";
import { roleWarning, startWarningLog } from "#adapters/host.ts";
import { listedSpaces } from "#adapters/space-list.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

const reads: StatusReads = {
  theme: () => theme() as Theme,
  platform: () => window()?.platform ?? null,
  // `terminals()` lists plain records, each with the address and the state the status bar reads.
  facts: () =>
    statusFacts(
      agents(),
      terminals() as unknown as Parameters<typeof statusFacts>[1],
      panes(),
      listedSpaces(),
      shared(CHAT_PANES_SHARED),
      shared(PROJECT_FOCUS_KEY),
      shared(SPACE_REPOS_KEY),
    ),
};

const program = statusProgram(reads);

export default programDelegate("the status bar", (props, cx) =>
  startProgram(
    program,
    {
      adapters: { run: hostAdapters.run },
      commandFailed: failTheTask,
      warn: roleWarning("status"),
      started: startWarningLog,
    },
    props,
    cx,
  ),
);
