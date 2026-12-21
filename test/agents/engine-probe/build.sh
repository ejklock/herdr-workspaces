#!/bin/sh
# Bundles the engine probe's two mods on the host, because the container that runs them has no network: dist/plain/main.js
# is the sidebar-sized agents list on the plain loop (plain.ts), dist/effect/main.js the same list on the Effect loop
# (effect.ts); each folder also holds the mod.json, so it installs as a mod by copying the folder. gpui-kit, gpui-base and herdr
# stay external, as bare specifiers the mod runtime provides. The dependencies come from package-lock.json (`npm ci`), at the
# exact versions package.json pins.
#
# The bundles go through the product's bundler, bin/plugin/bundle.mjs, readable as the product's own bundles are, so their
# bytes compare with today's sidebar bundle; each is also bundled minified, into dist/minified/, for the bytes alone. The same
# sources then run in Node under the mod runtime's limits (check.mjs): both bundles must draw the same tree at every stage.
# usage: sh test/agents/engine-probe/build.sh; any argument exits 2
# Prints, for each bundle, its path, its bytes, its bytes gzipped (default level) and its sha256, then the minified bytes and
# the Node check's result; exits 1 when it cannot build or the check fails. A second run writes byte-identical bundles.
set -eu
if [ "$#" -ne 0 ]; then
  echo "usage: sh test/agents/engine-probe/build.sh" >&2
  exit 2
fi
DIR=$(cd "$(dirname "$0")" && pwd)
BUNDLER=$(cd "$DIR/../../../bin/plugin" && pwd)/bundle.mjs
export BUNDLER
cd "$DIR"
npm ci --no-audit --no-fund --ignore-scripts > /dev/null
rm -rf dist
mkdir -p dist/plain dist/effect dist/minified
node --input-type=module - <<'BUILD'
import { copyFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const { bundle } = await import(pathToFileURL(process.env.BUNDLER).href);

const RUNTIME_MODULES = ["gpui-kit", "gpui-base", "herdr"];
const VARIANTS = ["plain", "effect"];

/** The size of a file in bytes and gzipped at the default level. */
function sizeOf(file) {
  const bytes = readFileSync(file);
  return { bytes: bytes.length, gzipped: gzipSync(bytes).length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

for (const variant of VARIANTS) {
  const found = await bundle({ entry: `${variant}.ts`, outfile: `dist/${variant}/main.js`, external: RUNTIME_MODULES });
  copyFileSync("mod.json", `dist/${variant}/mod.json`);
  await bundle({ entry: `${variant}.ts`, outfile: `dist/minified/${variant}.js`, external: RUNTIME_MODULES, esbuild: { minify: true, legalComments: "none" } });
  const size = sizeOf(`dist/${variant}/main.js`);
  const minified = sizeOf(`dist/minified/${variant}.js`);
  if (size.bytes === 0) throw new Error(`dist/${variant}/main.js is empty`);
  console.log(`bundle ${variant}: ${process.cwd()}/dist/${variant}/main.js, ${size.bytes} bytes, ${size.gzipped} bytes gzipped, sha256 ${size.sha256}`);
  console.log(`minified ${variant}: ${minified.bytes} bytes, ${minified.gzipped} bytes gzipped; shim: ${found.sites.length} sites rewritten in Effect's files`);
}
BUILD
node check.mjs dist/plain/main.js dist/effect/main.js
