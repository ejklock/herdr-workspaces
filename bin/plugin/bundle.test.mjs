import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bundle } from "./bundle.mjs";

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

// The runtime's frozen prototypes, and timers that refuse calls as Herdr's shell does, in front of the bundle's own code.
const RUN_FROZEN = `
const file = process.argv[1];
for (const name of ["setTimeout", "setInterval"]) {
  globalThis[name] = () => { throw new Error(name + " is not available in the shell: use cx.timer.after(ms, callback)"); };
}
for (const prototype of [Object.prototype, Function.prototype, Array.prototype, String.prototype, Number.prototype]) Object.freeze(prototype);
await import(file);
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
  return spawnSync(process.execPath, ["--input-type=module", "-e", RUN_FROZEN, file], { encoding: "utf8", timeout: 60000 });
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
