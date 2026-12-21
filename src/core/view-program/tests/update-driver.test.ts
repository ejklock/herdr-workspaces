import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "@herdr-ade/view-program/testing";
import { INITIAL, makeRig } from "./support.ts";

describe("the update driver", () => {
  it("runs the messages in order and gathers the commands each one asked for", () => {
    const { program } = makeRig();
    const result = driveUpdate(program.update, INITIAL, [
      { type: "add", text: "a" },
      { type: "ask", command: { type: "echo", text: "e" } },
      { type: "add", text: "b" },
      { type: "ask", command: { type: "never" } },
    ]);
    assert.deepEqual(result.model.log, ["a", "b"]);
    assert.deepEqual(result.commands, [{ type: "echo", text: "e" }, { type: "never" }]);
  });

  it("keeps the model after every message, so a table can assert each step", () => {
    const { program } = makeRig();
    const result = driveUpdate(program.update, INITIAL, [
      { type: "add", text: "a" },
      { type: "same" },
      { type: "add", text: "b" },
    ]);
    assert.deepEqual(
      result.models.map((model) => model.log),
      [["a"], ["a"], ["a", "b"]],
    );
    assert.equal(result.models[0], result.models[1], "a message that changes nothing keeps the same model object");
  });

  it("answers the starting model and no commands for no messages", () => {
    const { program } = makeRig();
    const result = driveUpdate(program.update, INITIAL, []);
    assert.equal(result.model, INITIAL);
    assert.deepEqual(result.commands, []);
    assert.deepEqual(result.models, []);
  });
});
