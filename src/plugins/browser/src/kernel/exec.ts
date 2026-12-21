/** Reads a text file, or resolves to undefined when it does not exist. */
export type ReadFile = (path: string) => Promise<string | undefined>;

/** Resolves after the given milliseconds. */
export type Sleep = (ms: number) => Promise<void>;

/** One open WebSocket: the host `websocket` module's socket. `read` rejects once the socket is closed. */
export type Socket = {
  read(): Promise<string | Uint8Array>;
  write(data: string): Promise<void>;
  close(): Promise<void>;
};

/** Opens a WebSocket to a `ws://` URL. */
export type Connect = (url: string) => Promise<Socket>;
