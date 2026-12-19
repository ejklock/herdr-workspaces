#!/bin/sh
# Bundles the probe mod (main.ts and the Effect it imports) into dist/main.js, one ESM file, on the host: the container that
# runs it has no network. gpui-kit, gpui-base and herdr stay external, as bare specifiers the mod runtime provides. The
# dependencies come from package-lock.json (`npm ci`), at the exact versions package.json pins.
#
# Herdr's mod runtime freezes the prototypes of Object, Function, Array, String and Number, so an assignment of a property
# they hold (`toString`, `name`, `constructor`, ...) to an object that inherits it throws "read-only", which Effect does at
# load (`Object.assign(Object.create(Proto), { toString() {} })`). The build therefore rewrites, in Effect's own files only
# and only in the bundle (the files on disk stay as installed): every `a.<property> = v` whose property is one the frozen
# prototypes hold becomes `__set(a, "<property>", v)`, every `a[key] = v` whose key is an expression (it may be any of those
# names) becomes `__set(a, key, v)`, and every `Object.assign(...)` becomes `__assign(...)`; they assign as before and fall
# back to `Object.defineProperty` only when the assignment would hit an inherited read-only property. Writes it does not
# rewrite (compound, logical, `++`, `--`, destructuring targets) are listed, not changed.
# The bundle's banner holds those two helpers and, for the runtime that has none, a TextEncoder, a TextDecoder (UTF-8 only,
# no streaming), an AbortController and an AbortSignal (no `once` listener option, no static methods), each declared in the
# bundle's own scope so no global is written. Every rewritten site (file and property) is listed in dist/shim-sites.txt.
#
# After bundling, the same sources (the three runtime modules stubbed) run in Node with the same prototypes frozen and the
# same globals missing and the timer functions refusing calls, and the probe's own checks must pass there; the banner's
# helpers are compared with Node's own Object.assign, TextEncoder and TextDecoder. The build fails otherwise.
# usage: sh test/agents/effect-probe/build.sh [--no-shim] [--measure]; any other argument exits 2
#   --no-shim  bundles without the rewrite and the banner, to show the failure the shim removes (the build then exits 1)
#   --measure  also times decoding a 10,000-key Record with and without the rewrite of computed keys
# Prints the shim's site count, the Node check's result, and the bundle's path and size in bytes and gzipped; exits 1 when it
# cannot build or the check fails.
set -eu
for argument in "$@"; do
  case $argument in
    --no-shim | --measure) ;;
    *) echo "usage: sh test/agents/effect-probe/build.sh [--no-shim] [--measure]" >&2; exit 2 ;;
  esac
done
DIR=$(cd "$(dirname "$0")" && pwd)
cd "$DIR"
npm ci --no-audit --no-fund --ignore-scripts > /dev/null
rm -rf dist
mkdir dist
node --input-type=module - "$@" <<'BUILD'
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { gzipSync } from "node:zlib";
import { parse } from "acorn";
import { build } from "esbuild";

const SHIM = !process.argv.includes("--no-shim");
const RUNTIME_MODULES = ["gpui-kit", "gpui-base", "herdr"];
// The standard prototypes Herdr's runtime freezes, as the control mod's record in the proof's log lists them, and the
// globals it lacks that Effect may call.
const FROZEN = [Object.prototype, Function.prototype, Array.prototype, String.prototype, Number.prototype];
const MISSING_GLOBALS = [
  "setImmediate", "clearImmediate", "structuredClone", "AbortController", "AbortSignal", "MessageChannel", "TextEncoder", "TextDecoder",
  "Event", "EventTarget", "CustomEvent", "Headers", "Request", "Response", "FormData", "ReadableStream", "WritableStream",
  "TransformStream", "Intl", "BroadcastChannel", "navigator", "document", "self", "global", "WebAssembly", "requestAnimationFrame",
  "cancelAnimationFrame", "scheduler", "Worker",
];
const CHECK_SECONDS = 60;
// The data properties the frozen prototypes hold: assigning one to an object that inherits it throws once they are frozen.
const READ_ONLY_WHEN_FROZEN = new Set(
  FROZEN.flatMap((prototype) => Object.getOwnPropertyNames(prototype).filter((name) => "value" in Object.getOwnPropertyDescriptor(prototype, name))),
);
const EFFECT_FILES = /[\\/]node_modules[\\/]effect[\\/]dist[\\/].*\.js$/;

const BANNER = `
const __define = (object, key, value) => {
  Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
  return value;
};
const __set = (object, key, value) => {
  try {
    object[key] = value;
    return value;
  } catch (error) {
    if (object === null || object === undefined || !Object.isExtensible(object) || Object.getOwnPropertyDescriptor(object, key)) throw error;
    for (let prototype = Object.getPrototypeOf(object); prototype !== null; prototype = Object.getPrototypeOf(prototype)) {
      const found = Object.getOwnPropertyDescriptor(prototype, key);
      if (found) {
        if (found.writable === false) return __define(object, key, value);
        throw error;
      }
    }
    throw error;
  }
};
const __assign = (target, ...sources) => {
  if (target === null || target === undefined) throw new TypeError("Cannot convert undefined or null to object");
  const to = Object(target);
  for (const source of sources) {
    if (source === null || source === undefined) continue;
    const from = Object(source);
    for (const key of Reflect.ownKeys(from)) {
      const described = Object.getOwnPropertyDescriptor(from, key);
      if (described && described.enumerable) __set(to, key, from[key]);
    }
  }
  return to;
};
const TextEncoder = globalThis.TextEncoder ?? class TextEncoder {
  get encoding() {
    return "utf-8";
  }
  encode(input = "") {
    const bytes = [];
    for (const symbol of String(input)) {
      let code = symbol.codePointAt(0);
      if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
      if (code < 0x80) bytes.push(code);
      else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    }
    return new Uint8Array(bytes);
  }
};
const TextDecoder = globalThis.TextDecoder ?? class TextDecoder {
  constructor(label = "utf-8", options = {}) {
    if (!["utf-8", "utf8"].includes(String(label).trim().toLowerCase())) throw new RangeError("The encoding label provided ('" + label + "') is invalid.");
    this.encoding = "utf-8";
    this.fatal = Boolean(options.fatal);
    this.ignoreBOM = Boolean(options.ignoreBOM);
  }
  // UTF-8 decoding as the WHATWG Encoding standard states it: a bad sequence gives one U+FFFD for each maximal subpart
  // (or throws a TypeError when fatal is set). Streaming (the stream option) is not supported.
  decode(input) {
    const bytes = input === undefined ? new Uint8Array(0) : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
    let out = "";
    let code = 0;
    let needed = 0;
    let seen = 0;
    let lower = 0x80;
    let upper = 0xbf;
    const bad = () => {
      if (this.fatal) throw new TypeError("The encoded data was not valid for encoding utf-8");
      out += "\\ufffd";
    };
    for (let at = 0; at < bytes.length; at += 1) {
      const byte = bytes[at];
      if (needed === 0) {
        if (byte <= 0x7f) out += String.fromCharCode(byte);
        else if (byte >= 0xc2 && byte <= 0xdf) [needed, code] = [1, byte & 0x1f];
        else if (byte >= 0xe0 && byte <= 0xef) {
          if (byte === 0xe0) lower = 0xa0;
          if (byte === 0xed) upper = 0x9f;
          [needed, code] = [2, byte & 0x0f];
        } else if (byte >= 0xf0 && byte <= 0xf4) {
          if (byte === 0xf0) lower = 0x90;
          if (byte === 0xf4) upper = 0x8f;
          [needed, code] = [3, byte & 0x07];
        } else bad();
      } else if (byte < lower || byte > upper) {
        [code, needed, seen, lower, upper] = [0, 0, 0, 0x80, 0xbf];
        bad();
        at -= 1;
      } else {
        [lower, upper] = [0x80, 0xbf];
        code = (code << 6) | (byte & 0x3f);
        seen += 1;
        if (seen === needed) {
          out += String.fromCodePoint(code);
          [code, needed, seen] = [0, 0, 0];
        }
      }
    }
    if (needed !== 0) bad();
    return !this.ignoreBOM && out.charCodeAt(0) === 0xfeff ? out.slice(1) : out;
  }
};
const AbortSignal = globalThis.AbortSignal ?? class AbortSignal {
  constructor() {
    this.aborted = false;
    this.reason = undefined;
    this.onabort = null;
    this.listeners = [];
  }
  addEventListener(type, listener) {
    if (type === "abort") this.listeners.push(listener);
  }
  removeEventListener(type, listener) {
    this.listeners = this.listeners.filter((each) => each !== listener);
  }
  throwIfAborted() {
    if (this.aborted) throw this.reason;
  }
};
const AbortController = globalThis.AbortController ?? class AbortController {
  constructor() {
    this.signal = new AbortSignal();
  }
  abort(reason) {
    const signal = this.signal;
    if (signal.aborted) return;
    signal.aborted = true;
    signal.reason = reason === undefined ? new Error("This operation was aborted") : reason;
    const event = { type: "abort", target: signal };
    if (typeof signal.onabort === "function") signal.onabort(event);
    for (const listener of signal.listeners.slice()) listener.call(signal, event);
  }
};
`;

/** Calls `each` on the node and every node below it. */
function visit(node, each) {
  if (!node || typeof node.type !== "string") return;
  each(node);
  for (const key of Object.keys(node)) {
    const child = node[key];
    if (Array.isArray(child)) for (const item of child) visit(item, each);
    else if (child && typeof child.type === "string") visit(child, each);
  }
}

const COMPUTED = "[computed]";

/**
 * What a member expression writes to: its static name (`a.name`, `a["name"]`) when that is a property a frozen prototype
 * holds, COMPUTED when the key is an expression (`a[key]` may be any name), or null when the write cannot hit one (another
 * static name, a number).
 */
function writtenProperty(member, computedKeys) {
  const { property } = member;
  if (!member.computed) return property.type === "Identifier" && READ_ONLY_WHEN_FROZEN.has(property.name) ? property.name : null;
  if (property.type === "Literal") return typeof property.value === "string" && READ_ONLY_WHEN_FROZEN.has(property.value) ? property.value : null;
  return computedKeys ? COMPUTED : null;
}

/** Whether the callee is `Object.assign`. */
function isObjectAssign(callee) {
  return callee.type === "MemberExpression" && !callee.computed && callee.object.type === "Identifier" && callee.object.name === "Object" && callee.property.name === "assign";
}

/**
 * The source with the shim's rewrites applied: the text of the file, the rewrites made as `{file, property}` and the
 * writes to the same properties it left alone (compound, logical, `++` and `--`) as `{file, property, operator}`.
 * `computedKeys` false leaves `a[key] = v` alone (the cost measurement builds that way).
 */
function rewrite(text, file, computedKeys) {
  const ast = parse(text, { ecmaVersion: "latest", sourceType: "module", preserveParens: true });
  const edits = [];
  const sites = [];
  const skipped = [];
  visit(ast, (node) => {
    if (node.type === "UpdateExpression" && node.argument.type === "MemberExpression" && node.argument.object.type !== "Super") {
      const property = writtenProperty(node.argument, computedKeys);
      if (property !== null) skipped.push({ file, property, operator: node.operator });
    } else if (node.type === "AssignmentExpression" && node.left.type === "MemberExpression" && node.left.object.type !== "Super") {
      const { left } = node;
      const property = writtenProperty(left, computedKeys);
      if (property === null) return;
      if (node.operator !== "=") {
        skipped.push({ file, property, operator: node.operator });
        return;
      }
      edits.push({ start: left.start, end: left.start, text: "__set(" });
      if (left.computed) {
        edits.push({ start: left.object.end, end: left.property.start, text: ", (" });
        edits.push({ start: left.property.end, end: node.right.start, text: "), " });
      } else {
        edits.push({ start: left.object.end, end: node.right.start, text: `, ${JSON.stringify(property)}, ` });
      }
      edits.push({ start: node.right.end, end: node.right.end, text: ")" });
      sites.push({ file, property });
    } else if (node.type === "CallExpression" && isObjectAssign(node.callee)) {
      edits.push({ start: node.callee.start, end: node.callee.end, text: "__assign" });
      sites.push({ file, property: "Object.assign" });
    }
  });
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let at = 0;
  for (const edit of edits) {
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  out += text.slice(at);
  parse(out, { ecmaVersion: "latest", sourceType: "module" });
  return { out, sites, skipped };
}

/** An esbuild plugin that rewrites Effect's own files as `rewrite` says, and keeps what it rewrote. */
function shimPlugin(computedKeys = true) {
  const found = { sites: [], skipped: [] };
  const plugin = {
    name: "effect-frozen-prototypes",
    setup(builder) {
      builder.onLoad({ filter: EFFECT_FILES }, (args) => {
        const file = relative(process.cwd(), args.path).replace(/^node_modules\/effect\/dist\//, "");
        const { out, sites, skipped } = rewrite(readFileSync(args.path, "utf8"), file, computedKeys);
        found.sites.push(...sites);
        found.skipped.push(...skipped);
        return { contents: out, loader: "js" };
      });
    },
  };
  return { plugin, found };
}

const CHAINABLE = "const chainable = () => new Proxy(() => {}, { get: () => chainable(), apply: () => chainable() });";
const STUBS = {
  "gpui-kit": `export class View {} ${CHAINABLE} export const div = chainable;`,
  "gpui-base": `${CHAINABLE} export const v_flex = chainable;`,
  herdr: `export const checking = () => false;
export const exec = async (_command, args) => { globalThis.__probeLog.push(JSON.parse(args[3])); return { code: 0, stdout: "", stderr: "" }; };`,
};
const stubPlugin = {
  name: "runtime-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^(gpui-kit|gpui-base|herdr)$/ }, (args) => ({ path: args.path, namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], loader: "js" }));
  },
};

// The script the Node check runs in a child process: the runtime's frozen prototypes and missing globals, then the probe.
const CHECK_CHILD = `
const [file, bannerFile, seconds, frozenCount, ...missing] = process.argv.slice(1);
const realTimeout = setTimeout;
const NativeEncoder = TextEncoder;
const NativeDecoder = TextDecoder;
const nativeAssign = Object.assign;
for (const name of missing) delete globalThis[name];
// The runtime has these functions but refuses the call, so Effect's own clock cannot sleep there.
for (const name of ["setTimeout", "setInterval"]) {
  globalThis[name] = () => { throw new Error(name + " is not available in the shell: use cx.timer.after(ms, callback)"); };
}
const frozen = [Object.prototype, Function.prototype, Array.prototype, String.prototype, Number.prototype].slice(0, Number(frozenCount));
for (const prototype of frozen) Object.freeze(prototype);
globalThis.__probeLog = [];
const report = (data) => { process.stdout.write(JSON.stringify(data) + "\\n"); process.exit(0); };

// The banner's helpers against Node's own Object.assign, TextEncoder and TextDecoder, with the prototypes frozen and the
// native classes gone, so the banner declares its own.
const bannerFailures = [];
if (bannerFile !== "none") {
  const { readFileSync } = await import("node:fs");
  // Strict, as the bundle's module is: a failed assignment throws instead of being ignored.
  const shimmed = new Function('"use strict";\\n' + readFileSync(bannerFile, "utf8") + "\\nreturn { __assign, TextEncoder, TextDecoder };")();
  const check = (name, ok, detail) => { if (!ok) bannerFailures.push(name + (detail ? ": " + detail : "")); };
  const outcome = (call) => {
    try {
      const value = call();
      return { value: typeof value + ":" + Object.prototype.toString.call(value) + ":" + Reflect.ownKeys(Object(value)).map((key) => String(key) + "=" + String(Object(value)[key])).join(",") };
    } catch (error) {
      return { threw: error && error.constructor && error.constructor.name };
    }
  };
  const same = (name, left, right) => check(name, JSON.stringify(left) === JSON.stringify(right), JSON.stringify(left) + " against native " + JSON.stringify(right));
  const sym = Symbol("s");
  const cases = [
    ["a string source copies its indices", () => [{}, "ab"]],
    ["number and boolean sources are ignored", () => [{ a: 1 }, 5, true]],
    ["null and undefined sources are skipped", () => [{ a: 1 }, null, undefined, { b: 2 }]],
    ["a primitive target is wrapped", () => [1, { a: 1 }]],
    ["a string target is wrapped", () => ["x", { a: 1 }]],
    ["a null target throws", () => [null, { a: 1 }]],
    ["an undefined target throws", () => [undefined, { a: 1 }]],
    ["symbol keys are copied, non-enumerable ones are not", () => [{}, Object.defineProperty({ [sym]: 1, a: 2 }, "hidden", { value: 3, enumerable: false })]],
    ["a getter on the source is read", () => [{}, { get g() { return 7; } }]],
    ["later sources win", () => [{ a: 0 }, { a: 1 }, { a: 2 }]],
  ];
  for (const [name, build] of cases) {
    same("__assign: " + name, outcome(() => shimmed.__assign(...build())), outcome(() => nativeAssign(...build())));
  }
  const inherited = shimmed.__assign(Object.create({}), { toString() { return "own"; } });
  check("__assign: an inherited read-only name is defined on the target", Object.getOwnPropertyDescriptor(inherited, "toString")?.value?.call(inherited) === "own");

  let seed = 12345;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const alphabet = [0x00, 0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xec, 0xed, 0xee, 0xef, 0xf0, 0xf1, 0xf3, 0xf4, 0xf5, 0xff, 0xbb];
  const fixed = [[0xed, 0xa0, 0x80], [0xe0, 0x80, 0x80], [0xe0, 0x9f, 0x80], [0xf0, 0x80, 0x80, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xe2, 0x82], [0xf0, 0x9f, 0x98], [0xef, 0xbb, 0xbf, 0x61], [0xc3, 0x28], [0x61, 0xff, 0x62]];
  const fuzz = Array.from({ length: 4000 }, () => Array.from({ length: Math.floor(random() * 10) }, () => alphabet[Math.floor(random() * alphabet.length)]));
  let decodeDiffs = 0;
  let fatalDiffs = 0;
  for (const bytes of [...fixed, ...fuzz]) {
    const input = new Uint8Array(bytes);
    for (const ignoreBOM of [true, false]) {
      const options = { ignoreBOM };
      if (new shimmed.TextDecoder("utf-8", options).decode(input) !== new NativeDecoder("utf-8", options).decode(input)) {
        decodeDiffs += 1;
        if (decodeDiffs <= 3) check("TextDecoder: " + JSON.stringify(bytes) + " ignoreBOM " + ignoreBOM, false, JSON.stringify(new shimmed.TextDecoder("utf-8", options).decode(input)) + " against native " + JSON.stringify(new NativeDecoder("utf-8", options).decode(input)));
      }
      const fatal = (Decoder) => { try { return new Decoder("utf-8", { fatal: true, ignoreBOM }).decode(input); } catch (error) { return error && error.constructor && error.constructor.name; } };
      if (fatal(shimmed.TextDecoder) !== fatal(NativeDecoder)) {
        fatalDiffs += 1;
        if (fatalDiffs <= 3) check("TextDecoder fatal: " + JSON.stringify(bytes), false, String(fatal(shimmed.TextDecoder)) + " against native " + String(fatal(NativeDecoder)));
      }
    }
  }
  check("TextDecoder: the same text as Node's on " + (fixed.length + fuzz.length) + " byte strings", decodeDiffs === 0, decodeDiffs + " differ");
  check("TextDecoder: fatal throws as Node's does", fatalDiffs === 0, fatalDiffs + " differ");
  for (const label of ["utf-8", "UTF-8", "utf8", " Utf8 "]) check("TextDecoder accepts the label " + JSON.stringify(label), outcome(() => new shimmed.TextDecoder(label)).threw === undefined);
  for (const label of ["latin1", "utf-16le", "ascii", ""]) check("TextDecoder refuses the label " + JSON.stringify(label) + " with a RangeError", outcome(() => new shimmed.TextDecoder(label)).threw === "RangeError");
  const buffer = new Uint8Array([0x68, 0xc3, 0xa9]).buffer;
  check("TextDecoder decodes an ArrayBuffer and a DataView", new shimmed.TextDecoder().decode(buffer) === "h\\u00e9" && new shimmed.TextDecoder().decode(new DataView(buffer)) === "h\\u00e9");
  const strings = ["", "abc", "h\\u00e9llo", "\\u65e5\\u672c\\u8a9e", "\\ud83d\\ude00 x", "a\\u0000b", "\\ud800 lone", "lone \\udc00", "\\ud83d"];
  const encodeDiffs = strings.filter((text) => Buffer.compare(Buffer.from(new shimmed.TextEncoder().encode(text)), Buffer.from(new NativeEncoder().encode(text))) !== 0);
  check("TextEncoder: the same bytes as Node's, lone surrogates included", encodeDiffs.length === 0, JSON.stringify(encodeDiffs));
}

let Probe;
try {
  Probe = (await import(file)).default;
} catch (error) {
  report({ loaded: false, error: String(error && error.message ? error.message : error), records: [] });
}
const cx = { sleep: (ms) => new Promise((resolve) => realTimeout(resolve, ms)), spawn: (body) => body(cx), notify() {} };
new Probe().init({}, cx);
for (let waited = 0; waited < Number(seconds) * 10 && !globalThis.__probeLog.some((record) => record.what === "job-done"); waited += 1) {
  await new Promise((resolve) => realTimeout(resolve, 100));
}
report({ loaded: true, records: globalThis.__probeLog, bannerFailures });
`;

/** Runs the probe from the bundle at `file` in Node with the runtime's frozen prototypes and missing globals. */
function runInNode(file, bannerFile) {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", CHECK_CHILD, file, bannerFile, String(CHECK_SECONDS), String(FROZEN.length), ...MISSING_GLOBALS], { encoding: "utf8", timeout: (CHECK_SECONDS + 30) * 1000, maxBuffer: 16 * 1024 * 1024 });
  const line = (child.stdout ?? "").trim().split("\n").pop() ?? "";
  try {
    return JSON.parse(line);
  } catch {
    return { loaded: false, error: `the check printed no result (exit ${child.status}): ${(child.stderr ?? "").trim().slice(0, 300)}`, records: [] };
  }
}

const common = { entryPoints: ["main.ts"], bundle: true, format: "esm", platform: "neutral", target: "es2022", minify: true, legalComments: "none", logLevel: "warning" };
const shim = shimPlugin();
await build({
  ...common,
  external: RUNTIME_MODULES,
  outfile: "dist/main.js",
  ...(SHIM ? { plugins: [shim.plugin], banner: { js: BANNER } } : {}),
});
const bundle = readFileSync("dist/main.js");
if (bundle.length === 0) throw new Error("dist/main.js is empty");

// The Node check bundles the same sources with the runtime modules stubbed.
await build({ ...common, outfile: "dist/check.mjs", plugins: [...(SHIM ? [shimPlugin().plugin] : []), stubPlugin], ...(SHIM ? { banner: { js: BANNER } } : {}) });
const sitesText = [
  `# sites the shim rewrote: ${shim.found.sites.length}, in ${new Set(shim.found.sites.map((site) => site.file)).size} files (file, property)`,
  ...shim.found.sites.map((site) => `${site.file}\t${site.property}`),
  `# writes to the same properties it left alone: ${shim.found.skipped.length} (file, property, operator)`,
  ...shim.found.skipped.map((site) => `${site.file}\t${site.property}\t${site.operator}`),
  "",
].join("\n");
writeFileSync("dist/shim-sites.txt", sitesText);
if (SHIM) {
  const byProperty = {};
  for (const site of shim.found.sites) byProperty[site.property] = (byProperty[site.property] ?? 0) + 1;
  const summary = Object.entries(byProperty).sort((a, b) => b[1] - a[1]).map(([property, count]) => `${property} x${count}`).join(", ");
  console.log(`shim: ${shim.found.sites.length} sites rewritten in ${new Set(shim.found.sites.map((site) => site.file)).size} files (${summary}); ${shim.found.skipped.length} compound, logical, ++ or -- writes to the same properties left alone; list in dist/shim-sites.txt`);
} else {
  console.log("shim: off");
}

if (SHIM) writeFileSync("dist/banner.js", BANNER);
const result = runInNode("./dist/check.mjs", SHIM ? "./dist/banner.js" : "none");
const notOk = [
  ...result.records.filter((record) => record.what !== "init" && record.what !== "job-done" && record.ok !== true).map((record) => `${record.what}: ${record.summary}`),
  ...(result.bannerFailures ?? []).map((failure) => `banner: ${failure}`),
];
const finished = result.records.some((record) => record.what === "job-done");
if (!result.loaded) console.log(`node check: the bundle did not load: ${result.error}`);
else if (!finished) console.log(`node check: the probe gave no job-done in ${CHECK_SECONDS} s`);
else console.log(`node check: loaded under frozen prototypes, ${result.records.filter((record) => /^q\d$/.test(record.what)).length} answers, ${notOk.length === 0 ? "all ok" : `not ok: ${notOk.join(" | ")}`}`);
console.log(`bundle: ${process.cwd()}/dist/main.js, ${bundle.length} bytes, ${gzipSync(bundle, { level: 9 }).length} bytes gzipped`);

if (process.argv.includes("--measure")) {
  // What the rewrite of computed keys costs: one 10,000-key Record of strings decoded by Schema, with the computed rewrite and
  // without it (the other rewrites and the banner stay), the median of 5 runs after one warm-up, in Node with nothing frozen.
  const source = `import * as Schema from "effect/Schema";
const decode = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.String));
const input = {};
for (let index = 0; index < 10000; index += 1) input["key" + index] = "value" + index;
export const run = () => { const started = performance.now(); decode(input); return performance.now() - started; };`;
  const medians = {};
  for (const computedKeys of [false, true]) {
    const file = `dist/measure-${computedKeys ? "with" : "without"}.mjs`;
    await build({ stdin: { contents: source, resolveDir: process.cwd(), loader: "js" }, bundle: true, format: "esm", platform: "node", target: "es2022", minify: true, logLevel: "warning", outfile: file, plugins: [shimPlugin(computedKeys).plugin], banner: { js: BANNER } });
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", 'const { run } = await import(process.argv[1]); run(); const times = Array.from({ length: 5 }, run).sort((a, b) => a - b); console.log(times[2]);', `./${file}`], { encoding: "utf8" });
    medians[computedKeys] = Number(child.stdout.trim());
  }
  console.log(`measure: decoding a 10,000-key Record of strings, median of 5 runs: ${medians[false].toFixed(2)} ms without the computed-key rewrite, ${medians[true].toFixed(2)} ms with it`);
}
if (!result.loaded || !finished || notOk.length > 0) process.exit(1);
BUILD
