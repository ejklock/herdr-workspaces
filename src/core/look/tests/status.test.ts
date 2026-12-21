import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BLOCKED_MARK,
  COMPACT_BLOCKED_MARK,
  STATUS_DOT,
  STATUS_LOOKS,
  STATUS_PILL_TINT,
  WORKING_DOTS,
  statusLook,
  withAlpha,
} from "@herdr-ade/look";

describe("how an agent's status looks", () => {
  it("gives each status its icon, theme color and label", () => {
    assert.deepEqual(STATUS_LOOKS, {
      blocked: { icon: "circle-alert", color: "blocked", label: "Needs you" },
      working: { icon: "loader-circle", color: "accent", label: "Working" },
      done: { icon: "circle-check", color: "done", label: "Done" },
      idle: { icon: "circle", color: "muted", label: "Idle" },
    });
  });

  it("looks up a status, and shows an unknown one as idle", () => {
    assert.equal(statusLook("working").label, "Working");
    assert.equal(statusLook("blocked").color, "blocked");
    for (const status of ["", "error", "WORKING", "constructor", "__proto__"]) {
      assert.deepEqual(statusLook(status), STATUS_LOOKS.idle, status);
    }
  });
});

describe("the marks that say a status", () => {
  it("draws the status dot of a pill and of the status bar 6 px across", () => {
    assert.deepEqual(STATUS_DOT, { size: 6, radius: 3 });
  });

  it("draws a working agent's three dots 4 px across, 2 px apart", () => {
    assert.deepEqual(WORKING_DOTS, { count: 3, size: 4, gap: 2 });
  });

  it("draws the needs-you mark on a 14 px rounded square tinted at 16%", () => {
    assert.deepEqual(BLOCKED_MARK, { size: 14, radius: 4, tint: "29", glyph: "?", glyphSize: 10 });
  });

  it("draws the compact needs-you mark as a bold exclamation mark on a 14 px rounded square tinted at 15%", () => {
    assert.deepEqual(COMPACT_BLOCKED_MARK, { size: 14, radius: 4, tint: "26", glyph: "!", glyphSize: 10.5 });
  });

  it("tints a status pill at 15%", () => {
    assert.equal(STATUS_PILL_TINT, "26");
  });

  it("adds an alpha to a six-digit color", () => {
    assert.equal(withAlpha("#3fae6a", STATUS_PILL_TINT), "#3fae6a26");
    assert.equal(withAlpha("#3fae6a", BLOCKED_MARK.tint), "#3fae6a29");
  });
});
