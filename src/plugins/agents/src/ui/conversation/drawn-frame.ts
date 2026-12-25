// The frame drawn last, for the code that runs between two draws: a press, a tick, a command and the shared composer's
// questions act on what the person sees, which is what the last draw was given, and not on a model still to be drawn. The
// view fills it as it draws. Beside the model it keeps what only the drawing knows: what was attached, which scroll
// area was drawn and whether the chat was given a size. Pure: it imports no Herdr and no kit.
import type { KeyboardHolder } from "#ui/conversation/keyboard.ts";
import { initialModel, type Model, type Msg } from "#ui/conversation/model.ts";
import type { SubAgentModel } from "#ui/sub-agent/model.ts";

/** What the last draw showed and attached, and the way to send the program a message from it. */
export class DrawnFrame {
  /** Which scroll area was drawn, the main one or a sub-agent's; undefined while a message stands in its place. */
  area: "main" | "subAgent" | undefined;
  /**
   * Whether the chat was given a size, from the layout itself on: a tick between it and the next draw already counts it,
   * and the model drawn last does not say it yet.
   */
  laidOut = false;
  /**
   * The sub-agent's part as the draw showed it, or as a choice since made it: an Esc that comes before the next draw goes
   * by the choice.
   */
  subAgent: SubAgentModel = initialModel.subAgent;
  /** How many draws there were. */
  draws = 0;
  private readonly holders = new Set<KeyboardHolder>();
  /** What stood in place of the pane said, before the draw that left it out, of having the keyboard. */
  private paneHeld = false;
  private shown: Model = initialModel;
  private dispatch: ((msg: Msg) => void) | undefined;

  /**
   * A draw starts: nothing is attached yet. A "no" of what stands in place of the pane says something only while it is
   * attached, so the draws after the one that left it out keep what that one was told.
   *
   * @param {Model} model - What it shows.
   * @param {(msg: Msg) => void} dispatch - Sends the program a message.
   * @param {boolean} onPane - Whether what stands in place of the pane says it has the keyboard, before this draw.
   */
  begin(model: Model, dispatch: (msg: Msg) => void, onPane: boolean): void {
    if (onPane || this.holders.has("pane")) this.paneHeld = onPane;
    this.draws += 1;
    this.shown = model;
    this.dispatch = dispatch;
    this.subAgent = model.subAgent;
    this.area = undefined;
    this.holders.clear();
  }

  /** The model the last draw showed; the initial one before the first. */
  get model(): Model {
    return this.shown;
  }

  /** Whether anything was drawn yet. */
  get drawn(): boolean {
    return this.dispatch !== undefined;
  }

  /**
   * Sends the program a message; before the first draw there is nothing to press, and nothing is sent.
   *
   * @param {Msg} msg - The message.
   */
  send(msg: Msg): void {
    this.dispatch?.(msg);
  }

  /** The draw attached what can take the keyboard. */
  attach(holder: KeyboardHolder): void {
    this.holders.add(holder);
  }

  /**
   * Whether what stood in place of the pane had the keyboard when a draw left it out. The kit answers "no" for a handle
   * from the draw that attaches it to nothing on (read in Herdr 0.1.21), so this is what it said before that draw. It is
   * answered once: the person may take the keyboard anywhere after it.
   *
   * @returns {boolean} True when it had the keyboard and nothing asked since.
   */
  takePaneHeld(): boolean {
    const held = this.paneHeld;
    this.paneHeld = false;
    return held;
  }

  /** Whether the last draw attached it. */
  holds(holder: KeyboardHolder): boolean {
    return this.holders.has(holder);
  }
}
