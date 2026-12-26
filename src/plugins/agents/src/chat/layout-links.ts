// Which terminal a chat pane stands in for, as the core of its machine holds it. The app's own files hold the same as pairs
// and may lose them; the layout a core saves names each chat pane with the props its split gave it. Pure: it imports no
// Herdr and no kit.
import { CHAT_MOD, type PaneRow } from "./pane-swap.ts";

/** What the layout says of one chat pane: its terminal; none for a pane that stands in for no terminal, as a sub-agent's. */
export type PaneLink = { readonly terminal?: string };

/**
 * Prints the layout the core that runs it holds: herdr-core 0.1.23 gives a document by `doc.get` only over
 * `hc connect`, one JSON-RPC message a line, and keeps the app's under the name `herdr-app`. A core that launchd started has
 * no `~/.local/bin` in its PATH, where `hc` is installed.
 */
const PRINT_LAYOUT =
  'PATH="$PATH:$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin"; ' +
  `printf '%s\\n' '{"jsonrpc":"2.0","id":1,"method":"doc.get","params":{"name":"herdr-app"}}' | hc connect`;

/**
 * The `hc` arguments that print the layout a machine's core holds.
 *
 * @param {string | null} machine - The machine's name; null for this computer.
 * @returns {string[]} The arguments; the program they run is ended after 10 seconds.
 */
export const layoutArgs = (machine: string | null): string[] => [
  "exec",
  ...(machine === null ? [] : ["--on", machine]),
  "--timeout",
  "10",
  "--",
  "sh",
  "-c",
  PRINT_LAYOUT,
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The records of a list; none for anything else. */
const records = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

/** The id a core gives a terminal or a pane: the app puts the machine's name before it, as the machine is named there. */
const bareId = (address: string): string => address.slice(address.lastIndexOf("/") + 1);

/** The answer's value. */
function valueOf(text: string): unknown {
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new Error("the core did not answer with a layout");
  }
  if (isRecord(answer) && isRecord(answer["result"])) return answer["result"]["value"];
  const error = isRecord(answer) && isRecord(answer["error"]) ? answer["error"]["message"] : undefined;
  throw new Error(typeof error === "string" ? error : "the core did not answer with a layout");
}

/** What a chat pane's props say of it. */
function linkOf(props: unknown): PaneLink {
  if (!isRecord(props) || "subAgent" in props || typeof props["terminal"] !== "string") return {};
  return { terminal: bareId(props["terminal"]) };
}

/**
 * The chat panes of a layout.
 *
 * @param {string} text - What `layoutArgs` printed.
 * @returns {ReadonlyMap<string, PaneLink>} Each chat pane's id and its terminal's, both as the core gives them, with no
 *   machine; none for a layout never written or of another shape.
 * @throws {Error} When the text is not a core's answer, or is the error it answered with.
 */
export function layoutLinks(text: string): ReadonlyMap<string, PaneLink> {
  const value = valueOf(text);
  const links = new Map<string, PaneLink>();
  const spaces = isRecord(value) ? records(value["spaces"]) : [];
  const left: unknown[] = spaces.flatMap((space) => records(space["tabs"])).map((tab) => tab["root"]);
  while (left.length > 0) {
    const node = left.pop();
    if (!isRecord(node)) continue;
    left.push(...records(node["children"]));
    const { id, content } = node;
    if (typeof id === "string" && isRecord(content) && content["mod"] === CHAT_MOD)
      links.set(id, linkOf(content["props"]));
  }
  return links;
}

/**
 * What a layout says of some panes, with the addresses the app lists them by. A core holds only its own terminals, so the
 * terminal is on the pane's machine whatever that machine was called where the chat was opened.
 *
 * @param {string} text - What `layoutArgs` printed on the machine.
 * @param {string | null} machine - The machine's name; null for this computer.
 * @param {readonly string[]} panes - The addresses of the panes, all of that machine.
 * @returns {ReadonlyMap<string, PaneLink>} Each pane the layout holds, with its link.
 * @throws {Error} When the text is not a layout.
 */
export function linksOnMachine(
  text: string,
  machine: string | null,
  panes: readonly string[],
): ReadonlyMap<string, PaneLink> {
  const held = layoutLinks(text);
  return new Map(
    panes.flatMap((pane): [string, PaneLink][] => {
      const link = held.get(bareId(pane));
      if (link === undefined) return [];
      const { terminal } = link;
      return [[pane, terminal === undefined || machine === null ? link : { terminal: `${machine}/${terminal}` }]];
    }),
  );
}

/**
 * The chat panes listed that no pair names: one whose pair was lost, one another window opened, or a sub-agent's.
 *
 * @param {readonly PaneRow[]} panes - Every pane, as listed now.
 * @param {ReadonlyMap<string, string>} chats - Each chat pane the toggle knows, with its terminal.
 * @returns {readonly string[]} Their ids, in the order listed.
 */
export const strayChats = (panes: readonly PaneRow[], chats: ReadonlyMap<string, string>): readonly string[] =>
  panes.filter(({ pane, mod }) => mod === CHAT_MOD && !chats.has(pane)).map(({ pane }) => pane);

/**
 * The pairs found again: each stray chat pane with the terminal its layout names, unless that terminal has a pane or
 * another chat pane, where it is in its place already.
 *
 * @param {readonly string[]} strays - The chat panes no pair names.
 * @param {object} seen - What is known now.
 * @param {readonly PaneRow[]} seen.panes - Every pane, as listed now.
 * @param {ReadonlyMap<string, string>} seen.chats - Each chat pane the toggle knows, with its terminal.
 * @param {ReadonlyMap<string, PaneLink>} seen.links - What the layouts read so far say of each chat pane.
 * @returns {readonly (readonly [string, string])[]} The [chat pane, terminal] pairs.
 */
export function foundAgain(
  strays: readonly string[],
  {
    panes,
    chats,
    links,
  }: {
    readonly panes: readonly PaneRow[];
    readonly chats: ReadonlyMap<string, string>;
    readonly links: ReadonlyMap<string, PaneLink>;
  },
): readonly (readonly [string, string])[] {
  const placed = new Set<string | null>([...panes.map(({ terminal }) => terminal), ...chats.values()]);
  return strays.flatMap((pane): (readonly [string, string])[] => {
    const terminal = links.get(pane)?.terminal;
    if (terminal === undefined || placed.has(terminal)) return [];
    placed.add(terminal);
    return [[pane, terminal]];
  });
}
