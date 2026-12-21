// What `gpui-kit` answers under test: the view class a mod extends and the element builders, recording what a view draws.
// It shows no layout, motion or focus; the Docker harness stays the proof of what a person sees. Names are added as views use them.
import type { AsyncContext, Context, Element, Entity } from "gpui-kit";
import { recordedElement } from "#view-program/testing/element-tree.ts";

/** The base class of every view, as far as a mod's entry and the loop use it. */
export abstract class View {
  readonly props: Record<string, unknown> | undefined;

  constructor(props?: Record<string, unknown>) {
    this.props = props;
  }

  init?(props: Record<string, unknown> | undefined, cx: AsyncContext): void;
  update?(props: Record<string, unknown> | undefined): void;
  close?(cx: AsyncContext): void | Promise<void>;
  abstract render(cx: Context): Element | Entity | string;
}

export const div = (): unknown => recordedElement("div");
export const svg = (...args: unknown[]): unknown => recordedElement("svg", args);
export const image = (...args: unknown[]): unknown => recordedElement("image", args);
export const list = (...args: unknown[]): unknown => recordedElement("list", args);
