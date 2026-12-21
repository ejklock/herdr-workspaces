import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { localMachines, machineToReach } from "@herdr-ade/kernel";

const listing = (...machines: unknown[]) => JSON.stringify({ machines });
const machine = (name: string, target: string, extra: Record<string, unknown> = {}) => ({
  name,
  target,
  via: true,
  state: "connected",
  ...extra,
});

describe("the machines that run on this computer", () => {
  it("names each machine reached through a plain sh -c, connected or not, temporary or not", () => {
    const found = localMachines(
      listing(
        machine("acme", "sh -c"),
        machine("down", "sh -c", { state: "unreachable" }),
        machine("tmp", "sh -c", { temporary: true }),
      ),
    );
    assert.deepEqual(found, new Set(["acme", "down", "tmp"]));
  });

  it("leaves out machines reached over ssh or any other command", () => {
    const found = localMachines(
      listing(
        machine("stg", "abby-stg", { via: false }),
        machine("fly", "fly ssh console -a x --pty=false -C"),
        machine("hop", "sh -c ssh box"),
        machine("pad", " sh -c"),
      ),
    );
    assert.deepEqual([...found], []);
  });

  it("keeps the local ones of a listing that also holds remote ones", () => {
    const found = localMachines(
      listing(machine("box", "ssh box"), machine("acme", "sh -c"), machine("far", "ssh far")),
    );
    assert.deepEqual([...found], ["acme"]);
  });

  it("names none for an empty list of machines", () => {
    assert.deepEqual([...localMachines(listing())], []);
  });

  it("names none for a list of remote machines only", () => {
    assert.deepEqual([...localMachines(listing(machine("a", "ssh a"), machine("b", "ssh b")))], []);
  });

  it("keeps a name with odd characters exactly as listed", () => {
    const names = ["my box", "box/1", "café", "名前", "a:b", "tab\tname", 'quote"s', "--flag"];
    const found = localMachines(listing(...names.map((name) => machine(name, "sh -c"))));
    assert.deepEqual([...found], names);
  });

  it("names none for output that is not a machine listing", () => {
    for (const text of [
      "",
      "not json",
      "[]",
      "null",
      "{}",
      JSON.stringify({ machines: "x" }),
      JSON.stringify({ machines: null }),
      listing(null, 3, { target: "sh -c" }, { name: 7, target: "sh -c" }),
    ]) {
      assert.deepEqual([...localMachines(text)], [], text);
    }
  });

  it("skips an entry that is not a machine and keeps the machines around it", () => {
    const found = localMachines(listing(null, 3, [], { name: 7, target: "sh -c" }, machine("acme", "sh -c")));
    assert.deepEqual([...found], ["acme"]);
  });
});

describe("the machine a file must be reached through", () => {
  it("reads a file on a machine that runs here as a file on this computer, and any other machine through its name", () => {
    const local = new Set(["acme"]);
    assert.equal(machineToReach("acme", local), null);
    assert.equal(machineToReach("box", local), "box");
    assert.equal(machineToReach(null, local), null);
  });

  it("reaches every named machine by its name when none runs here", () => {
    assert.equal(machineToReach("acme", new Set()), "acme");
    assert.equal(machineToReach(null, new Set()), null);
  });

  it("reaches a machine of a remote-only listing by its name", () => {
    const local = localMachines(listing(machine("box", "ssh box")));
    assert.equal(machineToReach("box", local), "box");
  });

  it("matches a name exactly, so a name that only resembles a local one is reached by its name", () => {
    const local = new Set(["acme"]);
    assert.equal(machineToReach("Acme", local), "Acme");
    assert.equal(machineToReach("acme ", local), "acme ");
  });
});
