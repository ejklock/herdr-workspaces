// What the view functions of the agents list draw from: the model's parts, ready for drawing, and how to send a message.

import { image, svg, type Element } from "gpui-kit";
import type { Color } from "@herdr-ade/look";
import type { Derived, Layout, Model, Msg, ProgramFact, SortId, Theme } from "#ui/agents/model.ts";

export type Dispatch = (msg: Msg) => void;

export type Scene = {
  readonly t: Theme;
  readonly fontFamily: string;
  readonly layout: Layout;
  /** Whether the list is of the project in focus. */
  readonly inProject: boolean;
  /** The id of the space in focus; none in the list of every space. */
  readonly project: string | undefined;
  readonly sort: SortId;
  readonly derived: Derived;
  readonly folded: ReadonlySet<string>;
  readonly hovered: string | undefined;
  readonly pins: readonly string[];
  readonly changed: Model["changed"];
  readonly now: number;
  /** The address of the agent shown in the focused block. */
  readonly shown: string | null | undefined;
  readonly dispatch: Dispatch;
};

/**
 * What the list draws, once the model has read what the drawing needs.
 *
 * @param {Model} model - The model.
 * @param {Dispatch} dispatch - Sends a message to the program.
 * @returns {Scene | undefined} The scene; none until the model has read the look, the layout, the fleet and the store.
 */
export function sceneOf(model: Model, dispatch: Dispatch): Scene | undefined {
  const { look, layout, derived, fleet } = model;
  if (look === undefined || layout === undefined || derived === undefined || fleet === undefined) return undefined;
  return {
    t: look.theme,
    fontFamily: look.fontFamily,
    layout,
    inProject: model.scope === "project",
    project: model.project?.[0],
    sort: model.sort,
    derived,
    folded: model.folded,
    hovered: model.hovered,
    pins: model.pins,
    changed: model.changed,
    now: model.now,
    shown: fleet.shown,
    dispatch,
  };
}

/** When an agent's state last changed, in milliseconds; 0 when the list has not seen it. */
export const sinceOf = (scene: Scene, agent: { address: string }): number => scene.changed[agent.address]?.at ?? 0;

/** The terminal's monospaced face for an element, when the app names one; else the element as it is. */
export function inMono(scene: Scene, element: Element): Element {
  return scene.fontFamily === "" ? element : element.font_family(scene.fontFamily);
}

/** A theme color by name, with the one to take when the theme names none. */
export const tone = (t: Theme, name: string | undefined, fallback: Color): Color =>
  (name === undefined ? undefined : t[name]) ?? fallback;

/** The agent's icon from the app's program table: a one-color glyph or a picture. */
export function programIcon(program: ProgramFact | undefined, size: number, color: Color): Element | undefined {
  if (!program?.icon) return undefined;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(color)
    : image(program.icon).w(size).h(size).flex_none();
}
