// What `gpui-kit` answers under test: the view class a mod extends and the element builders, recording what a view draws.
// It shows no layout, motion or focus; the Docker harness stays the proof of what a person sees. Names are added as views use them.
import type { AsyncContext, Context, Element, Entity } from "gpui-kit";
import { recordedElement } from "#view-program/testing/element-tree.ts";

/** The async context of the scripted host call that is running now, or `undefined` outside one. */
let hostContext: AsyncContext | undefined;

/** Whether the scripted host is making the view that is being constructed, as Herdr is for a view it makes itself. */
let hostMakes = false;

/**
 * Runs `body` as a call of the scripted host: a view that script code constructs meanwhile has its `init` called by the base
 * constructor with `cx`, as Herdr's `View` does. The scripted host wraps every call it makes into a view.
 *
 * @param {AsyncContext} cx - The context the host gives that call.
 * @param {() => Result} body - The call.
 * @returns {Result} What `body` returns.
 */
export function inHostCall<Result>(cx: AsyncContext, body: () => Result): Result {
  const before = hostContext;
  hostContext = cx;
  try {
    return body();
  } finally {
    hostContext = before;
  }
}

/**
 * Runs `make` as the scripted host making a view itself: the base constructor then leaves `init` to the host, as Herdr's does
 * for a view it creates.
 *
 * @param {() => Result} make - Constructs the view.
 * @returns {Result} What `make` returns.
 */
export function madeByHost<Result>(make: () => Result): Result {
  const before = hostMakes;
  hostMakes = true;
  try {
    return make();
  } finally {
    hostMakes = before;
  }
}

/**
 * The base class of every view, as far as a mod's entry and the loop use it. As Herdr's does, its constructor calls `init`
 * (with the constructor's props and the host's async context) when script code constructs the view during a call of the
 * scripted host, before the subclass's fields exist. A view a test constructs outside any host call acts as the host that made
 * it and is started by the test.
 */
export abstract class View {
  readonly props: Record<string, unknown> | undefined;

  constructor(props?: Record<string, unknown>) {
    this.props = props;
    if (!hostMakes && hostContext !== undefined && typeof this.init === "function") this.init(props, hostContext);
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
