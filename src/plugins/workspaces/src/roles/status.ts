// The status role: the status bar as a program on the shared view loop. This is where the program meets Herdr: its readings
// read from Herdr's functions and its command runs through the host interpreter.
import { View } from "gpui-kit";
import { agents, panes, shared, spaces, terminals, theme, window } from "herdr";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { mount } from "@herdr-ade/view-program";
import { statusFacts, statusProgram, type StatusReads } from "#ui/status/index.ts";
import { roleWarning, startWarningLog } from "#adapters/host.ts";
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
      spaces(),
      shared(CHAT_PANES_SHARED),
    ),
};

export default mount(View, statusProgram(reads), {
  adapters: { run: hostAdapters.run },
  commandFailed: failTheTask,
  warn: roleWarning("status"),
  started: startWarningLog,
});
