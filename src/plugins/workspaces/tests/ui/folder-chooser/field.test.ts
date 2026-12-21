// Test design: the folder chooser's path field through the real kit side of the field port, over the loop's stand-in for the
// kit's text state. Each event the field reports reaches the chooser's `update` as its own message; what the chooser asks of
// the field reaches the text state.
//
// | Case                | Level                  | Scenario                                         | Asserts                                               |
// | the start           | mounted, scripted host | the dialog opens                                 | `~` is the text, selected 0..1, the keyboard taken once |
// | typing              | mounted                | the text changes, then changes again             | each change is one `typed` message with the whole text |
// | Enter               | mounted                | Enter is pressed                                 | one `submitted` message                               |
// | the keyboard        | mounted                | the field loses the keyboard and gets it back    | `fieldFocusChanged` false, then true                  |
// | a listing's folder  | mounted                | the first listing answers                        | the text state holds the resolved folder              |
// | the keyboard again  | mounted                | 600 ms after opening                             | the field is given the keyboard once more             |
// | the dialog's frame  | mounted                | the dialog is drawn                              | it tracks the one focus handle the view made          |
// | after the view stops| mounted                | the host closes the view, then every event fires | nothing reaches `update`                              |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { callArgs } from "../switcher/tree.ts";
import { listed, mountChooserOnKit } from "./rig.ts";

const CX = { notify: () => {} };

describe("the path field on the kit's text state", () => {
  it("starts holding `~`, all of it selected, and takes the keyboard once", () => {
    const { state } = mountChooserOnKit();
    assert.equal(state.value(), "~");
    assert.deepEqual(state.selected_range(), { start: 0, end: 1 });
    assert.equal(state.focusCalls, 1);
  });

  it("sends each change of the text as its own message with the whole text", () => {
    const { host, state, received } = mountChooserOnKit();
    state.set_value("/ho");
    state.emit("change", CX);
    state.set_value("/home");
    state.emit("change", CX);
    host.settle();
    assert.deepEqual(received, [
      { type: "typed", text: "/ho" },
      { type: "typed", text: "/home" },
    ]);
  });

  it("sends Enter as a message of its own", () => {
    const { state, received } = mountChooserOnKit();
    state.emit("submit", CX);
    assert.deepEqual(received, [{ type: "submitted" }]);
  });

  it("sends the keyboard leaving and coming back as messages that say which", () => {
    const { state, received } = mountChooserOnKit();
    state.emit("blur", CX);
    state.emit("focus", CX);
    assert.deepEqual(received, [
      { type: "fieldFocusChanged", focused: false },
      { type: "fieldFocusChanged", focused: true },
    ]);
  });

  it("puts the folder a listing resolved in the text state", async () => {
    const { host, machine, state } = mountChooserOnKit();
    machine.answer(0, listed("/home/me", "alpha"));
    await host.idle();
    assert.equal(state.value(), "/home/me");
  });

  it("gives the field the keyboard once more 600 ms after opening", async () => {
    const { host, state } = mountChooserOnKit();
    host.advance(599);
    assert.equal(state.focusCalls, 1);
    host.advance(1);
    await host.idle();
    assert.equal(state.focusCalls, 2);
  });

  it("tracks the one focus handle the view made on the dialog's frame", () => {
    const { host } = mountChooserOnKit();
    assert.equal(host.focusHandles.length, 1);
    assert.equal(callArgs(host.drawn!, "track_focus")?.[0], host.focusHandles[0]);
  });

  it("sends nothing to `update` once the view stopped", () => {
    const { host, state, received } = mountChooserOnKit();
    host.close();
    state.set_value("/late");
    state.emit("change", CX);
    state.emit("submit", CX);
    state.emit("blur", CX);
    state.emit("focus", CX);
    assert.deepEqual(received, []);
  });
});
