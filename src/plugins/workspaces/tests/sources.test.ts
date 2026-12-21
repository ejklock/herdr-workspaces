import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("the mod's sources hold no masked placeholder in place of their own text", () => {
  const dir = new URL("../src/", import.meta.url);
  const placeholder = "MASKED by " + "secret-mask";
  const tainted = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(
    (name) => /\.(js|ts)$/.test(name) && readFileSync(new URL(name, dir), "utf8").includes(placeholder),
  );
  assert.deepEqual(tainted, []);
});
