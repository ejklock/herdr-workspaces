// What the commands reach outside the program: a store of text by key and a focus request. Both are in memory here, so the
// probe measures the loops and never touches the app's shared values or its panes.

export type Ports = {
  readStore(key: string): string | null;
  writeStore(key: string, text: string): void;
  /** Resolves once the request was made; a stand-in for a host call that answers later. */
  focus(id: string): Promise<void>;
};

/**
 * Ports that keep their store in memory.
 *
 * @param {Readonly<Record<string, string>>} stored - The text each key holds when the ports start.
 * @returns {Ports} Ports whose reads see what the writes put.
 */
export function memoryPorts(stored: Readonly<Record<string, string>>): Ports {
  const store = new Map<string, string>(Object.entries(stored));
  return {
    readStore: (key) => store.get(key) ?? null,
    writeStore: (key, text) => {
      store.set(key, text);
    },
    focus: async () => {},
  };
}
