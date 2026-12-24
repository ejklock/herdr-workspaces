// How much a draw of a long working conversation costs, counted in elements: Herdr stops a draw that takes about 50 ms, so
// the blocks of the conversation are mounted as views of their own and only the ones that changed are drawn again. The
// drawing runs on the recording stand-ins for the kit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, type ElementNode } from "@herdr-ade/view-program/testing";
import type { Element } from "gpui-kit";
import type { TextPart, ToolCallItem, ToolResult, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { Palette } from "@herdr-ade/look";
import { ConversationRows, Disclosure } from "#chat-view/rows.ts";
import type { ConversationLook } from "#kernel/options.ts";
import { BlockSlots } from "#ui/blocks/slots.ts";
import type { DrawEnv } from "#ui/conversation/view/draw.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { drawTurn } = await import("#ui/conversation/view/draw.ts");
const { div } = await import("gpui-kit");

const COMMAND = "cd src/plugins/agents && git status --short | grep -v '^R100' > /tmp/out; echo \"$HOME\" # done";
const PALETTE = new Palette({ foreground: "#e6e6e6", background: "#101010", accent: "#4f8cff", ansi10: "#22cc55" });

const ran: ToolResult = { body: [{ kind: "text", text: "one\ntwo" }], isError: false, images: [] };
const written = (text: string): TextPart => ({ kind: "text", text });
const COMMAND_VIEW: ToolView = {
  kind: "command",
  command: written(COMMAND),
  output: ["one", "two", "three", "four", "five", "six"].map(written),
  exitCode: 0,
};
const EDIT_VIEW: ToolView = {
  kind: "edit",
  change: "update",
  path: "/work/main.ts",
  added: 60,
  removed: 0,
  omitted: 0,
  hunks: [
    {
      oldStart: 1,
      newStart: 1,
      lines: Array.from({ length: 60 }, (_, at) => ({ op: "add", text: written(`line ${at}`) })),
    },
  ],
};

const call = (id: string, view: ToolView, result: ToolResult | null = ran): ToolCallItem => ({
  kind: "tool-call",
  id,
  callId: `call-${id}`,
  name: "Bash",
  input: {},
  result,
  view,
});

const fence = (code: string): TurnItem => ({
  kind: "agent-text",
  id: "text",
  body: [{ kind: "text", text: `Run:\n\n\`\`\`sh\n${code}\n\`\`\`` }],
});

const turnOf = (items: readonly TurnItem[]): Turn => ({
  id: "turn",
  items,
  startedAt: 0,
  endedAt: null,
  finished: false,
});

/** The elements of a drawn tree, those inside it included. */
const elementsIn = (node: ElementNode | string): number =>
  typeof node === "string" ? 1 : 1 + node.children.reduce((sum, child) => sum + elementsIn(child), 0);

/** A pane that draws a conversation over and over, its blocks in views that are marks, and which blocks each draw drew. */
function pane(look: ConversationLook = "terminal") {
  const blocks = new BlockSlots<{ mark: string; read: () => Element | undefined; release(): boolean }, Element>();
  const rows = new ConversationRows();
  const drawn: string[] = [];
  const shown = { disclosure: new Disclosure(), column: 700, palette: PALETTE };
  const env = (): DrawEnv => ({
    ...shown,
    look,
    mono: "",
    mounted: new Set(),
    heights: new Map(),
    entering: new Set(),
    toggle: () => undefined,
    measured: () => undefined,
    width: 700,
    columnMeasured: () => undefined,
    images: {
      stateOf: () => ({ kind: "loading" }),
      retry: () => undefined,
      isOpen: () => false,
      toggle: () => undefined,
      appeared: () => false,
    },
    block: (place, stamp, draw) => {
      const slot = blocks.slot(place, stamp, () => {
        drawn.push(place);
        return draw();
      });
      return slot !== undefined && "mark" in slot ? div().id(slot.mark) : slot;
    },
  });
  const host = {
    make: (read: () => Element | undefined) => {
      read();
      return { mark: "view", read, release: () => true };
    },
    refresh: ({ read }: { read: () => Element | undefined }) => void read(),
  };
  /** Draws the turn, then what the task after the draw does, and draws again when that asks for it. */
  const draw = (items: readonly TurnItem[]): { elements: number; drawn: string[] } => {
    drawn.length = 0;
    const once = (): number => {
      blocks.begin("dark");
      const turns = rows.of([turnOf(items)]);
      return turns.reduce((sum, turn) => sum + elementsIn(elementTree(drawTurn(env(), turn))), 0);
    };
    let elements = once();
    while (blocks.due()) if (blocks.settle(host)) elements = once();
    return { elements, drawn: [...drawn] };
  };
  return { draw, shown };
}

const commands = (count: number): TurnItem[] => Array.from({ length: count }, (_, at) => call(`c${at}`, COMMAND_VIEW));

describe("a draw of a long working conversation", () => {
  for (const look of ["terminal", "cards"] as const) {
    it(`mounts each command and change instead of drawing what it holds, in the ${look} look`, () => {
      const { draw } = pane(look);
      const few = draw([...commands(10), call("edit", EDIT_VIEW)]).elements;
      const many = draw([...commands(110), call("edit", EDIT_VIEW)]).elements;
      assert.ok(many - few <= 300, `100 commands more took ${many - few} elements`);
      assert.ok(few <= 60, `10 commands and a change took ${few} elements`);
    });
  }

  it("draws only what is new when the agent runs one more command", () => {
    const { draw } = pane();
    const items = [fence("ls"), ...commands(30), call("edit", EDIT_VIEW)];
    assert.equal(draw(items).drawn.length, 32);
    assert.deepEqual(draw(items).drawn, []);
    assert.deepEqual(draw([...items, call("new", COMMAND_VIEW, null)]).drawn, ["call-new"]);
    assert.deepEqual(draw([...items, call("new", COMMAND_VIEW)]).drawn, ["call-new"]);
  });

  it("draws again the one block whose rest was opened", () => {
    const { draw, shown } = pane();
    const items = [...commands(3), call("edit", EDIT_VIEW)];
    draw(items);
    shown.disclosure = shown.disclosure.toggled({ id: "c1#output", defaultOpen: false });
    assert.deepEqual(draw(items).drawn, ["call-c1"]);
    shown.disclosure = shown.disclosure.toggled({ id: "edit#more", defaultOpen: false });
    assert.deepEqual(draw(items).drawn, ["edit-edit"]);
  });

  it("draws the commands again at a new column width, which their lines break to, and a change as it was", () => {
    const { draw, shown } = pane();
    const items = [fence("ls"), ...commands(2), call("edit", EDIT_VIEW)];
    draw(items);
    shown.column = 400;
    assert.deepEqual(draw(items).drawn, ["text-text-shell-1", "call-c0", "call-c1"]);
  });

  it("draws a shell fence again as the agent writes it", () => {
    const { draw } = pane();
    draw([fence("ls"), ...commands(1)]);
    assert.deepEqual(draw([fence("ls -la"), ...commands(1)]).drawn, ["text-text-shell-1"]);
  });
});
