// The spaces and the panes as the sidebar lists them, with what Herdr stops telling once an agent is shown as a chat.
import { panes, shared, spaces, terminals } from "herdr";
import { CHAT_FOLDERS_SHARED, CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { withChatFolders, withChatNames, type ChatReads } from "#kernel/chat-places.ts";

const chats: ChatReads = {
  terminals,
  chatPanes: () => shared(CHAT_PANES_SHARED),
  chatFolders: () => shared(CHAT_FOLDERS_SHARED),
};

/**
 * The spaces Herdr lists, each with the name it has while its agent is shown as a terminal.
 *
 * @returns {Readonly<ReturnType<typeof spaces>>} The spaces, in order.
 */
export const listedSpaces = (): Readonly<ReturnType<typeof spaces>> => withChatNames(spaces(), { ...chats, panes });

/**
 * The panes Herdr lists, each chat with the folder its agent works in.
 *
 * @returns {Readonly<ReturnType<typeof panes>>} The panes, in order.
 */
export const listedPanes = (): Readonly<ReturnType<typeof panes>> => withChatFolders(panes(), chats);
