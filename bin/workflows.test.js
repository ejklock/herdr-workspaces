import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const github = join(repo, ".github");

function yamlFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return yamlFiles(path);
    return /\.ya?ml$/.test(entry.name) ? [path] : [];
  });
}

const workflows = yamlFiles(join(github, "workflows"));
const everyFile = yamlFiles(github);

test("the repository has a release workflow", () => {
  assert.ok(workflows.some(path => path.endsWith("release.yml")));
});

for (const path of workflows) {
  test(`${path.slice(repo.length + 1)} declares its permissions at the top level`, () => {
    assert.match(readFileSync(path, "utf8"), /^permissions:/m);
  });
}

for (const path of everyFile) {
  test(`${path.slice(repo.length + 1)} pins every third-party action by a full commit SHA with its version`, () => {
    const uses = [...readFileSync(path, "utf8").matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)];
    for (const [, target, rest] of uses) {
      if (target.startsWith("./")) continue;
      assert.match(target, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, target);
      assert.match(rest, /#\s*v\d/, `${target} needs a trailing # vX.Y.Z comment`);
    }
  });
}
