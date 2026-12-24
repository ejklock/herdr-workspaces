// The turns of a conversation while lines arrive: an adapter adds items to the last turn, or puts another in the place of
// one added before, and asks for the turns when a view draws. A turn nothing changed since is the same object as before,
// so what a view does per turn is done again only for the turns that changed.
import type { Turn, TurnItem } from "./conversation.ts";

/** A turn while it is built. */
export type TurnDraft = {
  readonly id: string;
  readonly items: readonly TurnItem[];
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  /** Whether the agent has ended it, as the lines read so far say. */
  readonly ended: boolean;
};

type Draft = { id: string; items: TurnItem[]; startedAt: number | null; endedAt: number | null; ended: boolean };

/** Where an item lies, so that another can take its place. */
export type ItemPlace = { readonly turn: number; readonly item: number };

/** The turns of one conversation, oldest first. */
export class TurnDrafts {
  private readonly hasEnded: (turn: TurnDraft) => boolean;
  private readonly drafts: Draft[] = [];
  private readonly changed = new Set<number>();
  private given: readonly Turn[] = [];

  /** @param {(turn: TurnDraft) => boolean} hasEnded - Whether the last turn is finished; one with another after it always is. */
  constructor(hasEnded: (turn: TurnDraft) => boolean) {
    this.hasEnded = hasEnded;
  }

  /**
   * Adds an item to the last turn; a person's message starts a turn, and so does the first item of all.
   *
   * @param {TurnItem} item - The item.
   * @param {number | null} at - When its line was written, in milliseconds; null when the line does not say.
   * @returns {ItemPlace} Where it lies from now on.
   */
  add(item: TurnItem, at: number | null): ItemPlace {
    if (this.drafts.length === 0 || item.kind === "person") {
      if (this.drafts.length > 0) this.changed.add(this.drafts.length - 1);
      this.drafts.push({ id: item.id, items: [], startedAt: at, endedAt: at, ended: false });
    }
    const turn = this.drafts.length - 1;
    const items = this.drafts[turn]?.items ?? [];
    items.push(item);
    this.changed.add(turn);
    return { turn, item: items.length - 1 };
  }

  /** Puts another item in the place of the one that lies there. */
  replace(place: ItemPlace, item: TurnItem): void {
    const draft = this.drafts[place.turn];
    if (draft === undefined || draft.items[place.item] === item) return;
    draft.items[place.item] = item;
    this.changed.add(place.turn);
  }

  /**
   * Moves the end of the last turn to a line written in it; nothing while there is no turn.
   *
   * @param {number | null} at - When the line was written; null leaves the time as it was.
   * @param {boolean | undefined} ended - Whether the line ends the turn or reopens it; undefined when it says neither.
   */
  touch(at: number | null, ended: boolean | undefined): void {
    const open = this.drafts.at(-1);
    if (open === undefined) return;
    if (at !== null) open.endedAt = at;
    if (ended !== undefined) open.ended = ended;
    this.changed.add(this.drafts.length - 1);
  }

  /**
   * The turns as they stand.
   *
   * @returns {readonly Turn[]} The same array as the last call's while nothing changed; else a new one, in which each turn
   *   that did not change is the same object. No later call changes an array or a turn given before.
   */
  turns(): readonly Turn[] {
    if (this.changed.size === 0) return this.given;
    const turns = [...this.given];
    for (const index of this.changed) {
      const draft = this.drafts[index];
      if (draft === undefined) continue;
      const { id, startedAt, endedAt } = draft;
      const finished = index < this.drafts.length - 1 || this.hasEnded(draft);
      turns[index] = { id, items: [...draft.items], startedAt, endedAt, finished };
    }
    this.changed.clear();
    this.given = turns;
    return turns;
  }
}
