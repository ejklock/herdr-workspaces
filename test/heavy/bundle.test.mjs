import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bundle } from "../../bin/plugin/bundle.mjs";

const repo = resolve(import.meta.dirname, "..", "..");
const RUNTIME_MODULES = ["gpui-kit", "gpui-base", "herdr"];
// Where a bundle's `effect` imports resolve from: the fixtures live in a scratch folder with no node_modules of its own.
const nodePaths = [join(repo, "node_modules")];

// A program that uses Effect the way a mod will: it runs an effect, and decodes Records and a Struct whose keys are names
// Object.prototype already holds, which Effect assigns to objects that inherit them while it builds its schemas. It prints
// what each returned as one JSON line.
const EFFECT_PROGRAM = `
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const record = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.String));
const struct = Schema.decodeUnknownSync(Schema.Struct({ valueOf: Schema.String }));
process.stdout.write(JSON.stringify({
  ran: Effect.runSync(Effect.succeed(42)),
  constructorKey: record({ constructor: "x" }),
  toStringKey: record({ toString: "x" }),
  valueOfField: struct({ valueOf: "x" }),
}) + "\\n");
`;

// A program that imports the three modules Herdr's mod runtime provides, beside Effect.
const RUNTIME_IMPORTS = `
import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { exec } from "herdr";
import * as Effect from "effect/Effect";
export default class Probe extends View { run() { return [v_flex, exec, Effect.succeed(1)]; } }
`;

// The runtime's frozen prototypes, timers that refuse calls as Herdr's shell does, and none of the globals Herdr's runtime
// lacks (the classes the bundle's polyfills stand in for, `global` and `self` among them), in front of the bundle's own code.
const RUN_FROZEN = `
const file = process.argv[1];
const missing = [
  "TextEncoder", "TextDecoder", "AbortController", "AbortSignal", "EventTarget", "Event", "global", "self", "Buffer", "atob",
  "btoa", "structuredClone", "setImmediate", "WebAssembly", "Intl",
];
for (const name of missing) delete globalThis[name];
for (const name of ["setTimeout", "setInterval"]) {
  globalThis[name] = () => { throw new Error(name + " is not available in the shell: use cx.timer.after(ms, callback)"); };
}
for (const prototype of [Object.prototype, Function.prototype, Array.prototype, String.prototype, Number.prototype]) Object.freeze(prototype);
await import(file);
`;

// A program that uses the four classes the way Effect and a mod do and prints what each did as one JSON line. The names are
// free references, so a bundle takes them from its own scope or from the runtime.
const POLYFILL_PROGRAM = `
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

const bytes = (...values) => new Uint8Array(values);
// What the decode raises: "TypeError" for the error the Encoding standard names, "decoded" when it raised none.
const refused = (decode) => {
  try {
    decode();
    return "decoded";
  } catch (error) {
    return error instanceof TypeError ? "TypeError" : String(error);
  }
};

const text = "h\u00e9llo \u20ac\ud834\udd1e";
const encoded = new TextEncoder().encode(text);
const results = {
  roundTrip: new TextDecoder().decode(encoded) === text,
  encodedBytes: encoded.length,
  invalid: new TextDecoder().decode(bytes(0x61, 0xc3, 0x28)),
  fatal: refused(() => new TextDecoder("utf-8", { fatal: true }).decode(bytes(0xc3, 0x28))),
  bomDropped: new TextDecoder().decode(bytes(0xef, 0xbb, 0xbf, 0x61)),
  bomKept: new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes(0xef, 0xbb, 0xbf, 0x61)),
  streamed: (() => {
    const decoder = new TextDecoder();
    return decoder.decode(bytes(0xc3), { stream: true }) + decoder.decode(bytes(0xa9));
  })(),
};

const controller = new AbortController();
const reason = new Error("stop");
let listened = 0;
controller.signal.addEventListener("abort", () => { listened += 1; });
controller.abort(reason);
results.abort = { aborted: controller.signal.aborted, reason: controller.signal.reason === reason, listened };

try {
  const source = new AbortController();
  const combined = AbortSignal.any([source.signal]);
  source.abort("because");
  results.any = { aborted: combined.aborted, reason: combined.reason };
} catch (error) {
  results.any = String(error);
}

const interrupter = new AbortController();
const running = Effect.runPromiseExit(Effect.never, { signal: interrupter.signal });
interrupter.abort();
const exit = await running;
results.interrupted = Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause);

results.globals = ["TextEncoder", "TextDecoder", "AbortController", "AbortSignal"].filter((name) => Object.hasOwn(globalThis, name));
process.stdout.write(JSON.stringify(results) + "\\n");
`;

// A program that prints whether each of the four names, as the bundle sees it, is the runtime's own.
const NATIVE_PROGRAM = `
process.stdout.write(JSON.stringify({
  TextEncoder: TextEncoder === globalThis.TextEncoder,
  TextDecoder: TextDecoder === globalThis.TextDecoder,
  AbortController: AbortController === globalThis.AbortController,
  AbortSignal: AbortSignal === globalThis.AbortSignal,
}) + "\\n");
`;

let scratch;
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "bundle-test-"));
});
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** Bundles `source` as a mod is bundled and returns the path of the output file. */
async function bundled(name, source, options = {}) {
  const entry = join(scratch, `${name}.ts`);
  // `.mjs`: a bundle with no import or export left would otherwise run as a sloppy script, where a refused write is ignored.
  const outfile = join(scratch, `${name}.mjs`);
  writeFileSync(entry, source);
  await bundle({ entry, outfile, external: RUNTIME_MODULES, nodePaths, ...options });
  return outfile;
}

/** Runs the bundle at `file` in Node with the prototypes frozen and the timers refusing calls. */
function runFrozen(file) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", RUN_FROZEN, file], {
    encoding: "utf8",
    timeout: 60000,
  });
}

test("an Effect program runs and decodes under frozen prototypes when bundled with the shim", async () => {
  const run = runFrozen(await bundled("with-shim", EFFECT_PROGRAM));
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim()), {
    ran: 42,
    constructorKey: { constructor: "x" },
    toStringKey: { toString: "x" },
    valueOfField: { valueOf: "x" },
  });
});

test("a mod that declares its own top-level __set, __assign and __define bundles with the shim and runs under frozen prototypes", async () => {
  const program = `
import * as Schema from "effect/Schema";
const __set = "the mod's set";
const __assign = "the mod's assign";
const __define = "the mod's define";
const record = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.String));
process.stdout.write(JSON.stringify({ own: [__set, __assign, __define], decoded: record({ constructor: "x" }) }) + "\\n");
`;
  const run = runFrozen(await bundled("own-names", program));
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim()), {
    own: ["the mod's set", "the mod's assign", "the mod's define"],
    decoded: { constructor: "x" },
  });
});

test("the same program bundled without the shim fails with the read-only error", async () => {
  const run = runFrozen(await bundled("without-shim", EFFECT_PROGRAM, { shim: false }));
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /read.?only/i);
});

test("gpui-kit, gpui-base and herdr stay imports of the output while Effect is bundled into it", async () => {
  const output = readFileSync(await bundled("externals", RUNTIME_IMPORTS), "utf8");
  for (const name of RUNTIME_MODULES) assert.match(output, new RegExp(`from "${name}"`), name);
  assert.doesNotMatch(output, /from "effect/);
});

test("the bundle is not minified and carries no source map", async () => {
  const output = readFileSync(await bundled("readable", EFFECT_PROGRAM), "utf8");
  assert.ok(output.split("\n").length > 1000, "a stack in Herdr's log names a line of the output");
  assert.doesNotMatch(output, /sourceMappingURL/);
});

test("TextEncoder and TextDecoder round-trip text and decode as the Encoding standard says, with none of them a global", async () => {
  const run = runFrozen(await bundled("polyfills", POLYFILL_PROGRAM));
  assert.equal(run.status, 0, run.stderr);
  const results = JSON.parse(run.stdout.trim());
  assert.equal(results.roundTrip, true);
  assert.equal(results.encodedBytes, 14);
  assert.equal(results.invalid, "a\ufffd(", "an invalid byte gives one U+FFFD and the next byte stays");
  assert.equal(results.fatal, "TypeError");
  assert.equal(results.bomDropped, "a");
  assert.equal(results.bomKept, "\ufeffa");
  assert.equal(results.streamed, "\u00e9", "a sequence split between two calls decodes once the stream option is set");
  assert.deepEqual(results.globals, []);
});

test("an AbortController sets aborted and reason and calls an abort listener once, and a signal combines and interrupts Effect", async () => {
  const run = runFrozen(await bundled("polyfills", POLYFILL_PROGRAM));
  assert.equal(run.status, 0, run.stderr);
  const results = JSON.parse(run.stdout.trim());
  assert.deepEqual(results.abort, { aborted: true, reason: true, listened: 1 });
  assert.deepEqual(results.any, { aborted: true, reason: "because" });
  assert.equal(results.interrupted, true);
});

test("a runtime that has the four classes gives the bundle its own, not a package's", async () => {
  const run = spawnSync(process.execPath, [await bundled("native", NATIVE_PROGRAM)], {
    encoding: "utf8",
    timeout: 60000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim()), {
    TextEncoder: true,
    TextDecoder: true,
    AbortController: true,
    AbortSignal: true,
  });
});

test("a bundle whose code names none of the four classes carries none of the packages' code", async () => {
  const output = readFileSync(await bundled("unused", `process.stdout.write("no classes\\n");`), "utf8");
  assert.doesNotMatch(output, /AbortController|AbortSignal|TextDecoder|TextEncoder/);
  assert.ok(output.length < 3000, `${output.length} bytes`);
});

test("a bundle that names only TextEncoder carries no abort code", async () => {
  const output = readFileSync(
    await bundled("encoder-only", `process.stdout.write(String(new TextEncoder().encode("a")) + "\\n");`),
    "utf8",
  );
  assert.doesNotMatch(output, /AbortController|AbortSignal/);
});

test("a runtime that has only the abort classes gives the bundle its own and a package's text classes", async () => {
  const program = `
  process.stdout.write(JSON.stringify({
    abort: AbortController === globalThis.AbortController && AbortSignal === globalThis.AbortSignal,
    text: new TextDecoder().decode(new TextEncoder().encode("h\u00e9")) === "h\u00e9",
  }) + "\\n");
  `;
  const script = "delete globalThis.TextEncoder; delete globalThis.TextDecoder; await import(process.argv[1]);";
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script, await bundled("mixed", program)], {
    encoding: "utf8",
    timeout: 60000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim()), { abort: true, text: true });
});

const USAGE = "usage: node bin/plugin/bundle.mjs [--no-shim] [--external <module>]... --outfile <file> <entry>";

/** Runs the bundler's command line from the repository, where it finds esbuild and acorn. */
function bundler(...args) {
  return spawnSync(process.execPath, [join(repo, "bin", "plugin", "bundle.mjs"), ...args], {
    cwd: repo,
    encoding: "utf8",
    timeout: 60000,
  });
}

for (const [title, args] of [
  ["no arguments", []],
  ["an unknown flag", ["--unknown", "--outfile", "out.mjs", "entry.ts"]],
  ["--outfile but no entry", ["--outfile", "out.mjs"]],
  ["--external missing its value", ["--outfile", "out.mjs", "entry.ts", "--external"]],
]) {
  test(`the command line given ${title} exits 2 and prints the usage line, writing nothing`, () => {
    const outfile = join(scratch, "refused.mjs");
    const run = bundler(...args.map((arg) => (arg === "out.mjs" ? outfile : arg)));
    assert.equal(run.status, 2, run.stderr);
    assert.equal(run.stderr.trim(), USAGE);
    assert.equal(run.stdout, "");
    assert.equal(existsSync(outfile), false);
  });
}

test("the command line given an entry and an --outfile exits 0 and writes the bundle", () => {
  const entry = join(scratch, "cli-entry.mjs");
  const outfile = join(scratch, "cli-out.mjs");
  writeFileSync(entry, `process.stdout.write("from the command line\\n");`);
  const run = bundler("--outfile", outfile, entry);
  assert.equal(run.status, 0, run.stderr);
  const output = spawnSync(process.execPath, [outfile], { encoding: "utf8", timeout: 60000 });
  assert.equal(output.stdout, "from the command line\n");
});
