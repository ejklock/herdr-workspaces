// Test design: the mod's entry, which picks a role from the props and hands the view's life to it. The roles are stand-ins
// that record what the entry asks of them, so the table is proved apart from what each role draws.
//
// | Case                   | Scenario                                                   | Asserts                                                      |
// | every role             | each of the nine roles named in the props                  | that role is made, started with the props and the context    |
// | the host's props win   | the host's props() names one role, init's argument another | the host's role starts; the argument's does not              |
// | the argument serves    | the host has no props; init is given a role                | that role starts                                             |
// | unknown role           | a name no role has                                         | no role starts; the view draws `workspaces: no role "<name>"`|
// | no role                | no props at all                                            | the view draws `workspaces: no role "undefined"`             |
// | drawing                | a started role is drawn                                    | what the role drew                                           |
// | close                  | a role whose close settles later; no role; a role with no init or close | the entry's close waits for it; with no role it does nothing; none fails |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { elementTree } from "@herdr-ade/view-program/testing";
import { texts } from "./ui/switcher/tree.ts";

const ROLES = ["spaces", "agents", "chrome", "status", "menu", "switcher", "dialog", "group-dialog", "folder-chooser"];

type Event = readonly [string, ...unknown[]];

/** What the stand-ins record, what the host's props() answers, the promise a role's close waits for, and the role (if any) that has no init or close. */
const world = globalThis as unknown as {
  roleWorld: { events: Event[]; props: unknown; closing: Promise<void> | null; bare: string | null };
};
world.roleWorld = { events: [], props: undefined, closing: null, bare: null };

/** The source of a role that records its life under its own name and draws that name. */
const roleSource = (name: string) => `
const world = globalThis.roleWorld;
export default class {
  constructor() {
    world.events.push(["made", ${JSON.stringify(name)}]);
    if (world.bare === ${JSON.stringify(name)}) { this.init = undefined; this.close = undefined; }
  }
  init(props, cx) { world.events.push(["init", ${JSON.stringify(name)}, props, cx]); }
  render(cx) { world.events.push(["render", ${JSON.stringify(name)}, cx]); return "drew " + ${JSON.stringify(name)}; }
  async close(cx) {
    world.events.push(["close started", ${JSON.stringify(name)}, cx]);
    await world.closing;
    world.events.push(["close ended", ${JSON.stringify(name)}]);
  }
}
`;

const HERDR_STANDIN = "export const props = () => globalThis.roleWorld.props;";

const dataUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    if (specifier === "herdr") return { url: dataUrl(HERDR_STANDIN), shortCircuit: true };
    const role = /^#roles\/(.+)\.ts$/.exec(specifier)?.[1];
    if (role !== undefined) return { url: dataUrl(roleSource(role)), shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const { default: Workspaces } = await import("../src/main.ts");

const CX = { id: "cx" } as never;

/** The roles that were started, in order. */
const started = () => world.roleWorld.events.filter((event) => event[0] === "init").map((event) => event[1]);

beforeEach(() => {
  world.roleWorld.events = [];
  world.roleWorld.props = undefined;
  world.roleWorld.closing = null;
  world.roleWorld.bare = null;
});

describe("the mod's entry picks a role", () => {
  for (const role of ROLES) {
    it(`starts the ${role} role with the host's props and the context`, () => {
      const props = { role, overlay: "ov1" };
      world.roleWorld.props = props;
      new Workspaces().init(undefined, CX);
      assert.deepEqual(world.roleWorld.events, [
        ["made", role],
        ["init", role, props, CX],
      ]);
    });
  }

  it("takes the role from the host's props when init is given another", () => {
    world.roleWorld.props = { role: "menu" };
    new Workspaces().init({ role: "spaces" }, CX);
    assert.deepEqual(started(), ["menu"]);
  });

  it("starts the menu for a terminal's right-click, which the host gives no role", () => {
    world.roleWorld.props = { tab: "pane", target: { pane: "p1", terminal: "t1" }, overlay: "ov1" };
    new Workspaces().init(undefined, CX);
    assert.deepEqual(started(), ["menu"]);
  });

  it("takes the role from the argument when the host has no props", () => {
    new Workspaces().init({ role: "spaces" }, CX);
    assert.deepEqual(started(), ["spaces"]);
  });

  it("starts no role for a name no role has, and draws that no role was found", () => {
    world.roleWorld.props = { role: "sidebar" };
    const view = new Workspaces();
    view.init(undefined, CX);
    assert.deepEqual(world.roleWorld.events, []);
    assert.deepEqual(texts(elementTree(view.render(CX))), ['workspaces: no role "sidebar"']);
  });

  it("starts no role for a name that only the table's prototype has", () => {
    world.roleWorld.props = { role: "constructor" };
    const view = new Workspaces();
    view.init(undefined, CX);
    assert.deepEqual(world.roleWorld.events, []);
    assert.deepEqual(texts(elementTree(view.render(CX))), ['workspaces: no role "constructor"']);
  });

  it("draws that no role was found when it has no props at all", () => {
    const view = new Workspaces();
    view.init(undefined, CX);
    assert.deepEqual(world.roleWorld.events, []);
    assert.deepEqual(texts(elementTree(view.render(CX))), ['workspaces: no role "undefined"']);
  });
});

describe("the mod's entry hands the view over to the role", () => {
  it("draws what the role draws, with the context it was given", () => {
    world.roleWorld.props = { role: "chrome" };
    const view = new Workspaces();
    view.init(undefined, CX);
    assert.equal(view.render(CX), "drew chrome");
    assert.deepEqual(world.roleWorld.events.at(-1), ["render", "chrome", CX]);
  });

  it("closes the role and waits until its close has settled", async () => {
    world.roleWorld.props = { role: "dialog" };
    const gate = Promise.withResolvers<void>();
    world.roleWorld.closing = gate.promise;
    const view = new Workspaces();
    view.init(undefined, CX);
    let closed = false;
    const closing = view.close(CX).then(() => {
      closed = true;
      return closed;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closed, false);
    assert.deepEqual(world.roleWorld.events.at(-1), ["close started", "dialog", CX]);
    gate.resolve();
    await closing;
    assert.deepEqual(world.roleWorld.events.at(-1), ["close ended", "dialog"]);
  });

  it("does nothing on close when no role started", async () => {
    world.roleWorld.props = { role: "sidebar" };
    const view = new Workspaces();
    view.init(undefined, CX);
    await view.close(CX);
    assert.deepEqual(world.roleWorld.events, []);
  });

  it("starts and closes a role that has no init or close of its own without failing", async () => {
    world.roleWorld.props = { role: "status" };
    world.roleWorld.bare = "status";
    const view = new Workspaces();
    view.init(undefined, CX);
    await view.close(CX);
    assert.deepEqual(world.roleWorld.events, [["made", "status"]]);
    assert.equal(view.render(CX), "drew status");
  });
});
