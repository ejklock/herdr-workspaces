// The pictures as the root program reaches the host: the source that holds the store of the pictures of one conversation
// for as long as that conversation is shown, the fetch and the retry that end in a message however they went, the fade's
// wait and the cleaning of the cache. No adapter throws. It imports nothing from Herdr or the kit, so a node test runs it
// against a computer that is all fakes.
import type { ImageReference } from "@herdr-ade/agent-port";
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import type { Adapters, SourceSub } from "@herdr-ade/view-program";
import { sweepPastedImages } from "#adapters/clipboard.ts";
import {
  cleanImageCache,
  imageKey,
  ImageStore,
  type ImageHost,
  type ImageSource,
  type ImageState,
} from "#chat-view/images.ts";
import type { Msg } from "#ui/conversation/model.ts";
import type { ImagesCommand, ImagesMsg } from "#ui/images/model.ts";

/** What the pictures reach outside the process through, and the wait of their fade. */
export type ImageDeps = ImageHost & { readonly sleep: (ms: number) => Promise<void> };

/** The source of the pictures' store, the adapters of their commands, and the end of the store last closed. */
export type ImagesLink = {
  /**
   * The source that keeps the store of the pictures of one conversation.
   *
   * @param {ImageSource} shown - Where the pictures lie.
   * @param {number} generation - Which of the sources shown this is, which tells its commands from another's.
   * @returns {SourceSub<Msg>} The source: its start makes the store and its stop closes it.
   */
  readonly source: (shown: ImageSource, generation: number) => SourceSub<Msg>;
  readonly adapters: Adapters<ImagesCommand, Msg>;
  /**
   * @returns {Promise<void>} Resolves once the store of the source stopped last has ended what it was doing.
   */
  readonly closed: () => Promise<void>;
};

/** The store of the live source and who waits for the state of each picture it brings, by the picture's key. */
type Live = {
  readonly generation: number;
  readonly store: ImageStore;
  readonly waiting: Map<string, (state: ImageState | undefined) => void>;
};

type Fetching = Extract<ImagesCommand, { readonly type: "images.fetch" | "images.retry" }>;

const toImages = (msg: ImagesMsg): Msg => ({ type: "images", msg });

/** The store of one source, whose states reach who waits for them. */
function makeStore(deps: ImageDeps, shown: ImageSource, generation: number): Live {
  const waiting: Live["waiting"] = new Map();
  const store = new ImageStore(deps, shown, (key, state) => {
    if (state.kind === "loading") return;
    waiting.get(key)?.(state);
    waiting.delete(key);
  });
  return { generation, store, waiting };
}

/**
 * Asks the live store for a picture and waits for where it ends up.
 *
 * @param {Live} live - The store of the live source.
 * @param {ImageReference} reference - The picture.
 * @param {() => void} ask - Asks the store for it.
 * @returns {Promise<ImageState | undefined>} The state it ends in; undefined when the source stopped first.
 */
function brought(live: Live, reference: ImageReference, ask: () => void): Promise<ImageState | undefined> {
  const key = imageKey(reference);
  return new Promise((answer) => {
    live.waiting.set(key, answer);
    ask();
    // A picture brought already is told of no second time.
    const now = live.store.stateOf(reference);
    if (now.kind !== "loading") answer(now);
  });
}

/**
 * Makes the source and the adapters of the pictures. A new source does not wait for the one before it to end: each fetch
 * writes parts of its own and a picture's file is named by what it holds. A fetch or a retry answers where its picture
 * ended up, and nothing when its source is not the live one or stops first; the fade's wait answers even when it fails;
 * the cleaning answers nothing.
 *
 * @param {ImageDeps} deps - The helper, this computer's programs and writes, the app home and the wait.
 * @returns {ImagesLink} The source, the adapters and the end of the store last closed.
 */
export function linkImages(deps: ImageDeps): ImagesLink {
  let live: Live | undefined;
  let ended: Promise<void> = Promise.resolve();

  const stop = (stopped: Live): void => {
    if (live === stopped) live = undefined;
    ended = stopped.store.close();
    for (const answer of stopped.waiting.values()) answer(undefined);
    stopped.waiting.clear();
  };

  const answered = async (
    { generation, reference }: Fetching,
    ask: (store: ImageStore) => void,
  ): Promise<Msg | undefined> => {
    const current = live;
    if (current === undefined || current.generation !== generation) return undefined;
    const state = await brought(current, reference, () => ask(current.store));
    return state && toImages({ type: "settled", generation, key: imageKey(reference), state });
  };

  return {
    source: (shown, generation) => ({
      key: `images:${shown.target.terminal}:${generation}`,
      kind: "source",
      start: () => {
        const started = makeStore(deps, shown, generation);
        live = started;
        return () => stop(started);
      },
    }),
    adapters: {
      "images.fetch": (command) => answered(command, (store) => store.request(command.reference)),
      "images.retry": (command) => answered(command, (store) => store.retry(command.reference)),
      "images.fade": async ({ generation }) => {
        try {
          await deps.sleep(ENTER_DELAY_MS);
        } catch {
          // A wait that fails ends the fade too: a picture is never left drawn at its start.
        }
        return toImages({ type: "faded", generation });
      },
      "images.cleanCache": async () => {
        await Promise.allSettled([cleanImageCache(deps), sweepPastedImages(deps)]);
      },
    },
    closed: () => ended,
  };
}
