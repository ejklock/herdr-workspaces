// The look at the queues as the chat view loads it under a test: the real one, with each look it started kept, and for
// each cancel of one the events recorded before it.
import { events } from "./bench-events.ts";

const REAL = new URL("../../../src/chat-view/looks.ts?real", import.meta.url).href;
const real = (await import(REAL)) as typeof import("#chat-view/looks.ts");

/** A look a chat view started: one entry for each time it was cancelled, holding what the stand-ins had let go of by then. */
export type RecordedLook = { readonly cancels: (readonly string[])[] };

/** Every look the chat views started, in the order started. */
export const looks: RecordedLook[] = [];

export const { LaterActions, LOOK_MS, queueLook } = real;

export const startLooking: typeof real.startLooking = (deps, every) => {
  const task = real.startLooking(deps, every);
  const recorded: RecordedLook = { cancels: [] };
  looks.push(recorded);
  return {
    cancel: () => {
      recorded.cancels.push([...events]);
      task.cancel();
    },
  };
};
