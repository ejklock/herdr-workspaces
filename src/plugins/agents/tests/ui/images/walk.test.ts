// The pictures a frame of the chat shows, listed before it is built, held against what building that frame asks about:
// the drawing runs on the recording stand-ins for the kit, and each picture it draws reads its state once.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
// oxlint-disable-next-line import/no-unassigned-import -- the import is for its effect: it registers the kit's stand-ins
import "@herdr-ade/view-program/testing";
import type { ImageReference, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { Palette } from "@herdr-ade/look";
import { ConversationRows, Disclosure, type ChatRows, type ChatRow } from "../../../src/chat-view/rows.ts";
import { promptOf } from "../../../src/chat-view/subagent-lines.ts";
import type { DrawEnv } from "../../../src/ui/conversation/view/draw.ts";
import type { ConversationLook, ToolCallsShown } from "../../../src/kernel/options.ts";
import { picturesShown } from "../../../src/ui/images/walk.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { drawTurn } = await import("../../../src/ui/conversation/view/draw.ts");

/** A picture told apart from every other by where its text starts. */
const picture = (at: number): ImageReference => ({
  kind: "image",
  line: at,
  start: at,
  end: at + 10,
  mediaType: "image/png",
  bytes: 12,
});

const person = (id: string, ...at: number[]): TurnItem => ({
  kind: "person",
  id,
  body: [{ kind: "text", text: "look" }],
  images: at.map(picture),
});

const said = (id: string): TurnItem => ({ kind: "agent-text", id, body: [{ kind: "text", text: "Done." }] });

/** A call whose result holds those pictures; `null` for a call that still runs. */
const call = (id: string, at: readonly number[] | null, view: ToolView = { kind: "other" }): ToolCallItem => ({
  kind: "tool-call",
  id,
  callId: `call-${id}`,
  name: "Read",
  input: {},
  result: at === null ? null : { body: [], isError: false, images: at.map(picture) },
  view,
});

const turn = (items: readonly TurnItem[], finished = false): Turn => ({
  id: items[0]?.id ?? "turn",
  items,
  startedAt: 0,
  endedAt: 1000,
  finished,
});

const rowsOf = (turns: readonly Turn[], shown: ToolCallsShown = "automatic"): ChatRows =>
  new ConversationRows().of(turns, shown);

/** What a pane keeps from one frame to the next: what the person opened and what was drawn open before. */
type Pane = { disclosure: Disclosure; readonly mounted: Set<string> };

const newPane = (): Pane => ({ disclosure: new Disclosure(), mounted: new Set() });

const PALETTE = new Palette({ foreground: "#e6e6e6", background: "#101010", muted: "#8a8a8a", accent: "#4f8cff" });

/** Where each picture's text starts, for those the drawing of the turns asks about, in the order asked. */
function drawnPictures(turns: ChatRows, pane: Pane, look: ConversationLook): number[] {
  const asked: number[] = [];
  const env: DrawEnv = {
    palette: PALETTE,
    look,
    mono: "",
    disclosure: pane.disclosure,
    mounted: pane.mounted,
    heights: new Map(),
    entering: new Set(),
    toggle: () => undefined,
    measured: () => undefined,
    width: 700,
    column: 700,
    columnMeasured: () => undefined,
    images: {
      stateOf: (reference) => {
        asked.push(reference.start);
        return { kind: "loading" };
      },
      retry: () => undefined,
      isOpen: () => false,
      toggle: () => undefined,
      appeared: () => false,
    },
  };
  for (const shown of turns) drawTurn(env, shown);
  return asked;
}

/**
 * Lists the pictures of the next frame of the pane, then builds that frame, and holds both against `expected`: the list
 * is made first, as the drawing marks what it mounted.
 */
function frameShows(
  turns: ChatRows,
  pane: Pane,
  expected: readonly number[],
  look: ConversationLook = "terminal",
): void {
  const listed = picturesShown({ turns, disclosure: pane.disclosure, mounted: pane.mounted });
  assert.deepEqual(
    listed.map((reference) => reference.start),
    expected,
    "the pictures listed before the frame is built",
  );
  assert.deepEqual(drawnPictures(turns, pane, look), expected, "the pictures the drawing asked about");
}

/** The row of that kind among the turns' rows and the rows folded under them. */
function rowOf<Kind extends "worked" | "tool-group">(turns: ChatRows, kind: Kind): Extract<ChatRow, { kind: Kind }> {
  const rows = turns.flatMap((shown) =>
    shown.rows.flatMap((row): ChatRow[] => (row.kind === "worked" ? [row, ...row.rows] : [row])),
  );
  const found = rows.find((row): row is Extract<ChatRow, { kind: Kind }> => row.kind === kind);
  assert.ok(found !== undefined, `the turns have no ${kind} row`);
  return found;
}

describe("the pictures a frame shows", () => {
  it("are those of a message in the order attached, turn by turn", () => {
    const turns = rowsOf([turn([person("p1", 300, 100, 200)]), turn([person("p2", 50)])]);

    frameShows(turns, newPane(), [300, 100, 200, 50]);
  });

  it("hold none of a folded result until it is opened, and keep it once the result is closed again", () => {
    const turns = rowsOf([turn([person("p1", 1), call("c1", [2, 3]), said("a1")], true)], "closed");
    const pane = newPane();
    frameShows(turns, pane, [1]);

    pane.disclosure = pane.disclosure.toggled(rowOf(turns, "worked"));
    frameShows(turns, pane, [1]);
    pane.disclosure = pane.disclosure.toggled(rowOf(turns, "tool-group"));
    frameShows(turns, pane, [1, 2, 3]);

    pane.disclosure = pane.disclosure.toggled(rowOf(turns, "tool-group"));
    pane.disclosure = pane.disclosure.toggled(rowOf(turns, "worked"));
    frameShows(turns, pane, [1, 2, 3]);
  });

  it("hold none of a group opened inside worked turns that were never opened", () => {
    const turns = rowsOf([turn([person("p1", 1), call("c1", [2]), said("a1")], true)]);
    const pane = newPane();
    pane.disclosure = pane.disclosure.toggled(rowOf(turns, "tool-group"));

    frameShows(turns, pane, [1]);
  });

  for (const look of ["terminal", "cards"] as const)
    it(`are the same in the ${look} look, call by call`, () => {
      const turns = rowsOf([turn([person("p1", 9), call("c1", [8, 7]), call("c2", [6]), said("a1"), call("c3", [5])])]);

      frameShows(turns, newPane(), [9, 8, 7, 6, 5], look);
    });

  it("leave out a call that still runs and has no result", () => {
    const turns = rowsOf([turn([person("p1"), call("c1", null), call("c2", [4])])]);

    frameShows(turns, newPane(), [4]);
  });

  it("leave out a change to a file, whose result's pictures are not drawn", () => {
    const edit: ToolView = {
      kind: "edit",
      path: "/work/notes.txt",
      change: "update",
      hunks: [],
      added: 0,
      removed: 0,
      omitted: 0,
    };
    const turns = rowsOf([turn([person("p1", 1), call("c1", [2], edit), call("c2", [3])])]);

    frameShows(turns, newPane(), [1, 3]);
  });

  it("follow the tool calls option of each frame, and keep a result once it was drawn open", () => {
    const conversation = [turn([person("p1", 1), call("c1", [2]), said("a1")])];
    const pane = newPane();
    frameShows(rowsOf(conversation, "closed"), pane, [1]);
    frameShows(rowsOf(conversation, "open"), pane, [1, 2]);
    frameShows(rowsOf(conversation, "closed"), pane, [1, 2]);
  });

  it("are those of a sub-agent's turns without its prompt's, which its card shows as text", () => {
    const split = promptOf(rowsOf([turn([person("p1", 1), call("c1", [2])])]));

    frameShows(split.turns, newPane(), [2]);
  });

  it("are none for a frame with no turns: no conversation, a sub-agent not read yet or a pane still finding it", () => {
    frameShows([], newPane(), []);
    frameShows(promptOf(rowsOf([])).turns, newPane(), []);
  });

  it("list a picture drawn twice in one frame both times", () => {
    const turns = rowsOf([turn([person("p1", 1, 1)]), turn([person("p2"), call("c1", [1])])]);

    frameShows(turns, newPane(), [1, 1, 1]);
  });
});
