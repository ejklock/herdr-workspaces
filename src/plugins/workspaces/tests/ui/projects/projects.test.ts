// Test design: the list of projects driven through its public entry (`#ui/projects/index.ts`) on the scripted host, with a field
// a test types into and a scroll that records where it was sent.
//
// | Case        | Scenario                                             | Asserts                                                     |
// | rows        | three projects, one that waits                       | order, badge, name, branch, counts, the check of the shown  |
// | keyboard    | Enter at once; arrows past both ends; Escape         | the first other project; the row and its scroll; the close  |
// | filter      | a typed text; one that finds nothing                 | the rows left; Enter takes the first; the empty line        |
// | clicks      | another project; the shown one                       | close then show; only the close                             |
// | live        | an agent starts to wait while the list is open       | its count changes and no row moves                          |
// | leaving     | the picked row, or one above it, leaves the list     | the keyboard goes to the neighbour; the list scrolls to it  |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import type { Project } from "#kernel/projects.ts";
import { FakeField } from "../folder-chooser/rig.ts";
import { THEME, noFailureExpected } from "../switcher/rig.ts";
import { byId, callArgs, click, ids, texts } from "../switcher/tree.ts";

const { projectsList } = await import("#ui/projects/index.ts");

const project = (id: string, name: string, rest: Partial<Project> = {}): Project => ({
  id,
  name,
  branch: undefined,
  color: undefined,
  shown: false,
  agents: { blocked: 0, done: 0, working: 0 },
  ...rest,
});

const PROJECTS = [
  project("a", "Alpha", { shown: true, branch: "main" }),
  project("b", "Beta", { agents: { blocked: 0, done: 1, working: 2 } }),
  project("c", "Gamma", { agents: { blocked: 1, done: 0, working: 0 } }),
];

function mountProjects(start: readonly Project[] = PROJECTS) {
  const state = { projects: start };
  const field = new FakeField();
  const scrolls: number[] = [];
  const seen: unknown[] = [];
  const { program, adapters } = projectsList({
    theme: () => THEME as never,
    projects: () => state.projects,
    makeHandles: () => ({
      frame: {} as never,
      field: field as never,
      scroll: { scroll_to_item: (index: number) => scrolls.push(index) } as never,
    }),
  });
  const record = (command: unknown): void => {
    seen.push(command);
  };
  const host = mountOnScriptedHost(
    program,
    { adapters: { closeOverlay: record, closeThen: record, ...adapters } as never, commandFailed: noFailureExpected },
    {},
    { role: "projects", overlay: "ov1" },
  );
  host.settle();
  const press = (key: string) => {
    const handler = callArgs(host.drawn!, "on_key_down")?.[0] as (event: object, cx: object) => void;
    handler({ key }, { stop_propagation: () => {} });
    host.settle();
  };
  const type = (text: string) => {
    field.type(text);
    host.settle();
  };
  const enter = () => {
    field.enter();
    host.settle();
  };
  const rows = () => ids(byId(host.drawn!, "projects-list")!).filter((id) => /^project-[a-z]$/.test(id));
  const picked = () => rows().filter((id) => callArgs(byId(host.drawn!, id), "bg")?.[0] === THEME.selected);
  return { host, state, seen, scrolls, press, type, enter, rows, picked };
}

const show = (id: string) => ({
  type: "closeThen",
  id: "ov1",
  action: { type: "run", name: "space.select", args: { id } },
});
const CLOSE = { type: "closeOverlay", id: "ov1" };

describe("the list of projects", () => {
  it("draws who waits for the person first, each with its badge, its branch and its agents by state", () => {
    const { host, rows } = mountProjects();
    assert.deepEqual(rows(), ["project-c", "project-a", "project-b"]);
    assert.deepEqual(texts(byId(host.drawn!, "project-c")!), ["G", "Gamma", "1"]);
    assert.deepEqual(texts(byId(host.drawn!, "project-a")!), ["A", "Alpha", "main"]);
    assert.deepEqual(texts(byId(host.drawn!, "project-b")!), ["B", "Beta", "1", "2"]);
    assert.deepEqual(callArgs(byId(host.drawn!, "project-blocked-c"), "text_color"), [THEME.blocked]);
    const checked = (id: string) => JSON.stringify(byId(host.drawn!, id)).includes("check.svg");
    assert.deepEqual([checked("project-a"), checked("project-b")], [true, false]);
  });

  it("goes to the first project that is not the shown one on Enter", () => {
    const waiting = mountProjects();
    waiting.enter();
    assert.deepEqual(waiting.seen, [show("c")]);
    const calm = mountProjects(PROJECTS.slice(0, 2));
    assert.deepEqual(calm.picked(), ["project-b"]);
    calm.enter();
    assert.deepEqual(calm.seen, [show("b")]);
  });

  it("moves with the arrows, around both ends, and scrolls to the row", () => {
    const { picked, press, scrolls, enter, seen } = mountProjects();
    press("up");
    assert.deepEqual(picked(), ["project-b"]);
    press("down");
    press("down");
    assert.deepEqual(picked(), ["project-a"]);
    assert.deepEqual(scrolls, [2, 0, 1]);
    enter();
    assert.deepEqual(seen, [CLOSE], "the shown project only closes the list");
  });

  it("closes on Escape", () => {
    const { press, seen } = mountProjects();
    press("escape");
    assert.deepEqual(seen, [CLOSE]);
  });

  it("filters by what is typed, and Enter takes the first row left", () => {
    const { type, rows, enter, seen, press, picked, scrolls } = mountProjects();
    press("up");
    type("a");
    assert.deepEqual(scrolls, [2, 0], "the list goes back to its top");
    assert.deepEqual(picked(), ["project-c"], "a new text starts at the first row again");
    type("bet");
    assert.deepEqual(rows(), ["project-b"]);
    assert.deepEqual(picked(), ["project-b"]);
    enter();
    assert.deepEqual(seen, [show("b")]);
  });

  it("says when nothing is found, and then no key does anything but leave", () => {
    const { host, type, enter, press, seen, rows } = mountProjects();
    type("zzz");
    assert.deepEqual(rows(), []);
    assert.deepEqual(texts(byId(host.drawn!, "projects-none")!), ["No project found"]);
    enter();
    press("down");
    press("up");
    assert.deepEqual(seen, []);
  });

  it("shows the project clicked, and only closes for the one shown", () => {
    const other = mountProjects();
    click(byId(other.host.drawn!, "project-b"));
    other.host.settle();
    assert.deepEqual(other.seen, [show("b")]);
    const same = mountProjects();
    click(byId(same.host.drawn!, "project-a"));
    same.host.settle();
    assert.deepEqual(same.seen, [CLOSE]);
  });

  it("tells of an agent that starts to wait without moving a row", () => {
    const { host, state, rows } = mountProjects();
    state.projects = PROJECTS.map((one) =>
      one.id === "b" ? { ...one, agents: { blocked: 1, done: 0, working: 0 } } : one,
    );
    host.invalidate();
    host.settle();
    assert.deepEqual(rows(), ["project-c", "project-a", "project-b"]);
    assert.ok(byId(host.drawn!, "project-blocked-b") !== undefined, "its count is not drawn");
  });

  it("keeps the badge's color the person chose", () => {
    const { host } = mountProjects([project("a", "Alpha", { color: "#112233" }), project("b", "Beta")]);
    const colored = (id: string) => JSON.stringify(byId(host.drawn!, id)).includes("#112233");
    assert.deepEqual([colored("project-a"), colored("project-b")], [true, false]);
  });

  describe("when a project leaves while the list is open", () => {
    const FIVE = ["a", "b", "c", "d", "e"].map((id) =>
      project(id, `Site ${id}`, { shown: id === "a", branch: "feat" }),
    );
    const without = (id: string) => FIVE.filter((one) => one.id !== id);
    const moveTo = (start: ReturnType<typeof mountProjects>, projects: readonly Project[]) => {
      start.state.projects = projects;
      start.host.invalidate();
      start.host.settle();
    };
    const pickedD = () => {
      const list = mountProjects(FIVE);
      list.press("down");
      list.press("down");
      assert.deepEqual([list.picked(), list.scrolls], [["project-d"], [2, 3]]);
      return list;
    };

    it("moves the keyboard to the row that takes the place of the picked one", () => {
      const list = pickedD();
      moveTo(list, without("d"));
      assert.deepEqual(list.picked(), ["project-e"]);
      list.enter();
      assert.deepEqual(list.seen, [show("e")]);
    });

    it("moves the keyboard to the new last row, in sight, when the last one leaves", () => {
      const list = pickedD();
      list.press("down");
      moveTo(list, without("e"));
      assert.deepEqual([list.picked(), list.scrolls], [["project-d"], [2, 3, 4, 3]]);
    });

    it("does the same for one the typed text no longer finds", () => {
      const list = mountProjects(FIVE);
      list.type("feat");
      list.press("up");
      list.press("up");
      assert.deepEqual(list.picked(), ["project-e"]);
      moveTo(
        list,
        FIVE.map((one) => (one.id === "e" ? { ...one, branch: "main" } : one)),
      );
      assert.deepEqual([list.picked(), list.scrolls.at(-1)], [["project-d"], 3]);
    });

    it("follows the picked row when one above it leaves", () => {
      const list = pickedD();
      moveTo(list, without("b"));
      assert.deepEqual([list.picked(), list.scrolls], [["project-d"], [2, 3, 2]]);
    });

    it("scrolls nowhere when no row before the keyboard's changed", () => {
      const list = pickedD();
      moveTo(list, without("e"));
      assert.deepEqual([list.picked(), list.scrolls], [["project-d"], [2, 3]]);
    });
  });
});
