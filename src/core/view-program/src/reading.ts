import type { ReadingSub } from "#view-program/program.ts";

/**
 * Builds the subscription that reads a value Herdr holds. The loop takes a sample at each render of the root and runs `update`
 * only when the value differs from the last sample, so a change of any other shared value sends nothing.
 *
 * @param {string} key - Names the subscription; it is kept while the key stays in the wanted set.
 * @param {() => Value} read - Reads the value now (`agents()`, `shared("key")`, `focused()`); the value must be plain data.
 * @param {(value: Value) => Msg} toMsg - The message that carries a changed value to `update`.
 * @returns {ReadingSub<Msg>} The subscription for a program's `subscriptions`.
 */
export function reading<Msg, Value>(key: string, read: () => Value, toMsg: (value: Value) => Msg): ReadingSub<Msg> {
  return {
    key,
    kind: "reading",
    sample: () => {
      const value = read();
      return { digest: JSON.stringify(value) ?? "undefined", toMsg: () => toMsg(value) };
    },
  };
}
