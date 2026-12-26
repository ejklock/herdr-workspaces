import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PANE_BUTTONS_SHARED } from "../src/chat/pane-buttons.ts";

const source = resolve(import.meta.dirname, "..");
const repository = resolve(source, "..", "..", "..");

// Each mod, and the folder an earlier build put its bundle in.
const mods: Record<string, string> = {
  chat: "chat",
  "chat-view": "chat-view",
  usage: "usage",
  "pane-header": "pane-header",
  "tab-bar": "tab-bar",
};
// What Herdr's mod runtime provides: the only imports a bundle keeps.
const HOST_MODULES = new Set(["herdr", "gpui-kit", "gpui-base"]);

let root: string;
let plugin: string;

const built = (...path: string[]) => join(root, "build", "agents", "mods", ...path);
const emit = () =>
  spawnSync("npm", ["run", "emit", "--silent"], {
    cwd: plugin,
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "", HOME: root },
  });
const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? filesUnder(join(dir, entry.name)).map((file) => `${entry.name}/${file}`) : [entry.name],
    )
    .sort();
const importedModules = (text: string): string[] =>
  [...text.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)].map((match) => match[1] ?? "");

// A copy of the plugin's sources, tracked mod files and build scripts at the place a checkout holds them, beside the
// repository's shared plugin scripts and its installed packages, and with no Herdr type files anywhere, as on a CI
// runner.
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "agents-emit-")));
  plugin = join(root, "src", "plugins", "agents");
  cpSync(join(repository, "bin", "plugin"), join(root, "bin", "plugin"), { recursive: true });
  for (const name of ["src", "bin", "mods"]) cpSync(join(source, name), join(plugin, name), { recursive: true });
  for (const name of ["package.json", "tsconfig.json"]) cpSync(join(source, name), join(plugin, name));
  cpSync(join(repository, "tsconfig.base.json"), join(root, "tsconfig.base.json"));
  symlinkSync(join(repository, "node_modules"), join(root, "node_modules"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("emitting the agents plugin without Herdr's type files", () => {
  it("writes one main.js in each mod's folder, the bundle itself, beside the mod's own files", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    for (const mod of Object.keys(mods)) {
      const scripts = filesUnder(built(mod)).filter((file) => file.endsWith(".js"));
      assert.deepEqual(scripts, ["main.js"], mod);
      assert.ok(existsSync(built(mod, "mod.json")), mod);
      assert.doesNotMatch(readFileSync(built(mod, "main.js"), "utf8"), /^export \{ default \} from "\.\//, mod);
    }
    assert.ok(existsSync(built("pane-header", "split-right.svg")));
    assert.ok(existsSync(built("chat-view", "LICENSE-lucide.txt")));
  });

  it("keeps only the host's modules as imports of each bundle", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    for (const mod of Object.keys(mods)) {
      const imports = importedModules(readFileSync(built(mod, "main.js"), "utf8"));
      assert.deepEqual(
        imports.filter((specifier) => !HOST_MODULES.has(specifier)),
        [],
        mod,
      );
    }
  });

  it("builds the pane header from TypeScript, reading the pane buttons under the key the toggle shares", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    const header = readFileSync(built("pane-header", "main.js"), "utf8");
    assert.ok(header.includes(`"${PANE_BUTTONS_SHARED}"`), "the pane header reads the key the toggle shares");
    assert.match(header, /export\s*\{\s*\w+ as default\s*\}|export default/);
  });

  it("empties a mod's build folder first, so no file or folder of an earlier build stays beside the bundle", () => {
    assert.equal(emit().status, 0);
    writeFileSync(built("usage", "stale.js"), "export {};\n");
    for (const [mod, folder] of Object.entries(mods)) {
      mkdirSync(built(mod, folder), { recursive: true });
      writeFileSync(built(mod, folder, "main.js"), "export {};\n");
    }
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    assert.ok(!existsSync(built("usage", "stale.js")));
    for (const [mod, folder] of Object.entries(mods)) assert.ok(!existsSync(built(mod, folder)), mod);
  });

  it("stops at a syntax error in a source", () => {
    writeFileSync(join(plugin, "src", "mods", "pane-header", "broken.ts"), "export const x = ;\n");
    writeFileSync(
      join(plugin, "src", "mods", "pane-header", "main.ts"),
      `${readFileSync(join(plugin, "src", "mods", "pane-header", "main.ts"), "utf8")}\nexport { x } from "./broken.ts";\n`,
    );
    const run = emit();
    assert.notEqual(run.status, 0);
    assert.ok(!existsSync(built("pane-header", "main.js")));
  });
});
