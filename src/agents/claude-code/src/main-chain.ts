// The one rule of which lines of a Claude Code transcript belong to the conversation itself, shared by every reader of
// the transcript.
import { isName, type Fields } from "@herdr-ade/agent-port";

/**
 * Whether a line belongs to the conversation, and not to a teammate's or, in a session's transcript, to a sub-agent's.
 *
 * @param {Fields} line - One parsed transcript line.
 * @param {boolean} [subAgent=false] - Whether the transcript is a sub-agent's own, whose lines are the conversation.
 * @returns {boolean} True for a line of the conversation; a `teamName` makes it a teammate's in either transcript, and
 *   `isSidechain` makes it a sub-agent's only when it is the boolean true.
 */
export const isMainChain = (line: Fields, subAgent = false): boolean =>
  (subAgent || line.isSidechain !== true) && !isName(line.teamName);
