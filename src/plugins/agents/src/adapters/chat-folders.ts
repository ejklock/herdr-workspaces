// Tells the other mods where the agent behind a chat works, through a shared value. It imports nothing from Herdr or the kit, so a node
// test runs it against a shared value that is a fake.
import { CHAT_FOLDERS_SHARED, withChatFolder } from "@herdr-ade/kernel";

/** What telling a folder reaches of the host. */
export type FolderHost = {
  readonly shared: (key: string) => unknown;
  readonly setShared: (key: string, value: unknown) => unknown;
  readonly terminals: () => readonly { readonly address: string }[];
  /** Where the line about a value that could not be read or written goes. */
  readonly report: (message: string) => void;
};

/**
 * Makes what shares the folder a terminal's agent works in. The value is read afresh and written in one synchronous turn, so what another
 * chat told stays, and only when the folder moved: a write redraws every view that reads it. The terminals are listed only then.
 *
 * @param {FolderHost} host - The shared values and the terminals.
 * @returns {(terminal: string, folder: string) => void} Shares a terminal's folder; never throws.
 */
export function folderTeller(host: FolderHost): (terminal: string, folder: string) => void {
  return (terminal, folder) => {
    try {
      let open: ReadonlySet<string> | undefined;
      const next = withChatFolder(host.shared(CHAT_FOLDERS_SHARED), terminal, folder, (other) => {
        open ??= new Set(host.terminals().map(({ address }) => address));
        return open.has(other);
      });
      if (next !== undefined) host.setShared(CHAT_FOLDERS_SHARED, next);
    } catch (error) {
      host.report(`The folder of ${terminal} was not shared: ${String(error)}`);
    }
  };
}
