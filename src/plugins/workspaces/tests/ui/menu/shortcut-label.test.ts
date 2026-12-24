import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { shortcutLabel } from "#ui/menu/shortcut-label.ts";

describe("a shortcut's label", () => {
  const cases: readonly (readonly [keys: string, mac: string, other: string])[] = [
    ["ctrl-shift-o", "⌃⇧O", "Ctrl ⇧ O"],
    ["shift-cmd-d", "⇧⌘D", "⇧ Super D"],
    ["secondary-w", "⌘W", "Ctrl W"],
    ["cmd--", "⌘-", "Super -"],
    ["-", "-", "-"],
    ["alt-A", "⌥⇧A", "Alt ⇧ A"],
    ["ctrl-pageup", "⌃Page Up", "Ctrl Page Up"],
    ["escape", "Esc", "Esc"],
    ["cmd-k cmd-s", "⌘K, ⌘S", "Super K, Super S"],
    ["shift", "⇧", "⇧"],
    ["hyper-x", "hyper-x", "hyper-x"],
    ["", "", ""],
  ];
  for (const [keys, mac, other] of cases)
    it(`reads "${keys}" as "${mac}" on macOS and "${other}" elsewhere`, () => {
      assert.equal(shortcutLabel(keys, true), mac);
      assert.equal(shortcutLabel(keys, false), other);
    });
});
