// The open's copies made by this machine's own `find` and `rsync` on scratch folders: what a listing names and what a mirror
// carries depend on those programs' flags, which a scripted host cannot check. Only the socket's probe and Herdr's start
// are stood in for. macOS ships other builds of both programs, so a run there checks those.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

register("../../tests/adapters/herdr-hooks.mjs", import.meta.url);
const { openWorkspaceWindow } = await import("#adapters/open-window.ts");

const missing = ["/usr/bin/find", "/usr/bin/rsync", "/bin/test"].filter((program) => !existsSync(program));

function write(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "x");
}

/** A host that runs each program for real but the socket's probe, which answers once Herdr was started, and Herdr's start. */
function realHost() {
  const notices: { title: string }[] = [];
  let launched = false;
  const exec = (command: string, args: string[]) => {
    if (command === "/usr/bin/open") launched = true;
    if (command === "/usr/bin/open" || command === "/bin/sh") return { code: launched ? 0 : 1, stdout: "", stderr: "" };
    const ran = spawnSync(command, args, { encoding: "utf8" });
    return { code: ran.status, stdout: ran.stdout, stderr: ran.stderr };
  };
  const verbs: Record<string, (command: Record<string, unknown>) => unknown> = {
    exec: async ({ command, args }) => exec(command as string, args as string[]),
    readTextFile: async ({ path }) => (existsSync(path as string) ? readFileSync(path as string, "utf8") : null),
    writeTextFile: async ({ path, text }) => writeFileSync(path as string, text as string),
    // Herdr answers these at once, with no promise.
    notify: ({ notice }) => notices.push(notice as { title: string }),
    shared: () => undefined,
    panes: () => [],
  };
  const run = (command: { verb: string } & Record<string, unknown>) => {
    const answer = verbs[command.verb];
    if (answer === undefined) throw new Error(`unexpected verb ${command.verb}`);
    return answer(command);
  };
  return { run: run as never, notices, wasLaunched: () => launched };
}

test(
  "a window's home gets each installed mod, a linked one as files, without its hidden folders",
  { skip: missing.length > 0 && `needs ${missing.join(", ")}` },
  async (t) => {
    const userHome = mkdtempSync(join(tmpdir(), "ek-open-window-"));
    t.after(() => rmSync(userHome, { recursive: true, force: true }));
    const main = join(userHome, ".config/herdr-app");
    const windowMods = join(userHome, ".config/herdr-app-windows/base/mods");
    write(join(main, "layouts/Workspaces.json"));
    write(join(main, "mods/workspaces/main.js"));
    write(join(main, "mods/browser/main.js"));
    write(join(main, "mods/browser/.installed-from"));
    write(join(main, "mods/browser/.frames/t-f1.jpg"));
    write(join(main, "mods/browser/.frames/old/t-f0.jpg"));
    write(join(main, "mods/browser/icons/globe.svg"));
    write(join(main, "mods/.staging/main.js"));
    write(join(main, "mods/a-file"));
    write(join(userHome, "checkout/main.js"));
    symlinkSync(join(userHome, "checkout"), join(main, "mods/linked"));
    symlinkSync(join(userHome, "nowhere"), join(main, "mods/dangling"));
    write(join(main, "mods/half/main.js"));
    symlinkSync(join(userHome, "nowhere"), join(main, "mods/half/gone"));
    write(join(main, "helpers/reader-helper/1.0/reader-helper"));
    symlinkSync(join(userHome, "nowhere"), join(main, "helpers/reader-helper/gone"));
    write(join(windowMods, "only-here/main.js"));

    const host = realHost();
    await openWorkspaceWindow(
      { type: "openWindow", id: "base", userHome, appHome: main, mainHome: main },
      host.run,
      () => Promise.resolve(),
    );

    assert.deepEqual(readdirSync(windowMods).sort(), ["browser", "half", "linked", "only-here", "workspaces"]);
    assert.deepEqual(readdirSync(join(windowMods, "browser")).sort(), [".installed-from", "icons", "main.js"]);
    assert.deepEqual(readdirSync(join(windowMods, "browser/icons")), ["globe.svg"]);
    assert.deepEqual(readdirSync(join(windowMods, "linked")), ["main.js"]);
    assert.deepEqual(readdirSync(join(windowMods, "half")), ["main.js"]);
    assert.deepEqual(
      host.notices.map((notice) => notice.title),
      ["The window opens without all of the mod half", "The window opens without all of the chat's helper"],
    );
    assert.ok(host.wasLaunched());
  },
);
