// Resolves the modules Herdr's runtime provides and Node cannot find ("herdr", "websocket") to the stand-ins a test drives.
import type { ResolveHookSync } from "node:module";

const HERDR = new URL("./herdr-stub.ts", import.meta.url).href;
const WEBSOCKET = new URL("./websocket-stub.ts", import.meta.url).href;

export const resolve: ResolveHookSync = (specifier, context, nextResolve) => {
  if (specifier === "herdr") return { url: HERDR, shortCircuit: true };
  if (specifier === "websocket") return { url: WEBSOCKET, shortCircuit: true };
  return nextResolve(specifier, context);
};
