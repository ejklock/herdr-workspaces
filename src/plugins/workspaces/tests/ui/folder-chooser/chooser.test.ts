// Test design: the remote folder chooser as a program, driven through its public entry (`#ui/folder-chooser/index.ts`) on a
// scripted host. The machine answers each listing when the test says so; the path field is typed into as a person would.
//
// | Case                    | Level                  | Scenario                                              | Asserts                                              |
// | opening                 | mounted, scripted host | the dialog starts                                     | `~` is listed on the machine; Loading shows          |
// | a listing arrives       | mounted                | folders, a repository, the up row                     | rows in order with the up row first; the field holds the resolved folder |
// | entering a folder       | mounted                | double click a row; double click the up row           | the child, then the parent, is listed                |
// | a failing listing       | mounted                | not a folder, a failed listing, no answer, a rejection | the message shows; the last listing stays            |
// | choosing                | mounted                | Create with nothing selected, with a row, the up row  | `space.new` with the folder; the dialog closes; once |
// | a path that is no folder| mounted                | typed text not listed; listed and refused             | Create is refused each time                          |
// | a late answer           | mounted                | a newer listing is asked; the field is edited         | the older answer is ignored                          |
// | Escape and Cancel       | mounted                | the key and the button                                | the dialog closes and nothing is made                |
// | keyboard                | mounted                | Down, Up, Enter                                       | the selection moves and Enter lists it               |
// | hidden folders          | mounted                | the checkbox                                          | the same folder is listed again with dot folders     |
// | the field               | mounted                | focus, blur, close                                    | the border follows focus; the field's events stop    |
// | the deadline            | mounted                | no answer for ten seconds                             | the dialog says the machine did not answer           |
// | the first focus         | mounted                | 600 ms after opening                                  | the field takes the keyboard once more               |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { byId, callArgs, click, ids, texts } from "../switcher/tree.ts";
import { THEME, listed, mountChooser } from "./rig.ts";

type Tree = NonNullable<ReturnType<typeof mountChooser>["host"]["drawn"]>;

const message = (tree: Tree) => texts(byId(tree, "fc-message")!).join("");
const rowIds = (tree: Tree) => ids(tree).filter((id) => /^fc-\d+$/.test(id));
const rowNames = (tree: Tree) => rowIds(tree).map((id) => texts(byId(tree, id)!).join(""));

/** Runs the row's click handler with a click count, as the host does for a single or a double click. */
function clickRow(tree: Tree, index: number, clicks: number): void {
  const handler = callArgs(byId(tree, `fc-${index}`), "on_click")?.[0];
  if (typeof handler !== "function") throw new Error("the row has no click handler");
  handler({ click_count: clicks }, {});
}

/** Presses a key on the dialog, as the host does for a key that reaches it; gives how many times propagation was stopped. */
function press(tree: Tree, key: string): number {
  const handler = callArgs(tree as never, "on_key_down")?.[0];
  if (typeof handler !== "function") throw new Error("the dialog has no key handler");
  const seen = { stops: 0 };
  handler(
    { key },
    {
      stop_propagation: () => {
        seen.stops += 1;
      },
    },
  );
  return seen.stops;
}

/** The ids of the rows drawn with the selected background. */
const selected = (tree: Tree) => rowIds(tree).filter((id) => callArgs(byId(tree, id), "bg")?.[0] === THEME.selected);

const createIsEnabled = (tree: Tree) => callArgs(byId(tree, "fc-create"), "on_click") !== undefined;

/** Opens the chooser and answers its first listing with these children of `/home/me`. */
async function openedOn(...children: string[]) {
  const mounted = mountChooser();
  mounted.machine.answer(0, listed("/home/me", ...children));
  await mounted.host.idle();
  return mounted;
}

describe("opening the chooser", () => {
  it("lists the home folder `~` on the machine it was opened for, and shows Loading until it answers", () => {
    const { host, machine } = mountChooser();
    assert.equal(machine.calls.length, 1);
    assert.equal(machine.calls[0]?.command, "sh");
    assert.equal(machine.askedFor(0), "~");
    assert.equal(machine.askedHidden(0), false);
    assert.deepEqual(machine.calls[0]?.options, { on: "acme-core", timeout: 10000 });
    assert.deepEqual(texts(byId(host.drawn!, "fc-loading")!), ["Loading…"]);
    assert.equal(createIsEnabled(host.drawn!), false);
  });

  it("names the machine in the title and starts with `~` selected in the field", () => {
    const { host, field } = mountChooser();
    assert.equal(texts(host.drawn!)[0], "New space on acme-core");
    assert.equal(field.value, "~");
  });
});

describe("a listing that arrives", () => {
  it("shows the folder above, then the child folders by name, and puts the resolved folder in the field", async () => {
    const { host, field } = await openedOn("zeta", "git:alpha", "Beta");
    assert.deepEqual(rowNames(host.drawn!), ["..", "alpha", "Beta", "zeta"]);
    assert.equal(field.value, "/home/me");
    assert.equal(byId(host.drawn!, "fc-loading"), undefined);
  });

  it("draws a repository's row with the branch icon, a folder with the folder icon and the up row with the chevron", async () => {
    const { host } = await openedOn("git:alpha", "beta");
    const icon = (index: number) => {
      const row = byId(host.drawn!, `fc-${index}`)!;
      return (row.children[0] as { args?: unknown[] }).args;
    };
    assert.deepEqual(icon(0), ["mods/workspaces/chevron-left.svg"]);
    assert.deepEqual(icon(1), ["mods/workspaces/git-branch.svg"]);
    assert.deepEqual(icon(2), ["mods/workspaces/folder.svg"]);
  });

  it("shows no up row at the root folder, and a line for the folders a capped listing leaves out", async () => {
    const mounted = mountChooser();
    const many = Array.from({ length: 2003 }, (_, i) => `d${String(i).padStart(4, "0")}`);
    mounted.machine.answer(0, listed("/", ...many));
    await mounted.host.idle();
    assert.equal(rowIds(mounted.host.drawn!).length, 2000);
    assert.equal(texts(mounted.host.drawn!).includes(".."), false);
    assert.deepEqual(texts(byId(mounted.host.drawn!, "fc-more")!), ["and 3 more; type a path to narrow"]);
  });
});

describe("entering folders", () => {
  it("lists a child folder on a double click, and selects it on a single click", async () => {
    const { host, machine } = await openedOn("alpha", "beta");
    clickRow(host.drawn!, 2, 1);
    host.settle();
    assert.equal(machine.calls.length, 1);
    clickRow(host.drawn!, 2, 2);
    host.settle();
    assert.equal(machine.askedFor(1), "/home/me/beta");
  });

  it("lists the folder above on a double click of the up row", async () => {
    const { host, machine } = await openedOn("alpha");
    clickRow(host.drawn!, 0, 2);
    host.settle();
    assert.equal(machine.askedFor(1), "/home");
  });

  it("lists the folder above the root as the root's own child path, never `//`", async () => {
    const mounted = mountChooser();
    mounted.machine.answer(0, listed("/", "usr"));
    await mounted.host.idle();
    clickRow(mounted.host.drawn!, 0, 2);
    mounted.host.settle();
    assert.equal(mounted.machine.askedFor(1), "/usr");
  });
});

describe("a listing that fails", () => {
  it("says the path is not a folder when the script exits 3, and keeps the last listing", async () => {
    const { host, machine, field } = await openedOn("alpha");
    field.type("/nope");
    field.enter();
    host.settle();
    machine.answer(1, { code: 3, stdout: "", stderr: "not a folder: /nope" });
    await host.idle();
    assert.equal(message(host.drawn!), "Not a folder on acme-core: /nope");
    assert.deepEqual(rowNames(host.drawn!), ["..", "alpha"]);
  });

  it("says the listing could not be made for any other exit code", async () => {
    const { host, machine } = await openedOn("alpha");
    clickRow(host.drawn!, 1, 2);
    host.settle();
    machine.answer(1, { code: 1, stdout: "", stderr: "" });
    await host.idle();
    assert.equal(message(host.drawn!), "Could not list /home/me/alpha on acme-core");
  });

  it("says the machine did not answer when the call rejects", async () => {
    const { host, machine } = await openedOn("alpha");
    clickRow(host.drawn!, 1, 2);
    host.settle();
    machine.fail(1, new Error("unreachable"));
    await host.idle();
    assert.equal(message(host.drawn!), "acme-core did not answer");
    assert.deepEqual(rowNames(host.drawn!), ["..", "alpha"]);
  });

  it("says the listing could not be made when it exits 0 with no folder", async () => {
    const { host, machine } = await openedOn("alpha");
    clickRow(host.drawn!, 1, 2);
    host.settle();
    machine.answer(1, { code: 0, stdout: "", stderr: "" });
    await host.idle();
    assert.equal(message(host.drawn!), "Could not list /home/me/alpha on acme-core");
  });

  it("clears the message when the next listing succeeds", async () => {
    const { host, machine } = await openedOn("alpha");
    clickRow(host.drawn!, 1, 2);
    host.settle();
    machine.answer(1, { code: 1, stdout: "", stderr: "" });
    await host.idle();
    clickRow(host.drawn!, 0, 2);
    host.settle();
    machine.answer(2, listed("/home", "me"));
    await host.idle();
    assert.equal(message(host.drawn!), "");
    assert.deepEqual(rowNames(host.drawn!), ["..", "me"]);
  });

  it("refuses to create while the last listing failed", async () => {
    const { host, machine } = await openedOn("alpha");
    clickRow(host.drawn!, 1, 2);
    host.settle();
    machine.answer(1, { code: 1, stdout: "", stderr: "" });
    await host.idle();
    assert.equal(createIsEnabled(host.drawn!), false);
  });
});

describe("choosing", () => {
  it("makes the space in the listed folder with nothing selected, then closes the dialog", async () => {
    const { host, seen } = await openedOn("alpha");
    click(byId(host.drawn!, "fc-create"));
    host.settle();
    assert.deepEqual(seen, [
      { type: "run", name: "space.new", args: { machine: "acme-core", name: "App", folder: "/home/me" } },
      { type: "closeOverlay", id: "ov1" },
    ]);
  });

  it("makes the space in the selected child folder", async () => {
    const { host, seen } = await openedOn("alpha", "beta");
    clickRow(host.drawn!, 2, 1);
    host.settle();
    click(byId(host.drawn!, "fc-create"));
    host.settle();
    assert.deepEqual(seen[0], {
      type: "run",
      name: "space.new",
      args: { machine: "acme-core", name: "App", folder: "/home/me/beta" },
    });
  });

  it("makes the space in the folder above when the up row is selected", async () => {
    const { host, seen } = await openedOn("alpha");
    clickRow(host.drawn!, 0, 1);
    host.settle();
    click(byId(host.drawn!, "fc-create"));
    host.settle();
    assert.deepEqual(seen[0], {
      type: "run",
      name: "space.new",
      args: { machine: "acme-core", name: "App", folder: "/home" },
    });
  });

  it("makes nothing on a second click of Create", async () => {
    const { host, seen } = await openedOn("alpha");
    const create = byId(host.drawn!, "fc-create");
    click(create);
    click(create);
    host.settle();
    assert.equal(seen.filter((command) => (command as { type: string }).type === "run").length, 1);
  });

  it("draws Create disabled once the space is being made", async () => {
    const { host } = await openedOn("alpha");
    click(byId(host.drawn!, "fc-create"));
    host.settle();
    assert.equal(createIsEnabled(host.drawn!), false);
  });

  it("draws Create enabled for the listed folder, in the solid color, and disabled with a faded one while a listing waits", async () => {
    const { host } = await openedOn("alpha");
    const create = byId(host.drawn!, "fc-create");
    assert.deepEqual(callArgs(create, "bg"), [THEME.solid]);
    assert.deepEqual(callArgs(create, "text_color"), [THEME.solid_foreground]);
    assert.deepEqual(texts(create!), ["Create space"]);
    assert.equal(callArgs(create, "opacity"), undefined);
    const waiting = mountChooser();
    assert.deepEqual(callArgs(byId(waiting.host.drawn!, "fc-create"), "opacity"), [0.4]);
  });
});

describe("a path that is not a listed folder", () => {
  it("refuses to create while the field holds text that was never listed", async () => {
    const { host, field } = await openedOn("alpha");
    assert.equal(createIsEnabled(host.drawn!), true);
    field.type("/home/me/al");
    host.settle();
    assert.equal(createIsEnabled(host.drawn!), false);
  });

  it("creates again once the field holds the listed folder again", async () => {
    const { host, field } = await openedOn("alpha");
    field.type("/home/me/al");
    host.settle();
    field.type("/home/me");
    host.settle();
    assert.equal(createIsEnabled(host.drawn!), true);
  });

  it("takes the folder from the text typed around it, since a trailing space is not part of the path", async () => {
    const { host, field } = await openedOn("alpha");
    field.type(" /home/me ");
    host.settle();
    assert.equal(createIsEnabled(host.drawn!), true);
  });

  it("lists the typed path on Enter, trimmed, and refuses it when the machine says it is no folder", async () => {
    const { host, machine, field, seen } = await openedOn("alpha");
    field.type("  /etc/passwd ");
    field.enter();
    host.settle();
    assert.equal(machine.askedFor(1), "/etc/passwd");
    machine.answer(1, { code: 3, stdout: "", stderr: "" });
    await host.idle();
    assert.equal(message(host.drawn!), "Not a folder on acme-core: /etc/passwd");
    assert.equal(createIsEnabled(host.drawn!), false);
    assert.deepEqual(seen, []);
  });

  it("puts the resolved folder in the field when a typed path is listed", async () => {
    const { host, machine, field } = await openedOn("alpha");
    field.type("~/work");
    field.enter();
    host.settle();
    machine.answer(1, listed("/home/me/work", "app"));
    await host.idle();
    assert.equal(field.value, "/home/me/work");
    assert.equal(createIsEnabled(host.drawn!), true);
  });
});

describe("an answer that arrives late", () => {
  it("ignores the answer of an older listing once a newer one was asked", async () => {
    const { host, machine } = await openedOn("alpha", "beta");
    clickRow(host.drawn!, 1, 2);
    host.settle();
    clickRow(host.drawn!, 0, 2);
    host.settle();
    assert.equal(machine.calls.length, 3);
    machine.answer(2, listed("/home", "me"));
    await host.idle();
    machine.answer(1, listed("/home/me/alpha", "stale"));
    await host.idle();
    assert.deepEqual(rowNames(host.drawn!), ["..", "me"]);
  });

  it("ignores an answer for a listing the person's typing replaced, and stops showing Loading", async () => {
    const mounted = mountChooser();
    const { host, machine, field } = mounted;
    assert.notEqual(byId(host.drawn!, "fc-loading"), undefined);
    field.type("/ho");
    host.settle();
    machine.answer(0, listed("/home/me", "alpha"));
    await host.idle();
    assert.notEqual(byId(host.drawn!, "fc-list"), undefined);
    assert.deepEqual(rowNames(host.drawn!), []);
    assert.equal(byId(host.drawn!, "fc-loading"), undefined);
    assert.equal(field.value, "/ho");
  });

  it("ignores a failure that arrives after a newer listing was asked", async () => {
    const { host, machine } = await openedOn("alpha");
    clickRow(host.drawn!, 1, 2);
    host.settle();
    clickRow(host.drawn!, 0, 2);
    host.settle();
    machine.fail(1, new Error("gone"));
    await host.idle();
    assert.equal(message(host.drawn!), "");
  });
});

describe("closing without making a space", () => {
  it("closes the dialog on Escape, stops the key there, and makes nothing", async () => {
    const { host, seen } = await openedOn("alpha");
    const stops = press(host.drawn!, "escape");
    host.settle();
    assert.equal(stops, 1);
    assert.deepEqual(seen, [{ type: "closeOverlay", id: "ov1" }]);
  });

  it("closes the dialog on Cancel and makes nothing", async () => {
    const { host, seen } = await openedOn("alpha");
    click(byId(host.drawn!, "fc-cancel"));
    host.settle();
    assert.deepEqual(seen, [{ type: "closeOverlay", id: "ov1" }]);
  });

  it("leaves other keys to the host", async () => {
    const { host, seen } = await openedOn("alpha");
    assert.equal(press(host.drawn!, "a"), 0);
    host.settle();
    assert.deepEqual(seen, []);
  });
});

describe("the keyboard", () => {
  it("moves the selection down to the last row and up to none", async () => {
    const { host } = await openedOn("alpha");
    press(host.drawn!, "down");
    host.settle();
    assert.deepEqual(selected(host.drawn!), ["fc-0"]);
    press(host.drawn!, "down");
    press(host.drawn!, "down");
    host.settle();
    assert.deepEqual(selected(host.drawn!), ["fc-1"]);
    press(host.drawn!, "up");
    press(host.drawn!, "up");
    press(host.drawn!, "up");
    host.settle();
    assert.deepEqual(selected(host.drawn!), []);
  });

  it("lists the selected row on Enter instead of the typed path", async () => {
    const { host, machine, field } = await openedOn("alpha");
    press(host.drawn!, "down");
    press(host.drawn!, "down");
    host.settle();
    field.enter();
    host.settle();
    assert.equal(machine.askedFor(1), "/home/me/alpha");
  });

  it("moves nothing while there are no rows", () => {
    const { host } = mountChooser();
    press(host.drawn!, "down");
    host.settle();
    assert.deepEqual(rowIds(host.drawn!), []);
  });

  it("clears the selection when a listing arrives and when the field is edited", async () => {
    const { host, machine, field } = await openedOn("alpha");
    press(host.drawn!, "down");
    host.settle();
    field.type("/home/me/x");
    host.settle();
    assert.deepEqual(selected(host.drawn!), []);
    press(host.drawn!, "down");
    host.settle();
    clickRow(host.drawn!, 1, 2);
    host.settle();
    machine.answer(1, listed("/home/me/alpha"));
    await host.idle();
    assert.deepEqual(selected(host.drawn!), []);
  });
});

describe("showing hidden folders", () => {
  it("lists the folder in the field again with the dot folders, and again without them", async () => {
    const { host, machine, field } = await openedOn("alpha");
    field.type("/home/me");
    click(byId(host.drawn!, "fc-hidden"));
    host.settle();
    assert.equal(machine.askedFor(1), "/home/me");
    assert.equal(machine.askedHidden(1), true);
    machine.answer(1, listed("/home/me", ".cache", "alpha"));
    await host.idle();
    click(byId(host.drawn!, "fc-hidden"));
    host.settle();
    assert.equal(machine.askedHidden(2), false);
  });

  it("asks again for the folder still being listed when it is toggled in the meantime", () => {
    const { host, machine, field } = mountChooser();
    field.type("/typed");
    host.settle();
    click(byId(host.drawn!, "fc-hidden"));
    host.settle();
    assert.equal(machine.askedFor(1), "/typed");
  });

  it("lists `~` when the field is empty", async () => {
    const { host, machine, field } = await openedOn("alpha");
    field.type("");
    click(byId(host.drawn!, "fc-hidden"));
    host.settle();
    assert.equal(machine.askedFor(1), "~");
  });

  it("checks the box only while hidden folders are shown", async () => {
    const { host } = await openedOn("alpha");
    const mark = () =>
      callArgs(
        (byId(host.drawn!, "fc-hidden")!.children[0] as { children: unknown[] }).children[0] as never,
        "opacity",
      );
    assert.deepEqual(mark(), [0]);
    click(byId(host.drawn!, "fc-hidden"));
    host.settle();
    assert.deepEqual(mark(), [1]);
  });
});

describe("the path field", () => {
  it("frames the field in the accent color while it has the keyboard, and in the input color after it lost it", async () => {
    const { host, field } = await openedOn("alpha");
    const frame = () =>
      callArgs(
        host.drawn!.children.find(
          (child) => typeof child !== "string" && child.tag === "div" && callArgs(child, "h")?.[0] === 36,
        ) as never,
        "border_color",
      );
    assert.deepEqual(frame(), [THEME.accent]);
    field.focusMoved(false);
    host.settle();
    assert.deepEqual(frame(), [THEME.input]);
    field.focusMoved(true);
    host.settle();
    assert.deepEqual(frame(), [THEME.accent]);
  });

  it("stops listening to the field when the dialog closes", async () => {
    const { host, field } = await openedOn("alpha");
    assert.equal(field.stops, 0);
    host.close();
    assert.equal(field.stops, 1);
  });

  it("gives the field the keyboard again 600 ms after opening, once", async () => {
    const { host, field } = mountChooser();
    host.advance(599);
    assert.equal(field.focuses, 0);
    host.advance(1);
    await host.idle();
    assert.equal(field.focuses, 1);
    host.advance(5000);
    await host.idle();
    assert.equal(field.focuses, 1);
  });
});

describe("a machine that stops answering", () => {
  it("says the machine did not answer after ten seconds, and ignores the answer that comes after", async () => {
    const { host, machine } = mountChooser();
    host.advance(9999);
    assert.equal(message(host.drawn!), "");
    host.advance(1);
    await host.idle();
    assert.equal(message(host.drawn!), "acme-core did not answer");
    assert.equal(byId(host.drawn!, "fc-loading"), undefined);
    machine.answer(0, listed("/home/me", "alpha"));
    await host.idle();
    assert.deepEqual(rowNames(host.drawn!), []);
    assert.equal(message(host.drawn!), "acme-core did not answer");
  });

  it("starts the ten seconds again for each listing asked", async () => {
    const { host, machine } = await openedOn("alpha");
    host.advance(6000);
    clickRow(host.drawn!, 1, 2);
    host.settle();
    host.advance(6000);
    assert.equal(message(host.drawn!), "");
    host.advance(4000);
    await host.idle();
    assert.equal(message(host.drawn!), "acme-core did not answer");
    assert.equal(machine.calls.length, 2);
  });

  it("starts no deadline once the listing has answered, and the one it had is gone", async () => {
    const { host, machine } = mountChooser();
    host.advance(700);
    const whileWaiting = host.activeTimers;
    machine.answer(0, listed("/home/me", "alpha"));
    await host.idle();
    assert.equal(host.activeTimers, whileWaiting - 1);
    host.advance(30000);
    assert.equal(message(host.drawn!), "");
    assert.deepEqual(rowNames(host.drawn!), ["..", "alpha"]);
  });
});

describe("what the dialog draws from the theme", () => {
  it("draws the frame, the field's label and the list from the theme the host reads", async () => {
    const { host } = await openedOn("alpha");
    assert.deepEqual(callArgs(host.drawn!, "bg"), [THEME.popover]);
    assert.deepEqual(callArgs(byId(host.drawn!, "fc-list"), "bg"), [THEME.background]);
    assert.deepEqual(callArgs(byId(host.drawn!, "fc-list"), "border_color"), [THEME.border]);
    assert.deepEqual(callArgs(byId(host.drawn!, "fc-message"), "text_color"), [THEME.ansi1]);
  });

  it("takes the colors of the theme the host reads, not fixed ones", () => {
    const { host } = mountChooser({ theme: { ...THEME, popover: "#abcdef" } });
    assert.deepEqual(callArgs(host.drawn!, "bg"), ["#abcdef"]);
  });
});
