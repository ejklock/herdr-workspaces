// Lays a scroll area of the mounted chat out at each draw the chat asks for, as Herdr does it: a box is as tall as what it
// holds, and one that was not in the frame before, or takes another height, is told its size. A scroll to a child runs in the
// frame after the draw that asks for it (Herdr 0.1.21). An area with the kit's own scroll finds the child in that frame, or in
// the first one that has it; one with a bar of its own takes the child's place from the draw that asks, or forgets it.
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { afterTest, appSettings, drawn, waitUntil } from "./bench-mounted.ts";
import { argOf, every, handlerOf, idOf, type Chat } from "./card-driver.ts";

/** How tall the part of an area on screen is. */
export const VIEWPORT = 300;

/** The space between two children of an area. */
export const AREA_GAP = 24;

/** How tall a row is that holds no list of its own. */
export const ROW = 40;

const HEADER = 32;
const ROW_GAP = 12;

type Handle = {
  offset(): { x: number; y: number };
  viewport_size(): { width: number; height: number };
  content_size(): { width: number; height: number };
  /** The child each scroll the chat made asked for. */
  readonly scrolls: readonly number[];
};

/** How the area is laid out. */
export type AreaLayout = {
  /** The id of the scroll area. */
  readonly id: string;
  /**
   * How tall a box that tells its size is, given what it holds.
   *
   * @param {ElementNode} box - The box.
   * @param {readonly number[]} inner - The heights of the boxes and the spaces right inside it.
   */
  readonly heightOf: (box: ElementNode, inner: readonly number[]) => number;
};

/** The area as the last draw laid it out; a test scrolls it by writing `offset`. */
export type LaidOutArea = {
  offset: number;
  content: number;
  /** The ids of the boxes built, each before those it holds. */
  built: string[];
  draws: number;
  /** The most boxes one draw built. */
  most: number;
  /** Every frame, in order. */
  readonly frames: Frame[];
};

/** One frame of the area: how much it held under the screen, and the boxes that hold no other, each with its top on screen. */
export type Frame = { readonly under: number; readonly tops: ReadonlyMap<string, number> };

const named = (node: ElementNode): string => String(idOf(node) ?? "");
const isSpace = (node: ElementNode): boolean => named(node).startsWith("far-");
const isBox = (node: ElementNode): boolean => /^(turn|near)-|^sub-agent-prompt$/.test(named(node));
const elements = (node: ElementNode): ElementNode[] =>
  node.children.filter((child): child is ElementNode => typeof child !== "string");

/** The boxes and the spaces right inside a node. */
const partsIn = (node: ElementNode): ElementNode[] =>
  elements(node).flatMap((child) => (isSpace(child) || isBox(child) ? [child] : partsIn(child)));

const sum = (heights: readonly number[]): number => heights.reduce((total, height) => total + height, 0);

/** Where a child of the area lies: its top, how tall it is, and the boxes in it that hold no other, each with its top. */
type Laid = { readonly top: number; readonly height: number; readonly leaves: ReadonlyMap<string, number> };

const numberOf = (node: ElementNode, call: string): number =>
  Number(node.calls.find(({ name }) => name === call)?.args[0] ?? 0);

/** Where a scroll that shows a child takes an area: as little as brings the child on screen, or to the top of a taller one. */
function shown(offset: number, { top, height }: Laid): number {
  if (height > VIEWPORT || top < offset) return top;
  return Math.max(offset, top + height - VIEWPORT);
}

/**
 * How tall the boxes of a conversation are: a turn is its rows and the gaps between them, a group is its header and its
 * calls, and any other box is one height.
 *
 * @param {ElementNode} box - The box.
 * @param {readonly number[]} inner - The heights of the boxes and the spaces right inside it.
 * @returns {number} The height.
 */
export function rowsHeight(box: ElementNode, inner: readonly number[]): number {
  if (named(box).startsWith("turn-")) return sum(inner) + ROW_GAP * (inner.length - 1);
  return inner.length === 0 ? ROW : HEADER + sum(inner);
}

/**
 * Lays an area of the chat out from now on. One that is drawn already starts at its end; one still to come starts at its top.
 *
 * @param {Chat} chat - The chat, which draws the area.
 * @param {AreaLayout} layout - Which area, and how tall what it holds is.
 * @returns {LaidOutArea} The area, brought up to date by each draw.
 */
export function laidOut(chat: Chat, { id, heightOf }: AreaLayout): LaidOutArea {
  const area: LaidOutArea = { offset: 0, content: 0, built: [], draws: 0, most: 0, frames: [] };
  let told = new Map<string, number>();
  let scrolled: number | undefined;
  let waits: number | undefined;
  const frame = (children: readonly Laid[]): void => {
    const target = waits === undefined ? undefined : children[waits];
    if (target !== undefined) {
      area.offset = shown(area.offset, target);
      waits = undefined;
    }
    area.offset = Math.max(0, Math.min(area.offset, area.content - VIEWPORT));
    const tops = new Map(children.flatMap(({ leaves }) => [...leaves].map(([name, top]) => [name, top - area.offset])));
    area.frames.push({ under: area.content - VIEWPORT - area.offset, tops });
  };
  const draw = (): boolean => {
    const root = findNode(drawn(chat.view, chat.cx), (node) => named(node) === id);
    if (root === undefined) return false;
    const handle = argOf(root, "track_scroll") as Handle;
    handle.offset = () => ({ x: 0, y: area.offset });
    handle.viewport_size = () => ({ width: 800, height: VIEWPORT });
    handle.content_size = () => ({ width: 800, height: area.content });
    const heights = new Map<string, number>();
    const tell: (() => void)[] = [];
    const tall = (part: ElementNode): number => {
      if (isSpace(part)) return Number(argOf(part, "h"));
      area.built.push(named(part));
      const height = heightOf(part, partsIn(part).map(tall));
      heights.set(named(part), height);
      if (told.get(named(part)) !== height)
        tell.push(() => handlerOf(part, "on_size_change")({ width: 700, height }, chat.cx));
      return height;
    };
    /** The boxes right inside a node and the leaves in them, from the top of the first; the heights are known by then. */
    const place = (parts: readonly ElementNode[], top: number, gap: number, leaves: Map<string, number>): number => {
      let at = top;
      for (const part of parts) {
        const inner = partsIn(part);
        const height = isSpace(part) ? Number(argOf(part, "h")) : (heights.get(named(part)) ?? 0);
        if (isBox(part) && inner.length === 0) leaves.set(named(part), at);
        const turn = named(part).startsWith("turn-");
        place(inner, at + (turn ? 0 : HEADER), turn ? ROW_GAP : 0, leaves);
        at += height + gap;
      }
      return at;
    };
    area.draws += 1;
    area.built = [];
    const own = root.calls.some(({ name }) => name === "overflow_y_scroll");
    let end = 0;
    const lay = (child: ElementNode): Laid => {
      const parts = isSpace(child) || isBox(child) ? [child] : partsIn(child);
      const leaves = new Map<string, number>();
      const top = end;
      if (parts.length > 0) {
        parts.forEach(tall);
        end = place(parts, top, AREA_GAP, leaves);
        return { top, height: end - AREA_GAP - top, leaves };
      }
      // The space under the rows, or what marks the screen: the end is where the last row ends.
      const margin = numberOf(child, "mt");
      return { top: end - AREA_GAP + margin, height: margin === 0 ? 0 : numberOf(child, "h"), leaves };
    };
    const children = elements(root).map(lay);
    area.content = end - AREA_GAP;
    area.most = Math.max(area.most, area.built.length);
    frame(children);
    const asked = handle.scrolls.length > (scrolled ?? 0) ? handle.scrolls.at(-1) : undefined;
    scrolled = handle.scrolls.length;
    if (asked !== undefined) {
      waits = asked;
      frame(children);
      if (!own) waits = undefined;
    }
    told = heights;
    for (const say of tell) say();
    return true;
  };
  const { notify } = chat.cx;
  let owed: ReturnType<typeof setTimeout> | undefined;
  chat.cx.notify = () => {
    notify();
    owed ??= setTimeout(() => {
      owed = undefined;
      draw();
    }, 0);
  };
  afterTest(() => clearTimeout(owed));
  if (draw()) area.offset = area.content - VIEWPORT;
  return area;
}

/** How long an area is not drawn before it stands: longer than a conversation that opens waits for a look and a rest. */
const STILL_MS = 400;

/**
 * Waits until an area stands: the chat has asked for no draw of it for a while.
 *
 * @param {LaidOutArea} area - The area.
 */
export async function still(area: LaidOutArea): Promise<void> {
  for (let draws = -1; draws !== area.draws;) {
    ({ draws } = area);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each wait starts at the draw the one before found
    await new Promise((resolve) => setTimeout(resolve, STILL_MS));
  }
}

/** What an area holds with every box built. */
export type WholeArea = Pick<LaidOutArea, "built" | "content">;

/**
 * Has the chat build every box of an area once, as it does when the font of its code changes, and waits until it left out
 * those far from the screen again.
 *
 * @param {Chat} chat - The chat.
 * @param {LaidOutArea} area - The area, at rest.
 * @param {number} most - How long each wait may last, in milliseconds.
 * @returns {Promise<WholeArea>} What the area held with every box built.
 */
export async function wholeOnce(chat: Chat, area: LaidOutArea, most: number): Promise<WholeArea> {
  const few = area.built.length;
  appSettings.font_family = `${String(appSettings.font_family)}+`;
  chat.cx.notify();
  await waitUntil(() => area.built.length > few, most);
  const whole = { built: area.built, content: area.content };
  await waitUntil(() => area.built.length <= few, most);
  return whole;
}

/**
 * The wheel over an area, as the draw before it turns hears it.
 *
 * @param {Chat} chat - The chat.
 * @param {string} id - The id of the area.
 * @returns {() => boolean} Turns the wheel once the area stands where it took it; answers whether the chat asked for a
 *   draw at once.
 */
export function wheelOver(chat: Chat, id: string): () => boolean {
  const listens = every(drawn(chat.view, chat.cx), (node) => node.calls.some(({ name }) => name === "on_scroll_wheel"));
  const around = listens.find((node) => findNode(node, (inner) => named(inner) === id) !== undefined);
  const heard = handlerOf(around, "on_scroll_wheel");
  return () => {
    const { notifies } = chat.cx;
    heard({ delta: { x: 0, y: 40 } }, chat.cx);
    return chat.cx.notifies > notifies;
  };
}
