import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const lock = JSON.parse(readFileSync(join(repo, "package-lock.json"), "utf8"));

// npm ci installs only what the lockfile lists. A lockfile written over an existing node_modules can keep only the
// current machine's platform package (TypeScript ships its compiler as one), and then npm ci on another platform,
// such as the Linux release runner, has no compiler.
test("the lockfile lists every optional platform package its dependencies declare", () => {
  const missing = Object.entries(lock.packages).flatMap(([path, entry]) =>
    Object.keys(entry.optionalDependencies ?? {})
      .filter(
        (name) => !(`node_modules/${name}` in lock.packages) && !(`${path}/node_modules/${name}` in lock.packages),
      )
      .map((name) => `${path} -> ${name}`),
  );
  assert.deepEqual(missing, []);
});
