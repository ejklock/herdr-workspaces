import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { foundProjects, keptOrder, projectsOf } from "#kernel/projects.ts";

const agent = (space: string, status: string) => ({ space, status });
const SPACES = [
  { id: "a", name: "Ação social", branch: "main", active: true },
  { id: "b", name: "billing api", branch: "feat/PDF-export", active: false },
  { id: "c", name: "Site", branch: null, active: false },
];
const listed = (agents: { space: string; status: string }[] = []) => projectsOf(SPACES, agents, { b: "#112233" });
const ids = (projects: readonly { id: string }[]) => projects.map((project) => project.id);

describe("the projects of the list", () => {
  it("count the agents that wait, are done and work, and no other", () => {
    const [a, b, c] = listed([
      agent("b", "blocked"),
      agent("b", "working"),
      agent("b", "working"),
      agent("a", "idle"),
      agent("c", "done"),
      agent("gone", "blocked"),
    ]);
    assert.deepEqual(a, {
      id: "a",
      name: "Ação social",
      branch: "main",
      color: undefined,
      shown: true,
      agents: { blocked: 0, done: 0, working: 0 },
    });
    assert.deepEqual([b?.color, b?.shown, b?.agents], ["#112233", false, { blocked: 1, done: 0, working: 2 }]);
    assert.deepEqual([c?.branch, c?.agents.done], [undefined, 1]);
  });
});

describe("the order of the list", () => {
  it("starts with the projects that wait for the person, each part as the sidebar has it", () => {
    assert.deepEqual(keptOrder([], listed([agent("c", "blocked"), agent("b", "working")])), ["c", "a", "b"]);
    assert.deepEqual(keptOrder([], listed()), ["a", "b", "c"]);
  });

  it("moves no project while the list is open, and puts one that came at the end", () => {
    const order = keptOrder([], listed());
    assert.equal(keptOrder(order, listed([agent("c", "blocked")])), order);
    assert.deepEqual(keptOrder(["b", "gone"], listed()), ["b", "gone", "a", "c"]);
  });
});

describe("the projects a text finds", () => {
  const found = (query: string) => ids(foundProjects(listed(), ["c", "a", "b", "gone"], query));

  it("are all of them for a blank text, in the order given, without the ones that are gone", () => {
    assert.deepEqual(found(""), ["c", "a", "b"]);
    assert.deepEqual(found("  "), ["c", "a", "b"]);
  });

  it("have every word in the name or the branch, in any case and accent", () => {
    assert.deepEqual(found("acao"), ["a"]);
    assert.deepEqual(found("AÇÃO"), ["a"]);
    assert.deepEqual(found("pdf bill"), ["b"]);
    assert.deepEqual(found("i"), ["c", "a", "b"]);
    assert.deepEqual(found("bill main"), []);
  });
});
