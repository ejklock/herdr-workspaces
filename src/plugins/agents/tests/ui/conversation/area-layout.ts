// Lays a scroll area of the mounted chat out at each draw the chat asks for, as Herdr does it: a box is as tall as what it
// holds, and one that was not in the frame before, or takes another height, is told its size.
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { afterTest, drawn } from "./bench-mounted.ts";
import { argOf, every, handlerOf, idOf, type Chat } from "./card-driver.ts";

/** How tall the part of an area on screen is. */
export const VIEWPORT = 300;

/** The space between two children of an area. */
export const AREA_GAP = 24;

type Handle = {
  offset(): { x: number; y: number };
  viewport_size(): { width: number; height: number };
  content_size(): { width: number; height: number };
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
};

const named = (node: ElementNode): string => String(idOf(node) ?? "");
const isSpace = (node: ElementNode): boolean => named(node).startsWith("far-");
const isBox = (node: ElementNode): boolean => /^(turn|near)-|^sub-agent-prompt$/.test(named(node));
const elements = (node: ElementNode): ElementNode[] =>
  node.children.filter((child): child is ElementNode => typeof child !== "string");

/** The boxes and the spaces right inside a node. */
const partsIn = (node: ElementNode): ElementNode[] =>
  elements(node).flatMap((child) => (isSpace(child) || isBox(child) ? [child] : partsIn(child)));

/**
 * Lays an area of the chat out from now on, scrolled to its end.
 *
 * @param {Chat} chat - The chat, which draws the area.
 * @param {AreaLayout} layout - Which area, and how tall what it holds is.
 * @returns {LaidOutArea} The area, brought up to date by each draw.
 */
export function laidOut(chat: Chat, { id, heightOf }: AreaLayout): LaidOutArea {
  const area: LaidOutArea = { offset: 0, content: 0, built: [], draws: 0 };
  let told = new Map<string, number>();
  const draw = (): void => {
    const root = findNode(drawn(chat.view, chat.cx), (node) => named(node) === id);
    assert.ok(root !== undefined, `no ${id} is drawn`);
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
    area.draws += 1;
    area.built = [];
    const children = partsIn(root).map(tall);
    area.content = children.reduce((sum, height) => sum + height + AREA_GAP, -AREA_GAP);
    told = heights;
    for (const say of tell) say();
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
  draw();
  area.offset = area.content - VIEWPORT;
  return area;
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
