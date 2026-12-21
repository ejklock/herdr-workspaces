// A small program the loop tests drive: a log of what happened, switches for a tick, a source and a reading, and commands the
// adapters answer. `events` records, in order, what the program's own functions and the adapters did.
import { reading, type Adapters, type Program, type Sub } from "@herdr-ade/view-program";

export type Model = {
  readonly log: readonly string[];
  readonly ticking: boolean;
  readonly watching: boolean;
  readonly reading: boolean;
};

export type Msg =
  | { readonly type: "add"; readonly text: string }
  | { readonly type: "same" }
  | { readonly type: "ticking"; readonly on: boolean }
  | { readonly type: "watching"; readonly on: boolean }
  | { readonly type: "reading"; readonly on: boolean }
  | { readonly type: "ask"; readonly command: Command }
  | { readonly type: "tick" }
  | { readonly type: "read"; readonly value: number }
  | { readonly type: "answered"; readonly text: string }
  | { readonly type: "failed"; readonly command: string; readonly why: string };

export type Command =
  | { readonly type: "echo"; readonly text: string }
  | { readonly type: "later"; readonly text: string }
  | { readonly type: "never" }
  | { readonly type: "explode" }
  | { readonly type: "reject" };

export const INITIAL: Model = { log: [], ticking: false, watching: false, reading: false };

/** What the host holds that the reading subscription reads, and the source subscription's counts. */
export type Outside = { value: number; started: number; stopped: number };

export type Rig = {
  readonly events: string[];
  readonly outside: Outside;
  readonly program: Program<Model, Msg, Command>;
  readonly adapters: Adapters<Command, Msg>;
  /** Answers the pending `later` command; the answer reaches `update` as `answered`. */
  readonly answerLater: () => void;
  /** Called by the view each time it draws; a test sets it to do something at that moment. */
  onView: () => void;
};

/** What `release` is until a `later` command has been run. */
function nobody(): void {}

function withLog(model: Model, entry: string): Model {
  return { ...model, log: [...model.log, entry] };
}

/** The line a message leaves in the log, or `null` for a message that changes a switch or asks for a command. */
function logEntry(msg: Msg): string | null {
  switch (msg.type) {
    case "add":
      return msg.text;
    case "tick":
      return "tick";
    case "read":
      return `read:${msg.value}`;
    case "answered":
      return `answered:${msg.text}`;
    case "failed":
      return `failed:${msg.command}:${msg.why}`;
    default:
      return null;
  }
}

function step(model: Model, msg: Msg): readonly [Model, readonly Command[]] {
  const entry = logEntry(msg);
  if (entry !== null) return [withLog(model, entry), []];
  switch (msg.type) {
    case "ticking":
      return [{ ...model, ticking: msg.on }, []];
    case "watching":
      return [{ ...model, watching: msg.on }, []];
    case "reading":
      return [{ ...model, reading: msg.on }, []];
    case "ask":
      return [model, [msg.command]];
    default:
      return [model, []];
  }
}

/** A new program with fresh counters, so one test's rig never leaks into another's. */
export function makeRig(): Rig {
  const events: string[] = [];
  const outside: Outside = { value: 1, started: 0, stopped: 0 };
  let release: (text: string) => void = nobody;
  const rig: Rig = {
    events,
    outside,
    answerLater: () => release("late"),
    onView: () => {},
    adapters: {
      echo: (cmd) => {
        events.push(`run echo ${cmd.text}`);
        return { type: "answered", text: cmd.text };
      },
      later: (cmd) => {
        events.push(`run later ${cmd.text}`);
        return new Promise((resolve) => {
          release = (text) => resolve({ type: "answered", text: `${cmd.text}:${text}` });
        });
      },
      never: () => {
        events.push("run never");
        return new Promise<void>(() => {});
      },
      explode: () => {
        events.push("run explode");
        throw new Error("exploded");
      },
      reject: () => {
        events.push("run reject");
        return Promise.reject(new Error("rejected"));
      },
    },
    program: {
      init: () => [INITIAL, []],
      update: (model, msg) => {
        events.push(`update ${msg.type}`);
        return step(model, msg);
      },
      view: (model) => {
        events.push(`view ${model.log.join(",")}`);
        rig.onView();
        return model.log.join(",");
      },
      subscriptions: (model): readonly Sub<Msg>[] => [
        ...(model.ticking
          ? [{ key: "tick", kind: "tick" as const, ms: 1000, toMsg: (): Msg => ({ type: "tick" }) }]
          : []),
        ...(model.watching
          ? [
              {
                key: "watch",
                kind: "source" as const,
                start: () => {
                  outside.started += 1;
                  return () => {
                    outside.stopped += 1;
                  };
                },
              },
            ]
          : []),
        ...(model.reading
          ? [
              reading(
                "outside",
                () => outside.value,
                (value): Msg => ({ type: "read", value }),
              ),
            ]
          : []),
      ],
    },
  };
  return rig;
}
