// How long the chat view takes to draw one frame of a long conversation, through the stand-ins for Herdr and the kit.
//
//   node src/plugins/agents/tests/ui/conversation/frame-time.bench.ts --turns 2000 --frames 60
//
// It mounts the chat view the mod ships, lays it out, waits until the conversation is drawn, then times `render()` for the
// number of frames asked and prints one JSON line: `{turns, frames, median_ms, p95_ms}`. The tree conversion a test would
// make to read the frame is left out of the time.
// oxlint-disable-next-line typescript/triple-slash-reference -- an ambient declaration file has no import form
/// <reference path="../../../../../../types/gpui-kit.d.ts" />
import { registerHooks } from "node:module";
import { performance } from "node:perf_hooks";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { makeContext } from "./bench-context.ts";
import { longTranscript } from "./long-transcript.ts";

const STANDINS = {
  herdr: new URL("./bench-herdr.ts", import.meta.url).href,
  "gpui-base": new URL("./bench-base.ts", import.meta.url).href,
};
const REGISTRY = new URL("./bench-registry.ts", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    const standin = STANDINS[specifier as keyof typeof STANDINS];
    if (standin !== undefined) return { url: standin, shortCircuit: true };
    const resolved = nextResolve(specifier, context);
    return resolved.url.endsWith("/src/adapters/registry.ts") ? { url: REGISTRY, shortCircuit: true } : resolved;
  },
});

const WARM_UP_FRAMES = 10;
const POLL_MS = 20;
const GIVE_UP_MS = 120_000;

/** The number after a flag, or the fallback when the flag is not given. */
function flag(name: string, fallback: number): number {
  const at = process.argv.indexOf(`--${name}`);
  const given = at === -1 ? undefined : Number(process.argv[at + 1]);
  return given !== undefined && Number.isInteger(given) && given > 0 ? given : fallback;
}

const turns = flag("turns", 2000);
const frames = flag("frames", 60);

const idOf = (node: ElementNode): unknown => node.calls.find((call) => call.name === "id")?.args[0];

type Chat = { render(): unknown; init(props: unknown, cx: unknown): void; close(cx: unknown): void };

/** Draws once, outside the time, and gives the tree the chat drew. */
const treeOf = (chat: Chat): ElementNode => {
  const tree = elementTree(chat.render());
  if (typeof tree === "string") throw new Error("the chat drew text");
  return tree;
};

/** Lays the chat out as the host does at its first size event, which lets it follow the terminal. */
function layOut(chat: Chat, cx: unknown): void {
  const root = findNode(treeOf(chat), (node) => idOf(node) === "chat-root");
  const handler = root?.calls.find((call) => call.name === "on_size_change")?.args[0] as
    | ((size: unknown, cx: unknown) => void)
    | undefined;
  if (handler === undefined) throw new Error("the chat drew no chat-root with a size handler");
  handler({ width: 900, height: 700 }, cx);
}

/** Draws until the scroll area holds the whole conversation and the number of its rows stops changing. */
async function drawnConversation(chat: Chat): Promise<number> {
  const started = performance.now();
  let rows = -1;
  let steady = 0;
  while (steady < 3) {
    if (performance.now() - started > GIVE_UP_MS) throw new Error("the conversation was not drawn in time");
    // oxlint-disable-next-line eslint/no-await-in-loop -- each draw waits for the session's answer
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const area = findNode(treeOf(chat), (node) => idOf(node) === "chat-scroll");
    const now = area === undefined ? 0 : area.children.length;
    steady = now > turns && now === rows ? steady + 1 : 0;
    rows = now;
  }
  return rows;
}

/** The value at the given share of the sorted times, by nearest rank. */
const percentile = (sorted: readonly number[], share: number): number =>
  sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)] ?? 0;

const { transcript } = await import("./bench-registry.ts");
transcript.lines = longTranscript(turns);
// The entry's specifier is a variable so the test typecheck, which has no Herdr types, does not follow it.
const ENTRY = "#mods/chat-view/main.ts";
const { default: ChatView } = (await import(ENTRY)) as { default: new () => unknown };
const cx = makeContext();
const chat = new ChatView() as unknown as Chat;
chat.init({}, cx);
layOut(chat, cx);
await drawnConversation(chat);
for (let frame = 0; frame < WARM_UP_FRAMES; frame += 1) chat.render();
const times: number[] = [];
for (let frame = 0; frame < frames; frame += 1) {
  const began = performance.now();
  chat.render();
  times.push(performance.now() - began);
}
chat.close(cx);
const sorted = [...times].sort((a, b) => a - b);
const round = (value: number): number => Math.round(value * 1000) / 1000;
const reading = { turns, frames, median_ms: round(percentile(sorted, 0.5)), p95_ms: round(percentile(sorted, 0.95)) };
process.stdout.write(`${JSON.stringify(reading)}\n`);
process.exit(0);
