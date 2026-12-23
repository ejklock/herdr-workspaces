// The command that makes and lets go of the small views of the words that move with the clock, once a tick found the last
// draw's places without theirs. It never throws. It imports nothing from Herdr or the kit, so a node test runs it over
// views that are fakes.
import type { Adapters } from "@herdr-ade/view-program";
import type { ClockHandle, ClockSlots } from "#ui/clocks/slots.ts";
import type { ClocksCommand, Msg } from "#ui/conversation/model.ts";

/** What the command needs of the host. */
export type ClocksDeps<H extends ClockHandle> = {
  readonly clocks: ClockSlots<H>;
  /** Makes the small view that draws the words `read` gives and draws them again when they change. */
  readonly make: (read: () => string) => H;
  /** Where the line about a view that could not be made is written. */
  readonly report: (message: string) => void;
};

/**
 * The adapter of the small views' command. It answers when it made one, so that the chat draws it in place of the words.
 * A failure leaves the place its words until a later tick asks again, and is written only when its reason is not the one
 * written last.
 *
 * @param {ClocksDeps<H>} deps - The slots, what makes a small view and where a failure is written.
 * @returns {Adapters<ClocksCommand, Msg>} The adapter.
 */
export function clocksAdapters<H extends ClockHandle>(deps: ClocksDeps<H>): Adapters<ClocksCommand, Msg> {
  const { clocks, make, report } = deps;
  let failure: string | undefined;
  return {
    "clocks.settle": ({ type }) => {
      let made = false;
      try {
        clocks.settle((_key, read) => {
          const view = make(read);
          made = true;
          return view;
        });
        failure = undefined;
      } catch (error) {
        const reason = String(error);
        if (failure !== reason) report(`The command "${type}" failed: ${reason}`);
        failure = reason;
      }
      return made ? { type: "clocksMade" } : undefined;
    },
  };
}
