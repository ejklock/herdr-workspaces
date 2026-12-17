import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decide, type Child } from "../../src/chat/tab-memory.ts";

/**
 * A window as the toggle block drives it: what the tabs remember and which child is shown, advanced by each observation.
 */
class Window {
  chatTabs: ReadonlySet<string> = new Set();
  shown: Child = "main";
  selects: Child[] = [];

  see(tab: string | undefined, openTabs: string[], toggle = false): void {
    const decision = decide({ chatTabs: this.chatTabs, shown: this.shown, tab, openTabs, toggle });
    this.chatTabs = decision.chatTabs;
    if (decision.select !== undefined) {
      this.shown = decision.select;
      this.selects.push(decision.select);
    }
  }

  remembered(): string[] {
    return [...this.chatTabs].sort();
  }
}

describe("the child shown for the selected tab", () => {
  it("shows the chat after a toggle on a tab and remembers that tab", () => {
    const window = new Window();
    window.see("A", ["A", "B"], true);
    assert.equal(window.shown, "chat");
    assert.deepEqual(window.remembered(), ["A"]);
  });

  it("shows the terminals of a tab that was never toggled, and the chat again on coming back", () => {
    const window = new Window();
    window.see("A", ["A", "B"], true);
    window.see("B", ["A", "B"]);
    assert.equal(window.shown, "main");
    window.see("A", ["A", "B"]);
    assert.equal(window.shown, "chat");
    assert.deepEqual(window.selects, ["chat", "main", "chat"]);
  });

  it("shows the terminals again on a second toggle and forgets the tab", () => {
    const window = new Window();
    window.see("A", ["A", "B"], true);
    window.see("A", ["A", "B"], true);
    assert.equal(window.shown, "main");
    assert.deepEqual(window.remembered(), []);
  });

  it("shows the terminals of a tab created while another tab shows the chat", () => {
    const window = new Window();
    window.see("A", ["A"], true);
    window.see("C", ["A", "C"]);
    assert.equal(window.shown, "main");
    assert.deepEqual(window.remembered(), ["A"]);
  });

  it("drops a closed tab from the memory", () => {
    const window = new Window();
    window.see("A", ["A", "B"], true);
    window.see("B", ["B"]);
    assert.deepEqual(window.remembered(), []);
  });

  it("does not bring the chat back for a new tab that reuses a closed tab's id", () => {
    const window = new Window();
    window.see("A", ["A", "B"], true);
    window.see("B", ["B"]);
    window.see("A", ["A", "B"]);
    assert.equal(window.shown, "main");
  });

  it("issues no select when the app reports no selected tab, and still prunes closed tabs", () => {
    const window = new Window();
    window.see("A", ["A", "B"], true);
    window.see(undefined, ["B"]);
    assert.deepEqual(window.selects, ["chat"]);
    assert.deepEqual(window.remembered(), []);
  });

  it("ignores a toggle when no tab is selected", () => {
    const window = new Window();
    window.see(undefined, ["A"], true);
    window.see("A", ["A"]);
    assert.deepEqual(window.selects, []);
    assert.deepEqual(window.remembered(), []);
  });

  it("selects the terminals on the first look at a window whose shown child is not known", () => {
    const decision = decide({ chatTabs: new Set(), shown: undefined, tab: "A", openTabs: ["A"], toggle: false });
    assert.equal(decision.select, "main");
  });

  it("issues no select when the window already shows what the tab wants", () => {
    const window = new Window();
    window.see("A", ["A", "B"]);
    window.see("A", ["A", "B"]);
    window.see("A", ["A", "B"], true);
    window.see("A", ["A", "B"]);
    window.see("A", ["A", "B"]);
    assert.deepEqual(window.selects, ["chat"]);
  });
});
