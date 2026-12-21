// The session bridge as the chat view loads it under a test: the real one, with the links it made kept and the moment each
// stops listening recorded among the other events.
import { events } from "./bench-events.ts";

const REAL = new URL("../../../src/adapters/session.ts?real", import.meta.url).href;
const real = (await import(REAL)) as typeof import("#adapters/session.ts");

/** A link a chat view made, with how many times a loop started listening to it. */
export type RecordedLink = ReturnType<typeof real.linkSession> & { listens: number };

/** Every link the chat views made, in the order made. */
export const links: RecordedLink[] = [];

export const { SESSION_SOURCE, sessionSource, conversationAdapters, loopReports } = real;

export const linkSession: typeof real.linkSession = (deps) => {
  const link = real.linkSession(deps);
  const recorded: RecordedLink = {
    session: link.session,
    listens: 0,
    listen: (heard: Parameters<typeof link.listen>[0]) => {
      recorded.listens += 1;
      const stop = link.listen(heard);
      return () => {
        events.push("source stopped");
        stop();
      };
    },
  };
  links.push(recorded);
  return recorded;
};
