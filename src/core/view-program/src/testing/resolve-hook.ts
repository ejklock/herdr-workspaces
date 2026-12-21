// A module resolve hook, run on Node's hooks thread: it answers the host's built-in modules with the recording stand-ins.
// It is registered by `register-kit.ts`; no package lists these names as an alias.
import type { ResolveHook } from "node:module";

const KIT_STANDIN = new URL("./kit-standin.ts", import.meta.url).href;
const BASE_STANDIN = new URL("./base-standin.ts", import.meta.url).href;

const STANDINS: Readonly<Record<string, string>> = {
  "gpui-kit": KIT_STANDIN,
  gpui: KIT_STANDIN,
  "gpui-base": BASE_STANDIN,
};

export const resolve: ResolveHook = (specifier, context, nextResolve) => {
  const url = STANDINS[specifier];
  return url === undefined ? nextResolve(specifier, context) : { url, shortCircuit: true };
};
