// A stand-in for the runtime's "websocket" module: it opens the fake Chrome's socket.
import { world } from "./herdr-stub.ts";

export const WebSocket = {
  connect: (url: string) => world.connect(url),
};
