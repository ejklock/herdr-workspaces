// The chat toggle: the chat.toggle key turns the focused terminal pane into that terminal's chat in the same place, and a
// focused chat pane back into its terminal; every other pane of the tab keeps what it shows. The chat button in a pane's
// header sends chat.pane:<pane>, which does the same for that pane whichever pane has the focus, and the chat view's
// Terminal button sends chat.back:<terminal>, which turns that terminal's chat pane back.
// The block takes no room and draws nothing: Herdr runs a mod only in a layout block. It shares which pane header shows a
// chat button, and keeps which chat pane it opened for which terminal, stored so a restart that keeps the pane ids still
// knows them; a chat pane neither names is looked up in the layout its machine's core holds. Before it parks a terminal or closes a chat pane it stores that it is about to, and the next instance of the
// block gives its pane back to a terminal a mods reload left with neither its pane nor a chat pane.
import {
  appHome,
  focused,
  hc,
  keys,
  machines,
  nextCommand,
  notify,
  panes,
  readTextFile,
  run,
  setShared,
  shared,
  terminals,
  writeTextFile,
} from "herdr";
import { LogWriter } from "@herdr-ade/kernel";
import { mountEachCopy } from "@herdr-ade/view-program";
import { toggleAdapters } from "#adapters/chat-toggle.ts";
import { chatToggle } from "#ui/chat-toggle/program.ts";
import { HostView } from "#ui/chat-toggle/view.ts";

export default mountEachCopy(HostView, () => {
  /** The toggle's lines in `logs/chat-toggle.log`, a file of its own; a write is never waited for. */
  const log = new LogWriter({ appHome, readTextFile: (path) => readTextFile(path), writeTextFile }, "chat-toggle.log");
  const say = (line: string): void => log.write("chat-toggle", line);
  const { world, adapters } = toggleAdapters({
    storage: localStorage,
    shared,
    setShared,
    panes,
    focused,
    terminals: () => terminals().map((row) => String(row.address)),
    machines,
    keys,
    hc,
    nextCommand,
    run,
    notify,
    log: say,
  });
  return {
    program: chatToggle(world),
    options: {
      adapters,
      commandFailed: (_command, error) => ({
        type: "commandFailed" as const,
        why: error instanceof Error ? error.message : String(error),
      }),
      warn: say,
      started: (cx) => log.useSleep((ms) => cx.sleep(ms)),
    },
  };
});
