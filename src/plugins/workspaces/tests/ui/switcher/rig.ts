// What the view tests of the sidebar's chrome, status and switcher share: a theme, and adapters that record each command
// the loop runs instead of reaching Herdr.

/** The theme colors the three views read, as hex, so a test can tell which token a view used. */
export const THEME = {
  foreground: "#eeeeee",
  muted: "#999999",
  dim: "#666666",
  hover: "#222222",
  selected: "#333333",
  chrome: "#101010",
  border: "#202020",
  accent: "#4488ff",
  popover: "#181818",
  blocked: "#ff5555",
  ansi2: "#00aa00",
  ansi4: "#0000aa",
};

/** Adapters for any command type: each one records the command it was given. */
export function recordingAdapters(seen: unknown[]): never {
  return new Proxy(
    {},
    {
      get: () => (command: unknown) => {
        seen.push(command);
      },
    },
  ) as never;
}

/** The failure message of a program under test; none of these tests expects a command to fail. */
export function noFailureExpected(command: { type: string }, error: unknown): never {
  throw new Error(`the command ${command.type} failed: ${String(error)}`);
}
