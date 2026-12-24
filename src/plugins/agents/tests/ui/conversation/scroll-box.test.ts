// The boxes of the chat that scroll past a height, on the recording stand-ins for the kit: where each is limited, and which
// of a box and the conversation around it a turn of the wheel moves.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { Palette } from "@herdr-ade/look";
import { Disclosure, type ToolCallRow } from "#chat-view/rows.ts";
import "./bench-mounted.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { commandBlock } = await import("#ui/conversation/view/draw-shell.ts");
const { drawToolCall } = await import("#ui/conversation/view/draw-tools.ts");
const { drawCardsToolCall } = await import("#ui/conversation/view/draw-cards.ts");
const { drawQueued } = await import("#ui/conversation/view/draw.ts");
const { drawRequestCard } = await import("#ui/request/view/draw-request.ts");
const { ScrollHandle } = await import("./bench-base.ts");

type ShellEnv = Parameters<typeof commandBlock>[0];
type RequestEnv = Parameters<typeof drawRequestCard>[0];
type QueueEnv = Parameters<typeof drawQueued>[0];
type Scrolls = NonNullable<ShellEnv["scrolls"]>;

const palette = new Palette({ foreground: "#e6e6e6", background: "#101010" });
const LINES = Array.from({ length: 60 }, (_, index) => `line ${index}`);
const nothing = (): undefined => undefined;

const env = (scrolls?: Scrolls): ShellEnv => ({
  palette,
  mono: "",
  column: 900,
  disclosure: new Disclosure(),
  toggle: nothing,
  ...(scrolls === undefined ? {} : { scrolls }),
});

const call: ToolCallRow = {
  kind: "tool-call",
  id: "c1",
  name: "Fetch",
  content: { kind: "input", input: "{}" },
  result: { text: LINES.join("\n"), failed: false, images: [] },
} as unknown as ToolCallRow;

const shell = (scrolls?: Scrolls) =>
  commandBlock(
    env(scrolls),
    "c1",
    "cat log",
    { lines: LINES, failed: false, fold: { id: "c1#output", defaultOpen: false }, more: 0 },
    0,
  );

const planCard = () =>
  drawRequestCard({
    palette,
    mono: "",
    request: { kind: "plan", title: "Ready?", plan: LINES.join("\n"), options: [], keys: {} },
    ui: { at: 0, chosen: new Set(), own: "" },
  } as unknown as RequestEnv);

const queue = () =>
  drawQueued({ palette, width: 900 } as unknown as QueueEnv, [
    { id: "q1", text: "later", files: [], state: "waiting" } as unknown as Parameters<typeof drawQueued>[1][number],
  ])[0];

const tree = (element: unknown): ElementNode => {
  const node = elementTree(element as Parameters<typeof elementTree>[0]);
  assert.ok(typeof node !== "string");
  return node;
};

const has = (node: ElementNode, name: string): boolean => node.calls.some((made) => made.name === name);
const idOf = (node: ElementNode): unknown => node.calls.find((made) => made.name === "id")?.args[0];

/** The box around the area with this id, and the area. */
function boxOf(root: ElementNode, id: string): { box: ElementNode; area: ElementNode } {
  const isArea = (child: ElementNode | string): child is ElementNode => typeof child !== "string" && idOf(child) === id;
  const box = findNode(root, (node) => node.children.some(isArea));
  const area = box?.children.find(isArea);
  assert.ok(box !== undefined && area !== undefined, `nothing is drawn as ${id}`);
  return { box, area };
}

describe("a box that scrolls past a height", () => {
  const boxes: [string, () => unknown, string][] = [
    ["a command's output", shell, "c1-output"],
    ["another tool's result", () => drawToolCall(env(), call), "c1-output"],
    ["a result in the cards look", () => drawCardsToolCall(env(), call), "c1-result"],
    ["the plan of a request", planCard, "chat-request-plan"],
    ["the queued messages", queue, "chat-queued-rows"],
  ];
  for (const [what, draw, id] of boxes)
    it(`limits the box around ${what}, not the area that scrolls`, () => {
      const { box, area } = boxOf(tree(draw()), id);
      assert.ok(has(box, "max_h"), "the box has no limit");
      assert.ok(has(area, "overflow_y_scroll") && has(area, "min_h"), "the area does not scroll");
      assert.ok(!has(area, "max_h"), "Herdr scrolls no area with a limit of its own");
    });

  /** Whether a turn of the wheel over a command's output stays there, with the output scrolled to `y` of 1000 in 240. */
  function staysAt(y: number, delta: number): boolean {
    const output = ScrollHandle.new();
    Object.assign(output.place, { y, shown: 240, held: 1000 });
    const { box } = boxOf(tree(shell({ input: ScrollHandle.new(), output } as unknown as Scrolls)), "c1-output");
    let stopped = false;
    const turn = box.calls.find((made) => made.name === "on_scroll_wheel")?.args[0] as (
      event: unknown,
      cx: unknown,
    ) => void;
    turn({ delta: { x: 0, y: delta } }, { stop_propagation: () => (stopped = true) });
    return stopped;
  }

  it("keeps the wheel while it has more to show that way, and leaves it to the conversation at its ends", () => {
    assert.deepEqual([staysAt(0, -63), staysAt(300, -63), staysAt(760, -63)], [true, true, false]);
    assert.deepEqual([staysAt(760, 63), staysAt(300, 63), staysAt(0, 63)], [true, true, false]);
    assert.equal(staysAt(300, 0), false);
  });
});
