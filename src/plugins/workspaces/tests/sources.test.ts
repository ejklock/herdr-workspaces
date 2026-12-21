import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("the mod's sources never write to the console, and every role passes its own name to the warning", () => {
  const dir = new URL("../src/", import.meta.url);
  const sources = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => /\.(js|ts)$/.test(name));
  const logging = sources.filter((name) => /\bconsole\./.test(readFileSync(new URL(name, dir), "utf8")));
  assert.deepEqual(logging, []);
  for (const role of ["agents", "chrome", "spaces", "status", "switcher"]) {
    const text = readFileSync(new URL(`roles/${role}.ts`, dir), "utf8");
    assert.ok(text.includes(`roleWarning("${role}")`), `the ${role} role passes its own warning`);
  }
});

test("the mod's sources hold no masked placeholder in place of their own text", () => {
  const dir = new URL("../src/", import.meta.url);
  const placeholder = "MASKED by " + "secret-mask";
  const tainted = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(
    (name) => /\.(js|ts)$/.test(name) && readFileSync(new URL(name, dir), "utf8").includes(placeholder),
  );
  assert.deepEqual(tainted, []);
});
