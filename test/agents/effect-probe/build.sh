#!/bin/sh
# Bundles the probe mod (main.ts and the Effect it imports) into dist/main.js, one ESM file, on the host: the container that
# runs it has no network. gpui-kit, gpui-base and herdr stay external, as bare specifiers the mod runtime provides. The
# dependencies come from package-lock.json (`npm ci`), at the exact versions package.json pins.
#
# The bundle goes through the product's bundler, bin/plugin/bundle.mjs, so the shim that lets Effect load under Herdr's frozen
# prototypes (and the maintained packages that give it TextEncoder, TextDecoder, AbortController and AbortSignal) is the
# product's one copy; its header says what it rewrites. Every rewritten site (file and property) is listed in
# dist/shim-sites.txt.
#
# After bundling, the same sources (the three runtime modules stubbed) run in Node with the same prototypes frozen and the
# same globals missing and the timer functions refusing calls, and the probe's own checks must pass there; the banner's
# Object.assign and the packages' TextEncoder and TextDecoder are compared with Node's own. The build fails otherwise.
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
BUNDLER=$(cd "$DIR/../../../bin/plugin" && pwd)/bundle.mjs
export BUNDLER
cd "$DIR"
npm ci --no-audit --no-fund --ignore-scripts > /dev/null
rm -rf dist
mkdir dist
node --input-type=module - "$@" <<'BUILD'
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const { ASSIGN_HELPER, BANNER, FROZEN_PROTOTYPES, bundle, effectShim, polyfills } = await import(pathToFileURL(process.env.BUNDLER).href);

const SHIM = !process.argv.includes("--no-shim");
const RUNTIME_MODULES = ["gpui-kit", "gpui-base", "herdr"];
// The globals Herdr's runtime lacks that Effect may call.
const MISSING_GLOBALS = [
  "setImmediate", "clearImmediate", "structuredClone", "AbortController", "AbortSignal", "MessageChannel", "TextEncoder", "TextDecoder",
  "Event", "EventTarget", "CustomEvent", "Headers", "Request", "Response", "FormData", "ReadableStream", "WritableStream",
  "TransformStream", "Intl", "BroadcastChannel", "navigator", "document", "self", "global", "WebAssembly", "requestAnimationFrame",
  "cancelAnimationFrame", "scheduler", "Worker",
];
const CHECK_SECONDS = 60;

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
const [file, bannerFile, polyfillsFile, assignHelper, seconds, frozenCount, ...missing] = process.argv.slice(1);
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

// The banner's assign helper and the packages' TextEncoder and TextDecoder against Node's own, with the prototypes frozen
// and the native classes gone, so the polyfills module takes the packages'.
const bannerFailures = [];
if (bannerFile !== "none") {
  const { readFileSync } = await import("node:fs");
  // Strict, as the bundle's module is: a failed assignment throws instead of being ignored.
  const helpers = new Function('"use strict";\\n' + readFileSync(bannerFile, "utf8") + "\\nreturn { assign: " + assignHelper + " };")();
  const polyfilled = await import(polyfillsFile);
  const shimmed = { assign: helpers.assign, TextEncoder: polyfilled.TextEncoder, TextDecoder: polyfilled.TextDecoder };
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
    same("assign: " + name, outcome(() => shimmed.assign(...build())), outcome(() => nativeAssign(...build())));
  }
  const inherited = shimmed.assign(Object.create({}), { toString() { return "own"; } });
  check("assign: an inherited read-only name is defined on the target", Object.getOwnPropertyDescriptor(inherited, "toString")?.value?.call(inherited) === "own");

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
  for (const label of ["utf-8", "UTF-8", "utf8", " Utf8 ", "latin1", "utf-16le", "ascii", "", "no-such-label"]) {
    check("TextDecoder takes the label " + JSON.stringify(label) + " as Node's does", outcome(() => new shimmed.TextDecoder(label)).threw === outcome(() => new NativeDecoder(label)).threw);
  }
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
function runInNode(file, bannerFile, polyfillsFile) {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", CHECK_CHILD, file, bannerFile, polyfillsFile, ASSIGN_HELPER, String(CHECK_SECONDS), String(FROZEN_PROTOTYPES.length), ...MISSING_GLOBALS], { encoding: "utf8", timeout: (CHECK_SECONDS + 30) * 1000, maxBuffer: 16 * 1024 * 1024 });
  const line = (child.stdout ?? "").trim().split("\n").pop() ?? "";
  try {
    return JSON.parse(line);
  } catch {
    return { loaded: false, error: `the check printed no result (exit ${child.status}): ${(child.stderr ?? "").trim().slice(0, 300)}`, records: [] };
  }
}

const common = { entryPoints: ["main.ts"], bundle: true, format: "esm", platform: "neutral", target: "es2022", minify: true, legalComments: "none", logLevel: "warning" };
const found = await bundle({ entry: "main.ts", outfile: "dist/main.js", external: RUNTIME_MODULES, shim: SHIM, esbuild: { minify: true, legalComments: "none" } });
const bundleBytes = readFileSync("dist/main.js");
if (bundleBytes.length === 0) throw new Error("dist/main.js is empty");

// The Node check bundles the same sources with the runtime modules stubbed.
const checkShim = effectShim();
const classes = await polyfills();
writeFileSync("dist/polyfills.mjs", classes.modules.text);
await build({ ...common, outfile: "dist/check.mjs", inject: classes.inject, plugins: [classes.plugin, ...(SHIM ? [checkShim.plugin] : []), stubPlugin], ...(SHIM ? { banner: { js: BANNER } } : {}) });
const sitesText = [
  `# sites the shim rewrote: ${found.sites.length}, in ${new Set(found.sites.map((site) => site.file)).size} files (file, property)`,
  ...found.sites.map((site) => `${site.file}\t${site.property}`),
  `# writes to the same properties it left alone: ${found.skipped.length} (file, property, operator)`,
  ...found.skipped.map((site) => `${site.file}\t${site.property}\t${site.operator}`),
  "",
].join("\n");
writeFileSync("dist/shim-sites.txt", sitesText);
if (SHIM) {
  const byProperty = {};
  for (const site of found.sites) byProperty[site.property] = (byProperty[site.property] ?? 0) + 1;
  const summary = Object.entries(byProperty).sort((a, b) => b[1] - a[1]).map(([property, count]) => `${property} x${count}`).join(", ");
  console.log(`shim: ${found.sites.length} sites rewritten in ${new Set(found.sites.map((site) => site.file)).size} files (${summary}); ${found.skipped.length} compound, logical, ++ or -- writes to the same properties left alone; list in dist/shim-sites.txt`);
} else {
  console.log("shim: off");
}

if (SHIM) writeFileSync("dist/banner.js", BANNER);
const result = runInNode("./dist/check.mjs", SHIM ? "./dist/banner.js" : "none", "./dist/polyfills.mjs");
const notOk = [
  ...result.records.filter((record) => record.what !== "init" && record.what !== "job-done" && record.ok !== true).map((record) => `${record.what}: ${record.summary}`),
  ...(result.bannerFailures ?? []).map((failure) => `banner: ${failure}`),
];
const finished = result.records.some((record) => record.what === "job-done");
if (!result.loaded) console.log(`node check: the bundle did not load: ${result.error}`);
else if (!finished) console.log(`node check: the probe gave no job-done in ${CHECK_SECONDS} s`);
else console.log(`node check: loaded under frozen prototypes, ${result.records.filter((record) => /^q\d$/.test(record.what)).length} answers, ${notOk.length === 0 ? "all ok" : `not ok: ${notOk.join(" | ")}`}`);
console.log(`bundle: ${process.cwd()}/dist/main.js, ${bundleBytes.length} bytes, ${gzipSync(bundleBytes, { level: 9 }).length} bytes gzipped`);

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
    await build({ stdin: { contents: source, resolveDir: process.cwd(), loader: "js" }, bundle: true, format: "esm", platform: "node", target: "es2022", minify: true, logLevel: "warning", outfile: file, plugins: [effectShim({ computedKeys }).plugin], banner: { js: BANNER } });
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", 'const { run } = await import(process.argv[1]); run(); const times = Array.from({ length: 5 }, run).sort((a, b) => a - b); console.log(times[2]);', `./${file}`], { encoding: "utf8" });
    medians[computedKeys] = Number(child.stdout.trim());
  }
  console.log(`measure: decoding a 10,000-key Record of strings, median of 5 runs: ${medians[false].toFixed(2)} ms without the computed-key rewrite, ${medians[true].toFixed(2)} ms with it`);
}
if (!result.loaded || !finished || notOk.length > 0) process.exit(1);
BUILD
