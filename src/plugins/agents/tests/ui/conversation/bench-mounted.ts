// The chat pane's view as the mod ships it, wired to stand-ins for Herdr, the kit and the agent adapters, and the helpers a
// test needs to start copies of it, draw them the way Herdr does and let go of them. Importing this file registers the
// stand-ins, so a test file imports it before anything that reaches Herdr or the kit.
import { registerHooks } from "node:module";
import { elementTree, findNode, inHostCall, madeByHost, type ElementNode } from "@herdr-ade/view-program/testing";
import { LOOK_MS } from "#chat-view/looks.ts";
import { drawingSends, makeContext } from "./bench-context.ts";
import { endDraw, events, keyboard, loseKeyboard, resetKeyboard } from "./bench-events.ts";

const STANDINS: Record<string, string> = {
  herdr: new URL("./bench-herdr.ts", import.meta.url).href,
  "gpui-base": new URL("./bench-base.ts", import.meta.url).href,
};
const REGISTRY = new URL("./bench-registry.ts", import.meta.url).href;
const SESSION_LINK = new URL("./bench-session-link.ts", import.meta.url).href;
const LOOKS = new URL("./bench-looks.ts", import.meta.url).href;
const CONTEXT = new URL("./bench-context.ts", import.meta.url).href;

/** Marks the url of the root program as the chat view loads it under a test: the real one, with its view's sends heard. */
const HEARD = "?heard";

/** The source of the root program's stand-in; what it does is `heardSends`, so that it is typechecked. */
const heardProgram = (real: string): string => `
import { conversationProgram as made } from "${real}";
import { heardSends } from "${CONTEXT}";
export * from "${real}";
export const conversationProgram = (...given) => heardSends(made(...given));
`;

registerHooks({
  load: (url, context, nextLoad) =>
    url.endsWith(HEARD)
      ? { format: "module", source: heardProgram(url.replace(HEARD, "?real")), shortCircuit: true }
      : nextLoad(url, context),
  resolve: (specifier, context, nextResolve) => {
    const standin = STANDINS[specifier];
    if (standin !== undefined) return { url: standin, shortCircuit: true };
    const resolved = nextResolve(specifier, context);
    if (resolved.url.endsWith("/src/adapters/registry.ts")) return { url: REGISTRY, shortCircuit: true };
    if (resolved.url.endsWith("/src/chat-view/looks.ts")) return { url: LOOKS, shortCircuit: true };
    if (resolved.url.endsWith("/src/ui/conversation/program.ts"))
      return { url: `${resolved.url}${HEARD}`, shortCircuit: true };
    return resolved.url.endsWith("/src/adapters/session.ts") ? { url: SESSION_LINK, shortCircuit: true } : resolved;
  },
});

// The entry's specifier is a variable so the test typecheck, which has no Herdr types, does not follow it.
const ENTRY = "#mods/chat-view/main.ts";
const { default: ChatView } = (await import(ENTRY)) as {
  default: new () => {
    init(props: unknown, cx: unknown): void;
    render(cx: unknown): unknown;
    close(cx: unknown): void;
  };
};
export const {
  world,
  TERMINAL,
  files,
  notices,
  hcCalls,
  holdSends,
  layout,
  listTerminals,
  listedPanes,
  program,
  screen,
  runs,
  refusal,
  focus,
  forgetCommandWaits,
  resetListReads,
  resetShared,
  resetAppFacts,
  listedAgents,
  knownPrograms,
  appSettings,
  terminals,
  shownWindow,
} = await import("./bench-herdr.ts");
export { drawingSends, keyboard };
export const { links } = await import("./bench-session-link.ts");
export const { looks } = await import("./bench-looks.ts");
export const { fields, starting, holderOf } = await import("./bench-base.ts");
export const { transcript, arriving, earlier, opening, subAgentTranscript, prompt, requests } =
  await import("./bench-registry.ts");

const cleanups: (() => void)[] = [];

/** Lets go of what the test started and puts the stand-ins back as they were; a test file calls it after each test. */
export function resetBench(): void {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const link of links) link.session.hide();
  events.length = 0;
  drawingSends.heard = undefined;
  resetKeyboard();
  links.length = 0;
  looks.length = 0;
  files.clear();
  notices.length = 0;
  hcCalls.length = 0;
  runs.length = 0;
  refusal.error = undefined;
  fields.length = 0;
  transcript.lines = [];
  opening.until = undefined;
  arriving.lines = [];
  earlier.pages = [];
  earlier.asks = 0;
  subAgentTranscript.lines = [];
  subAgentTranscript.arriving = [];
  prompt.reader = undefined;
  requests.adapter = undefined;
  screen.text = "";
  program.answers = undefined;
  layout.options = {};
  listTerminals([TERMINAL]);
  listedPanes.length = 0;
  world.props = { terminal: TERMINAL };
  forgetCommandWaits();
  focus.pane = undefined;
  resetShared();
  resetAppFacts();
  resetListReads();
}

/**
 * Registers something to let go of after the test.
 *
 * @param {() => void} cleanup - What to run.
 */
export function afterTest(cleanup: () => void): void {
  cleanups.push(cleanup);
}

/**
 * Lets the promises and the immediate callbacks that are ready run, which the stand-ins' answers need. A test that waits
 * for something to be drawn uses `drawnUntil`; this is only for a gap between two presses in which the test deliberately
 * draws nothing, never before an assertion about what the gap let happen.
 */
export async function letAnswersRun(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn must finish before the next
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Waits, without drawing, until `done` holds: for what happens off the screen, such as a change a session reports.
 *
 * @param {() => boolean} done - Whether what the caller waits for has happened.
 * @param {number} [most=200] - The most waits.
 * @throws {Error} When `done` still does not hold after the waits, naming it.
 */
export async function waitUntil(done: () => boolean, most = 200): Promise<void> {
  for (let wait = 0; wait < most && !done(); wait += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each wait must finish before the state is read again
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  if (!done()) throw new Error(`still waiting after ${most} waits for: ${done}`);
}

/**
 * Draws the chat once and lets the answers of the stand-ins that follow it run, as the host does between two draws; the
 * draw ends with the focus events the keyboard held back through the draw before (`keyboard.focusIsLate`).
 *
 * @param {View} view - The chat.
 * @param {Cx} cx - Its context.
 * @param {() => boolean} [settled] - Whether what the draw asks for has happened, which a command run from a timer needs
 *   a moment for; the draw waits for it before it ends, so that it ends after the command.
 */
export async function drawnOnce(view: View, cx: Cx, settled?: () => boolean): Promise<void> {
  loseUndrawn(elementTree(view.render(cx)), view, cx);
  await letAnswersRun();
  if (settled !== undefined) await waitUntil(settled);
  endDraw();
}

/**
 * Starts a chat view with the props Herdr gives it, with a context whose timers are cancelled after the test.
 *
 * @param {Record<string, unknown>} props - What `props()` answers while the view starts.
 * @returns {{ view: View; cx: Cx }} The view and its context.
 */
export function start(props: Record<string, unknown>) {
  world.props = props;
  const cx = makeContext();
  afterTest(() => cx.cancelAll());
  const view = madeByHost(() => new ChatView());
  starting.view = view;
  // As the host starts a view: its `init` is a call of the host, so a view that script code constructs there is started by Herdr's `View`.
  try {
    inHostCall(cx as never, () => view.init({}, cx));
  } finally {
    starting.view = undefined;
  }
  // Closed last, so that no timer the loop armed after the others were cancelled keeps the process alive.
  afterTest(() => view.close(cx));
  return { view, cx };
}

export type View = ReturnType<typeof start>["view"];
export type Cx = ReturnType<typeof start>["cx"];

/** Draws the chat and answers its layout, as Herdr does once the root element has a size. */
export function layOut(view: View, cx: Cx): void {
  const tree = elementTree(view.render(cx));
  if (typeof tree === "string") throw new Error("the chat drew text");
  loseUndrawn(tree, view, cx);
  const root = findNode(tree, (node) => node.calls.some((call) => call.name === "id" && call.args[0] === "chat-root"));
  const onSize = root?.calls.find((call) => call.name === "on_size_change")?.args[0];
  if (typeof onSize !== "function") throw new Error("the chat's root takes no layout event");
  (onSize as (size: unknown, cx: unknown) => void)({ width: 800, height: 600 }, cx);
}

/**
 * Draws the chat the way Herdr does as things change, until `done` holds: a reading of the app taken at one draw
 * reaches the program as a message, and its command runs after the next, with the answers of the stand-ins in between.
 *
 * @param {View} view - The chat.
 * @param {Cx} cx - Its context.
 * @param {() => boolean} done - Whether what the caller waits for has happened.
 * @param {number} [most=200] - The most draws.
 * @throws {Error} When `done` still does not hold after the draws, naming it.
 */
export async function drawnUntil(view: View, cx: Cx, done: () => boolean, most = 200): Promise<void> {
  for (let draw = 0; draw < most && !done(); draw += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each draw must settle before the next
    await drawnAndPaused(view, cx);
  }
  if (!done()) throw new Error(`the chat drew ${most} times without reaching: ${done}`);
}

/**
 * Draws the chat a fixed number of times, for a gap between two presses that lasts for something the chat shows nowhere,
 * such as a timer of its own running a few times. Never before an assertion about what the gap let happen.
 *
 * @param {View} view - The chat.
 * @param {Cx} cx - Its context.
 * @param {number} draws - How many draws the gap lasts.
 */
export async function drawnFor(view: View, cx: Cx, draws: number): Promise<void> {
  for (let draw = 0; draw < draws; draw += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each draw must settle before the next
    await drawnAndPaused(view, cx);
  }
}

/** One draw with the answers that follow it, and a short wait for the stand-ins' answers that need a timer. */
async function drawnAndPaused(view: View, cx: Cx): Promise<void> {
  await drawnOnce(view, cx);
  await new Promise((resolve) => setTimeout(resolve, 5));
}

/**
 * Draws the chat until it has stopped asking for draws, so that whatever a press set going has run, which a test about
 * what did not happen (a second send, a second row) needs: nothing is drawn that would show it, so the chat's own
 * silence is what is waited for. It returns once the chat has asked for no draw for at least two ticks of its look
 * timer (`2 * LOOK_MS` of wall time, counted from the last ask), so an action a tick runs, such as a deferred step or a
 * queued send, has had two chances to run. Rounds of two draws each carry the stand-ins' answers meanwhile.
 *
 * @param {View} view - The chat.
 * @param {Cx} cx - Its context.
 * @param {number} [most=200] - The most rounds.
 * @throws {Error} When the chat is still asking for draws after the rounds.
 */
export async function drawnUntilStill(view: View, cx: Cx, most = 200): Promise<void> {
  const window = 2 * LOOK_MS;
  let asked = cx.notifies;
  let quietSince = performance.now();
  for (let round = 0; round < most; round += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each round must settle before the asks are compared
    await drawnAndPaused(view, cx);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each round must settle before the asks are compared
    await drawnAndPaused(view, cx);
    if (cx.notifies !== asked) {
      asked = cx.notifies;
      quietSince = performance.now();
    } else if (performance.now() - quietSince >= window) {
      return;
    }
  }
  throw new Error(`the chat still asked for draws after ${most} rounds of two`);
}

/** Whether an element of the tree was given this value by a call of that name. */
const given = (tree: ElementNode, name: string, value: unknown): boolean =>
  findNode(tree, (node) => node.calls.some((call) => call.name === name && call.args[0] === value)) !== undefined;

/**
 * Takes the keyboard from a handle or the field of the chat that the draw attached to nothing, as the kit does: read right
 * after the draw that left it out, the handle said it had no keyboard and the field was told it lost it, and each had it
 * just before (Herdr 0.1.21).
 */
function loseUndrawn(tree: ReturnType<typeof elementTree>, view: View, cx: Cx): void {
  const holder: unknown = keyboard.holder;
  if (holder === undefined || typeof tree === "string") return;
  const isHandle = cx.focusHandles.some((handle) => handle === holder);
  // The field for the person's own words is drawn by the request card, which stands in no message.
  const isField = fields.some((field) => field.owner === view && holderOf(field) === holder);
  if (isHandle && !given(tree, "track_focus", holder)) loseKeyboard();
  if (isField && given(tree, "id", "chat-message")) loseKeyboard();
}

/**
 * What the chat draws now, as a tree.
 *
 * @param {View} view - The chat.
 * @param {Cx} cx - Its context.
 * @returns {ElementNode} The root element.
 */
export function drawn(view: View, cx: Cx): ElementNode {
  const tree = elementTree(view.render(cx));
  if (typeof tree === "string") throw new Error("the chat drew text");
  loseUndrawn(tree, view, cx);
  return tree;
}
