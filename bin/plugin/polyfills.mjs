// The classes Herdr's mod runtime lacks and Effect's own files use, for the bundler (bundle.mjs) to give each bundle through
// esbuild's `inject` option: a bundle's free reference to one of these names becomes an import of the export below, so each is
// in the bundle's own scope and no global is written.
//
// Each export is the runtime's own class when it has one, and the maintained package's otherwise:
//   TextEncoder, TextDecoder  @exodus/bytes (its `encoding-lite` entry: UTF-8 and the single-byte encodings, as the Encoding
//                             standard states them, with `fatal`, `ignoreBOM` and `stream`)
//   AbortController, AbortSignal  abortcontroller-polyfill (its documented ponyfill entry, which touches no global), with
//                             `reason`, `throwIfAborted`, `AbortSignal.any` and the `once` listener option. Calling `abort`
//                             a second time dispatches the event again and replaces `reason`; the standard makes it a no-op.
// The two abort classes come from the same side, so a signal always belongs to the controller that made it.
import * as text from "@exodus/bytes/encoding-lite.js";
import {
  AbortController as PackageAbortController,
  AbortSignal as PackageAbortSignal,
} from "abortcontroller-polyfill/dist/cjs-ponyfill";

// Each value is a call marked pure, so a bundle that never names a class carries neither the choice nor the package's code.
const hasAbort = /* @__PURE__ */ (() =>
  globalThis.AbortController !== undefined && globalThis.AbortSignal !== undefined)();

export const TextEncoder = /* @__PURE__ */ (() => globalThis.TextEncoder ?? text.TextEncoder)();
export const TextDecoder = /* @__PURE__ */ (() => globalThis.TextDecoder ?? text.TextDecoder)();
export const AbortController = /* @__PURE__ */ (() =>
  hasAbort ? globalThis.AbortController : PackageAbortController)();
export const AbortSignal = /* @__PURE__ */ (() => (hasAbort ? globalThis.AbortSignal : PackageAbortSignal))();
