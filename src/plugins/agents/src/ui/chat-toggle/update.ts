// What a press, a look and the end of a step do to the chat toggle's state. The steps themselves are decided by
// `#chat/pane-swap.ts` and `#chat/toggle-intent.ts`. Pure: it imports no Herdr and no kit.
import { foundAgain, strayChats } from "#chat/layout-links.ts";
import {
  backTerminalOf,
  decide,
  decideBack,
  decidePane,
  forgetClosed,
  paneOfCommand,
  type PendingSwap,
  type Step,
} from "#chat/pane-swap.ts";
import { closedChats, decideRepair, machineOf } from "#chat/toggle-intent.ts";
import { claim, isHeld, progressed, released, type ToggleLock } from "#chat/toggle-lock.ts";
import type { ToggleCommand, ToggleModel, ToggleMsg } from "./model.ts";

type Of<Type extends ToggleMsg["type"]> = Extract<ToggleMsg, { readonly type: Type }>;
type Next = readonly [ToggleModel, readonly ToggleCommand[]];

/** The command of the key: it turns the focused pane. */
const TOGGLE = "toggle";

/** How long a chat pane its layout did not tell of waits before it is asked for again. */
const ASK_AGAIN_MS = 60_000;

/** The model with another lock; the same model for the same lock, so nothing is drawn. */
const withLock = (model: ToggleModel, lock: ToggleLock): ToggleModel =>
  lock === model.lock ? model : { ...model, lock };

/**
 * The steps a command asks for: the key's turn the focused pane, a pane header's button its own pane, and the chat view's
 * Terminal button the chat pane that stands in for its terminal, whichever pane has the focus.
 */
function stepsOf({ command, focus, seen: { panes, chats } }: Of<"heard">): readonly (Step | PendingSwap)[] {
  if (command === TOGGLE) return decide({ focus, panes, chats });
  const back = backTerminalOf(command);
  if (back !== undefined) return decideBack(back, panes, chats);
  const pane = paneOfCommand(command);
  return pane === undefined ? [] : decidePane(pane, panes, chats);
}

/**
 * Starts the steps of one toggle, unless there are none or a toggle that still makes progress runs. The one it is started
 * over keeps its run: should it end after all, it leaves the later one's claim as it is.
 */
function started(
  model: ToggleModel,
  steps: readonly (Step | PendingSwap)[],
  { now, repairs }: { readonly now: number; readonly repairs?: string },
): ToggleModel {
  const [lock, press] = claim(model.lock, steps.length, now);
  if (!press.starts) return withLock(model, lock);
  const run = { id: press.id, steps, startedAt: now, overriddenAfter: press.overriddenAfter, repairs };
  return { ...model, lock, runs: [...model.runs, run] };
}

/**
 * What the chat panes no pair names ask for: the layout of their machines, once a minute until it tells of them, and a pair
 * for each it told of whose terminal has no place. It costs a pass over the panes when every chat pane has its pair.
 */
function strays(model: ToggleModel, { seen: { panes, chats }, now }: Of<"looked">): Next {
  const alone = strayChats(panes, chats);
  if (alone.length === 0) return [model, []];
  const commands: ToggleCommand[] = [];
  const pairs = foundAgain(alone, { panes, chats, links: model.links });
  if (pairs.length > 0) commands.push({ type: "chats.link", pairs });
  const due = alone.filter((pane) => !model.links.has(pane) && (model.askAgainAt.get(pane) ?? now) <= now);
  if (due.length === 0) return [model, commands];
  const byMachine = new Map<string | null, string[]>();
  for (const pane of due) {
    const machine = machineOf(pane);
    const asked = byMachine.get(machine);
    if (asked === undefined) byMachine.set(machine, [pane]);
    else asked.push(pane);
  }
  for (const [machine, asked] of byMachine) commands.push({ type: "links.read", machine, panes: asked });
  const askAgainAt = new Map([...model.askAgainAt, ...due.map((pane) => [pane, now + ASK_AGAIN_MS] as const)]);
  return [{ ...model, askAgainAt }, commands];
}

/**
 * A look at the pane list: the pane headers' buttons are shared when they changed, and the chat panes that were closed are
 * forgotten, and those no pair names are looked for. None is while a toggle runs, nor while its machine lists no pane: it is
 * so while the app restores its tabs after a start, and forgetting then would drop every chat pane for good. An intent left
 * to the next instance goes once its terminal has a pane again.
 */
function looked(model: ToggleModel, msg: Of<"looked">): Next {
  const { seen, buttons, unsaved, placed, machines } = msg;
  const { panes, chats } = seen;
  const commands: ToggleCommand[] = [];
  let next = model;
  if (!isHeld(model.lock) && panes.length > 0) {
    const gone = closedChats(chats, panes, machines);
    if (gone.length > 0 || unsaved) commands.push({ type: "chats.forget", panes: gone });
    const [asked, wanted] = strays(model, msg);
    next = asked;
    commands.push(...wanted);
  }
  if (placed.length > 0) commands.push({ type: "intents.drop", terminals: placed });
  if (buttons !== undefined) commands.push({ type: "buttons.share", buttons });
  return [next, commands];
}

/**
 * Gives its pane back to a terminal that an earlier instance, or a toggle that threw, left with neither its pane nor a
 * chat pane, one terminal at a time, so a keep that never lands does not drop the others. A park the person makes within
 * 5 s of a toggle that threw before its own park reads as that toggle's, and is undone once. The intents that need nothing are cleared at once, that of
 * the repaired terminal when its repair ends. The intents are looked at until none waits and no repair is left.
 */
function intentsLooked(model: ToggleModel, msg: Of<"intentsLooked">): Next {
  const { panes, chats } = msg.seen;
  if (!model.repairDue || isHeld(model.lock) || panes.length === 0) return [model, []];
  const { terminals, machines, now, pending } = msg;
  const seen = { panes, chats: forgetClosed(chats, panes), terminals, machines, now };
  const { repairs, cleared, waiting } = decideRepair(pending, seen);
  const [next, ...left] = repairs;
  const kept = new Set(repairs.map(({ terminal }) => terminal));
  const done = pending.filter(({ terminal }) => cleared.includes(terminal) && !kept.has(terminal));
  const looking = waiting.length > 0 || left.length > 0 ? model : { ...model, repairDue: false };
  const repaired = next === undefined ? looking : started(looking, next.steps, { now, repairs: next.terminal });
  return [repaired, [{ type: "intents.settle", done }]];
}

/** The state once a toggle's steps are over: another may start, and the intents it left, if any, are looked at. */
const ended = (model: ToggleModel, { id: over, intentsLeft }: Of<"ended">): ToggleModel => ({
  ...model,
  lock: released(model.lock, over),
  runs: model.runs.filter(({ id }) => id !== over),
  repairDue: model.repairDue || intentsLeft,
});

/**
 * The state after one message.
 *
 * @param {ToggleModel} model - The state before it.
 * @param {ToggleMsg} msg - What happened.
 * @returns {readonly [ToggleModel, readonly ToggleCommand[]]} The next state, the same object when nothing changed, and
 *   what it asks for.
 */
export function update(model: ToggleModel, msg: ToggleMsg): Next {
  switch (msg.type) {
    case "heard":
      return [started(model, stepsOf(msg), msg), []];
    case "looked":
      return looked(model, msg);
    case "linksRead":
      return [msg.links.size === 0 ? model : { ...model, links: new Map([...model.links, ...msg.links]) }, []];
    case "intentsLooked":
      return intentsLooked(model, msg);
    case "progressed":
      return [withLock(model, progressed(model.lock, msg.id, msg.now)), []];
    case "ended":
      return [ended(model, msg), []];
    case "commandFailed":
      return [model, [{ type: "failure.log", why: msg.why }]];
  }
}
