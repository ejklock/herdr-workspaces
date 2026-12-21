// The completion menu's pure model as a table of inputs for each of its functions: neither the kit nor Herdr is imported, the
// time is an argument, and each function answers a new model and leaves the one it was given as it was.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import {
  askMenuCommands,
  finishMenuRead,
  followMenu,
  initialMenu,
  MENU_ROWS,
  menuEmail,
  menuView,
  pickMenuRow,
  pressMenu,
  reopenMenu,
  retainMenu,
  takeMenuRead,
  type MenuKey,
  type MenuModel,
  type ReadTicket,
} from "#ui/composer/menu.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const NOW = 1_000_000;
const T1 = "t1";
const T2 = "t2";

const commands = (...called: string[]): Extract<CommandsAnswer, { kind: "commands" }> => ({
  kind: "commands",
  commands: called.map((name) => ({ name, description: `Does ${name}` })),
});
const files = (...paths: string[]): FilesAnswer => ({ kind: "files", paths, cut: false });
const unknown = (reason: string): CommandsAnswer => ({ kind: "unknown", reason });

/** The names of the rows the view shows; fails when the view shows no rows. */
function names(model: MenuModel): string[] {
  const view = menuView(model);
  assert.equal(view.kind, "rows");
  return view.kind === "rows" ? view.rows.map((row) => (row.kind === "command" ? row.name : row.path)) : [];
}

/** The model after the draft is typed as the view reports it; the caret is at the end unless given. */
const typed = (draft: string, caret = draft.length): MenuModel => followMenu(initialMenu, T1, draft, caret);

/** The model after the draft is typed while no terminal is shown. */
const typedWithNoTerminal = (draft: string): MenuModel => followMenu(initialMenu, undefined, draft, draft.length);

/** The read the open menu asks for, with the model after it. */
function taken(model: MenuModel, now = NOW): { model: MenuModel; ticket: ReadTicket } {
  const read = takeMenuRead(model, now);
  assert.ok(read.ticket !== undefined, "the menu asked for no read");
  return { model: read.model, ticket: read.ticket };
}

/** Types the draft and answers the read the menu asks for. */
function answered(draft: string, answer: CommandsAnswer | FilesAnswer, caret = draft.length): MenuModel {
  const read = taken(typed(draft, caret));
  return finishMenuRead(read.model, read.ticket, answer, NOW).model;
}

const manyCommands = (count: number): CommandsAnswer =>
  commands(...Array.from({ length: count }, (_, at) => `cmd-${String(at).padStart(2, "0")}`));

/** A model with every part held: an open menu with rows scrolled, a list read for another terminal, an email and a read in flight. */
function busyModel(): MenuModel {
  let model = followMenu(initialMenu, T2, "/", 1);
  const other = taken(model);
  model = finishMenuRead(other.model, other.ticket, { ...commands("other"), email: "me@example.com" }, NOW).model;
  model = followMenu(model, T1, "/", 1);
  const read = taken(model);
  model = finishMenuRead(read.model, read.ticket, manyCommands(12), NOW).model;
  model = pressMenu(model, "up").model;
  return askMenuCommands(followMenu(model, T1, "/cmd", 4), NOW).model;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value);
    const parts = value instanceof Map ? [...value.keys(), ...value.values()] : Object.values(value);
    for (const part of parts) deepFreeze(part);
  }
  return value;
}

describe("followMenu", () => {
  const cases: { title: string; model: () => MenuModel; shown: "closed" | "command" | "file" }[] = [
    { title: "stays closed for an empty draft", model: () => typed(""), shown: "closed" },
    { title: "stays closed for a draft with no trigger", model: () => typed("hello"), shown: "closed" },
    { title: "opens for a slash that starts the draft", model: () => typed("/"), shown: "command" },
    { title: "opens for a slash after blanks", model: () => typed("  /co"), shown: "command" },
    { title: "stays closed for a slash after a word", model: () => typed("hello /co"), shown: "closed" },
    { title: "opens for an at sign after a word", model: () => typed("see @sr"), shown: "file" },
    {
      title: "stays closed with the caret before the trigger word",
      model: () => typed("see @src", 4),
      shown: "closed",
    },
    { title: "opens with the caret inside the trigger word", model: () => typed("see @src", 6), shown: "file" },
    { title: "opens with the caret just after the trigger word", model: () => typed("see @src", 8), shown: "file" },
    { title: "stays closed when no terminal is shown", model: () => typedWithNoTerminal("/"), shown: "closed" },
  ];
  for (const { title, model, shown } of cases)
    it(title, () => {
      const open = model();
      assert.equal(menuView(open).kind === "closed", shown === "closed");
      assert.equal(takeMenuRead(open, NOW).ticket?.kind ?? "closed", shown);
    });

  it("asks for the list once it opens, and not again while it stays open for the same kind", () => {
    const first = takeMenuRead(typed("/"), NOW);
    assert.equal(first.ticket?.kind, "command");
    const again = takeMenuRead(followMenu(first.model, T1, "/c", 2), NOW);
    assert.equal(again.ticket, undefined);
  });

  it("asks again for a list of the other kind when the trigger changes kind", () => {
    const first = takeMenuRead(typed("/"), NOW);
    const second = takeMenuRead(followMenu(first.model, T1, "@", 1), NOW);
    assert.equal(second.ticket?.kind, "file");
  });

  it("keeps Escape's dismissal for the same trigger at the same place, and ends it for another", () => {
    const dismissed = pressMenu(answered("/co", commands("compact")), "escape").model;
    assert.equal(menuView(followMenu(dismissed, T1, "/co", 3)).kind, "closed");
    assert.equal(menuView(followMenu(dismissed, T1, "/com", 4)).kind, "closed");
    assert.equal(menuView(followMenu(dismissed, T1, "", 0)).kind, "closed");
    const reopened = followMenu(followMenu(dismissed, T1, "", 0), T1, "/co", 3);
    assert.deepEqual(names(reopened), ["compact"]);
  });

  it("ends Escape's dismissal for a trigger at another place or of another kind", () => {
    const dismissed = pressMenu(answered("see @sr", files("src/a.ts")), "escape").model;
    assert.equal(menuView(followMenu(dismissed, T1, "see @sr", 7)).kind, "closed");
    assert.equal(menuView(followMenu(dismissed, T1, "see more @sr", 12)).kind, "rows");
    assert.equal(menuView(followMenu(dismissed, T1, "/", 1)).kind, "message");
  });

  it("opens afresh on another terminal, which reads its own commands even for a dismissed trigger", () => {
    const dismissed = pressMenu(answered("/co", commands("compact")), "escape").model;
    const other = followMenu(dismissed, T2, "/co", 3);
    assert.notEqual(menuView(other).kind, "closed");
    assert.equal(takeMenuRead(other, NOW).ticket?.terminal, T2);
  });

  it("highlights the row it had when the query narrows to a list that still holds it", () => {
    const model = answered("/", manyCommands(12));
    const down = pressMenu(pressMenu(model, "down").model, "down").model;
    const narrowed = followMenu(down, T1, "/cmd-0", 6);
    const view = menuView(narrowed);
    assert.equal(view.kind === "rows" ? view.rows[view.highlighted]?.kind : undefined, "command");
    assert.deepEqual(
      view.kind === "rows" ? view.rows.map((row) => (row.kind === "command" ? row.name : "")).slice(0, 3) : [],
      ["cmd-00", "cmd-01", "cmd-02"],
    );
    assert.equal(view.kind === "rows" ? view.highlighted : -1, 2);
  });

  it("highlights the first row when the highlighted row falls out of the list", () => {
    const model = pressMenu(answered("/", commands("alpha", "beta", "gamma")), "down").model;
    const view = menuView(followMenu(model, T1, "/g", 2));
    assert.equal(view.kind === "rows" ? view.highlighted : -1, 0);
  });

  it("scrolls back when the list gets shorter than the window", () => {
    const model = followMenu(answered("/", manyCommands(12)), T1, "/", 1);
    const scrolled = pressMenu(model, "up").model;
    const view = menuView(scrolled);
    assert.equal(view.kind === "rows" ? view.above : -1, 12 - MENU_ROWS);
    const narrowed = menuView(followMenu(scrolled, T1, "/cmd-1", 6));
    assert.equal(narrowed.kind === "rows" ? narrowed.above : -1, 0);
  });

  it("returns the same model for a draft, a caret and a terminal it already follows", () => {
    const closed = typed("hello");
    assert.equal(followMenu(closed, T1, "hello", 5), closed);
    const open = answered("/co", commands("compact", "clear"));
    assert.equal(followMenu(open, T1, "/co", 3), open);
    const scrolled = pressMenu(answered("/", manyCommands(12)), "down").model;
    assert.equal(followMenu(scrolled, T1, "/", 1), scrolled);
    assert.equal(followMenu(initialMenu, undefined, "", 0), initialMenu);
  });

  it("returns the same model for a dismissed trigger it follows again", () => {
    const dismissed = pressMenu(answered("/co", commands("compact")), "escape").model;
    assert.equal(followMenu(dismissed, T1, "/co", 3), dismissed);
  });

  it("returns a new model when the caret alone moves the trigger's word, and when the terminal changes", () => {
    const open = answered("/compact", commands("compact", "clear"));
    assert.notEqual(followMenu(open, T1, "/compact", 2), open);
    assert.notEqual(followMenu(open, T2, "/compact", 8), open);
    assert.notEqual(followMenu(open, T1, "/compact other", 14), open);
  });
});

describe("reopenMenu", () => {
  it("ends the dismissal, so that the next follow opens the menu again for the same trigger", () => {
    const dismissed = pressMenu(answered("/co", commands("compact")), "escape").model;
    assert.equal(menuView(followMenu(dismissed, T1, "/co", 3)).kind, "closed");
    assert.deepEqual(names(followMenu(reopenMenu(dismissed), T1, "/co", 3)), ["compact"]);
  });

  it("returns the same model when nothing was dismissed", () => {
    const open = answered("/co", commands("compact"));
    assert.equal(reopenMenu(open), open);
  });
});

describe("takeMenuRead", () => {
  it("hands out nothing for a menu that never opened", () => {
    assert.equal(takeMenuRead(typed("hello"), NOW).ticket, undefined);
  });

  it("hands out the read once for the opening, with a token of its own", () => {
    const first = taken(typed("/"));
    assert.deepEqual(first.ticket, { kind: "command", terminal: T1, token: 1 });
    assert.equal(takeMenuRead(first.model, NOW).ticket, undefined);
  });

  it("hands out nothing while a read of that list is in flight", () => {
    const asked = askMenuCommands(typed("/"), NOW);
    assert.equal(asked.ticket?.kind, "command");
    assert.equal(takeMenuRead(asked.model, NOW).ticket, undefined);
  });

  it("hands out nothing for a command list as read less than ten minutes ago, and a read for one as old", () => {
    const model = answered("/", commands("compact"));
    const reopened = (now: number) => takeMenuRead(followMenu(followMenu(model, T1, "", 0), T1, "/", 1), now).ticket;
    assert.equal(reopened(NOW + 10 * MINUTE - 1), undefined);
    assert.equal(reopened(NOW + 10 * MINUTE)?.kind, "command");
  });

  it("hands out nothing for a file list as read less than thirty seconds ago, and a read for one as old", () => {
    const model = answered("@", files("a.ts"));
    const reopened = (now: number) => takeMenuRead(followMenu(followMenu(model, T1, "", 0), T1, "@", 1), now).ticket;
    assert.equal(reopened(NOW + 30 * SECOND - 1), undefined);
    assert.equal(reopened(NOW + 30 * SECOND)?.kind, "file");
  });

  it("reads again at once a list that could not be read", () => {
    const model = answered("/", unknown("offline"));
    const reopened = followMenu(followMenu(model, T1, "", 0), T1, "/", 1);
    assert.equal(takeMenuRead(reopened, NOW).ticket?.kind, "command");
  });

  it("counts its tokens up across terminals and kinds", () => {
    const first = taken(typed("/"));
    const second = taken(followMenu(first.model, T2, "@", 1));
    assert.deepEqual([first.ticket.token, second.ticket.token], [1, 2]);
  });
});

describe("askMenuCommands", () => {
  it("hands out nothing when no terminal is shown", () => {
    assert.equal(askMenuCommands(typedWithNoTerminal(""), NOW).ticket, undefined);
  });

  it("hands out the commands read for a closed menu once for each time the terminal is shown", () => {
    const first = askMenuCommands(typed("hello"), NOW);
    assert.deepEqual(first.ticket, { kind: "command", terminal: T1, token: 1 });
    assert.equal(askMenuCommands(first.model, NOW).ticket, undefined);
  });

  it("does not hand out the read again after the answer came, until the terminal is shown again", () => {
    const first = askMenuCommands(typed("hello"), NOW);
    const done = finishMenuRead(first.model, first.ticket as ReadTicket, commands("compact"), NOW).model;
    assert.equal(askMenuCommands(done, NOW).ticket, undefined);
    const shownAgain = followMenu(followMenu(done, T2, "hello", 5), T1, "hello", 5);
    assert.equal(askMenuCommands(shownAgain, NOW + 10 * MINUTE).ticket?.kind, "command");
    assert.equal(askMenuCommands(shownAgain, NOW).ticket, undefined);
  });

  it("hands out nothing while a read of the commands is in flight", () => {
    const opening = taken(typed("/"));
    assert.equal(askMenuCommands(opening.model, NOW).ticket, undefined);
  });

  it("notes the ask as used even when the commands are fresh", () => {
    const model = answered("/", commands("compact"));
    const first = askMenuCommands(followMenu(model, T1, "hello", 5), NOW + MINUTE);
    assert.equal(first.ticket, undefined);
    assert.equal(askMenuCommands(first.model, NOW + 11 * MINUTE).ticket, undefined);
  });
});

describe("menuEmail", () => {
  it("is undefined when no terminal is given", () => {
    assert.equal(menuEmail(busyModel(), undefined), undefined);
  });

  it("is undefined for a terminal that has no answer", () => {
    assert.equal(menuEmail(initialMenu, T1), undefined);
  });

  it("is the email of the commands answer of that terminal only", () => {
    const model = busyModel();
    assert.equal(menuEmail(model, T2), "me@example.com");
    assert.equal(menuEmail(model, T1), undefined);
  });

  it("is undefined after a files answer, which carries no email", () => {
    const read = taken(typed("@"));
    const filed = finishMenuRead(read.model, read.ticket, files("a.ts"), NOW).model;
    assert.equal(menuEmail(filed, T1), undefined);
  });
});

describe("finishMenuRead", () => {
  it("keeps the answer for the shown terminal, ranks the rows and answers true", () => {
    const read = taken(typed("/"));
    const done = finishMenuRead(read.model, read.ticket, commands("compact", "clear"), NOW);
    assert.equal(done.kept, true);
    assert.deepEqual(names(done.model), ["clear", "compact"]);
  });

  it("keeps the email a commands answer carries", () => {
    const read = taken(typed("/"));
    const done = finishMenuRead(read.model, read.ticket, { ...commands("a"), email: "me@example.com" }, NOW);
    assert.equal(menuEmail(done.model, T1), "me@example.com");
  });

  it("keeps a failed read and tells why in the menu", () => {
    const read = taken(typed("/"));
    const done = finishMenuRead(read.model, read.ticket, unknown("  no\n agent "), NOW);
    assert.equal(done.kept, true);
    assert.deepEqual(menuView(done.model), { kind: "message", text: "Could not read the commands: no agent" });
  });

  it("drops the answer of a ticket the model never handed out", () => {
    const model = typed("/");
    const done = finishMenuRead(model, { kind: "command", terminal: T1, token: 99 }, commands("a"), NOW);
    assert.equal(done.kept, false);
    assert.equal(menuView(done.model).kind, "message");
  });

  it("drops a stale ticket's answer once a newer read was handed out", () => {
    const first = taken(typed("/"));
    const aged = followMenu(followMenu(first.model, T1, "", 0), T1, "/", 1);
    const stale = finishMenuRead(aged, first.ticket, commands("old"), NOW);
    assert.equal(stale.kept, true);
    const unread = answered("/", unknown("offline"));
    const second = taken(followMenu(followMenu(unread, T1, "", 0), T1, "/", 1));
    const late = finishMenuRead(second.model, first.ticket, commands("old"), NOW);
    assert.equal(late.kept, false);
    assert.equal(menuView(late.model).kind, "message");
    const fresh = finishMenuRead(second.model, second.ticket, commands("new"), NOW);
    assert.deepEqual(names(fresh.model), ["new"]);
  });

  it("drops an answer twice: the ticket is spent by its first answer", () => {
    const read = taken(typed("/"));
    const once = finishMenuRead(read.model, read.ticket, commands("a"), NOW);
    assert.equal(finishMenuRead(once.model, read.ticket, commands("b"), NOW).kept, false);
  });

  it("drops the answer of a terminal that is not the one shown, and frees its read for the next opening", () => {
    const read = taken(typed("/"));
    const away = followMenu(read.model, T2, "hello", 5);
    const done = finishMenuRead(away, read.ticket, commands("a"), NOW);
    assert.equal(done.kept, false);
    const back = followMenu(done.model, T1, "/", 1);
    assert.equal(takeMenuRead(back, NOW).ticket?.token, 2);
  });

  it("drops the answer of a terminal the list lost", () => {
    const read = taken(typed("/"));
    const lost = retainMenu(read.model, new Set([T2]));
    const done = finishMenuRead(lost, read.ticket, commands("a"), NOW);
    assert.equal(done.kept, false);
    assert.equal(menuView(done.model).kind, "closed");
    assert.deepEqual(menuView(followMenu(done.model, T1, "/", 1)), { kind: "message", text: "Reading the commands…" });
  });

  it("drops an answer of the other kind than the ticket's, and keeps an unknown one for either", () => {
    const read = taken(typed("/"));
    const wrong = finishMenuRead(read.model, read.ticket, files("a.ts"), NOW);
    assert.equal(wrong.kept, false);
    const filesRead = taken(typed("@"));
    assert.equal(finishMenuRead(filesRead.model, filesRead.ticket, commands("a"), NOW).kept, false);
    const unreadable = finishMenuRead(filesRead.model, filesRead.ticket, unknown("gone"), NOW);
    assert.equal(unreadable.kept, true);
  });

  it("stamps the answer with the time it is given, which decides when the list is read again", () => {
    const read = taken(typed("/"), NOW);
    const done = finishMenuRead(read.model, read.ticket, commands("a"), NOW + 5 * MINUTE).model;
    const reopened = followMenu(followMenu(done, T1, "", 0), T1, "/", 1);
    assert.equal(takeMenuRead(reopened, NOW + 15 * MINUTE - 1).ticket, undefined);
    assert.equal(takeMenuRead(reopened, NOW + 15 * MINUTE).ticket?.kind, "command");
  });
});

describe("menuView", () => {
  it("is closed when the menu is closed or no terminal is shown", () => {
    assert.deepEqual(menuView(initialMenu), { kind: "closed" });
    assert.deepEqual(menuView(typed("hello")), { kind: "closed" });
    assert.deepEqual(menuView(typedWithNoTerminal("/")), { kind: "closed" });
  });

  it("says it is reading while the list has no answer, and while one is in flight", () => {
    assert.deepEqual(menuView(typed("/")), { kind: "message", text: "Reading the commands…" });
    assert.deepEqual(menuView(typed("@")), { kind: "message", text: "Reading the files…" });
    const read = taken(typed("/"));
    assert.deepEqual(menuView(read.model), { kind: "message", text: "Reading the commands…" });
  });

  it("says nothing matches when the list is answered and no row fits", () => {
    const model = followMenu(answered("/", commands("compact")), T1, "/zzz", 4);
    assert.deepEqual(menuView(model), { kind: "message", text: "No matching commands" });
    assert.deepEqual(menuView(answered("@", files())), { kind: "message", text: "No matching files" });
  });

  it("says why a list could not be read, in one line", () => {
    const model = answered("@", { kind: "unknown", reason: "a\n\n b" });
    assert.deepEqual(menuView(model), { kind: "message", text: "Could not read the files: a b" });
  });

  it("shows a command row with what it takes and does, and a file row with its folder", () => {
    const rows = menuView(answered("/", { kind: "commands", commands: [{ name: "x", argumentHint: "[y]" }] }));
    assert.deepEqual(rows, {
      kind: "rows",
      rows: [{ kind: "command", name: "x", argumentHint: "[y]" }],
      highlighted: 0,
      above: 0,
      below: 0,
    });
    const filed = menuView(answered("@", files("src/a.ts", "README.md")));
    assert.deepEqual(filed.kind === "rows" ? filed.rows : [], [
      { kind: "file", path: "src/a.ts", name: "a.ts", folder: "src" },
      { kind: "file", path: "README.md", name: "README.md", folder: "" },
    ]);
  });

  it("shows at most the window of rows, with the rows above and below it", () => {
    const view = menuView(answered("/", manyCommands(12)));
    assert.equal(view.kind, "rows");
    if (view.kind !== "rows") return;
    assert.equal(view.rows.length, MENU_ROWS);
    assert.deepEqual([view.highlighted, view.above, view.below], [0, 0, 12 - MENU_ROWS]);
  });

  it("scrolls the window to the last row when the highlight wraps up to it", () => {
    const view = menuView(pressMenu(answered("/", manyCommands(12)), "up").model);
    assert.equal(view.kind, "rows");
    if (view.kind !== "rows") return;
    assert.deepEqual([view.highlighted, view.above, view.below], [MENU_ROWS - 1, 12 - MENU_ROWS, 0]);
  });

  it("shows exactly the window of rows with none above or below", () => {
    const view = menuView(answered("/", manyCommands(MENU_ROWS)));
    assert.deepEqual(view.kind === "rows" ? [view.rows.length, view.above, view.below] : [], [MENU_ROWS, 0, 0]);
  });

  it("closes the view after Escape and after the terminal changes", () => {
    const model = answered("/", commands("a"));
    assert.equal(menuView(pressMenu(model, "escape").model).kind, "closed");
    assert.equal(menuView(followMenu(model, T2, "/", 1)).kind, "message");
    assert.equal(menuView(followMenu(model, undefined, "/", 1)).kind, "closed");
  });
});

describe("pressMenu", () => {
  const keys: MenuKey[] = ["up", "down", "tab", "escape", "enter"];

  for (const key of keys)
    it(`leaves ${key} to the view while the menu is closed, and changes nothing`, () => {
      const model = typed("hello");
      const done = pressMenu(model, key);
      assert.deepEqual(done.press, { kind: "unhandled" });
      assert.equal(done.model, model);
    });

  it("closes the menu on Escape, takes the key, and keeps the menu closed for that trigger", () => {
    const model = answered("/co", commands("compact"));
    const done = pressMenu(model, "escape");
    assert.deepEqual(done.press, { kind: "handled" });
    assert.deepEqual(menuView(done.model), { kind: "closed" });
    assert.deepEqual(menuView(followMenu(done.model, T1, "/co", 3)), { kind: "closed" });
  });

  it("takes Escape even when the list is not read yet", () => {
    const done = pressMenu(typed("/"), "escape");
    assert.deepEqual(done.press, { kind: "handled" });
    assert.deepEqual(menuView(done.model), { kind: "closed" });
  });

  it("moves the highlight down and up by one row", () => {
    const model = answered("/", commands("a", "b", "c"));
    const down = pressMenu(model, "down");
    assert.deepEqual(down.press, { kind: "handled" });
    assert.equal(highlightOf(down.model), 1);
    assert.equal(highlightOf(pressMenu(down.model, "up").model), 0);
  });

  it("wraps from the last row to the first on down, and from the first to the last on up", () => {
    const model = answered("/", commands("a", "b", "c"));
    assert.equal(highlightOf(pressMenu(model, "up").model), 2);
    const last = pressMenu(pressMenu(model, "down").model, "down").model;
    assert.equal(highlightOf(last), 2);
    assert.equal(highlightOf(pressMenu(last, "down").model), 0);
  });

  it("scrolls the window one row when the highlight moves past its end, and back when it wraps", () => {
    const model = answered("/", manyCommands(12));
    let moved = model;
    for (let step = 0; step < MENU_ROWS; step += 1) moved = pressMenu(moved, "down").model;
    const view = menuView(moved);
    assert.deepEqual(view.kind === "rows" ? [view.highlighted, view.above, view.below] : [], [MENU_ROWS - 1, 1, 3]);
    let wrapped = moved;
    for (let step = 0; step < 4; step += 1) wrapped = pressMenu(wrapped, "down").model;
    const first = menuView(wrapped);
    assert.deepEqual(first.kind === "rows" ? [first.highlighted, first.above, first.below] : [], [0, 0, 4]);
  });

  it("takes the arrows with no row to move over", () => {
    const model = answered("/", commands("a"));
    const none = followMenu(model, T1, "/zzz", 4);
    for (const key of ["up", "down"] as const) assert.deepEqual(pressMenu(none, key).press, { kind: "handled" });
  });

  it("picks the highlighted row on Enter and on Tab, writing the draft back and closing the menu", () => {
    const model = answered("/co x", commands("compact"), 3);
    for (const key of ["enter", "tab"] as const) {
      const done = pressMenu(model, key);
      assert.deepEqual(done.press, { kind: "picked", text: "/compact x", caret: 9 });
      assert.deepEqual(menuView(done.model), { kind: "closed" });
    }
  });

  it("picks the row the highlight moved to", () => {
    const model = pressMenu(answered("/", commands("a", "b", "c")), "down").model;
    assert.deepEqual(pressMenu(model, "enter").press, { kind: "picked", text: "/b ", caret: 3 });
  });

  it("picks a file with a space in its path quoted", () => {
    const model = answered("see @a", files("a b/c.ts"));
    assert.deepEqual(pressMenu(model, "tab").press, { kind: "picked", text: 'see @"a b/c.ts" ', caret: 16 });
  });

  it("leaves Enter to the view with no row to pick, and takes Tab", () => {
    const model = typed("/");
    assert.deepEqual(pressMenu(model, "enter").press, { kind: "unhandled" });
    assert.deepEqual(pressMenu(model, "tab").press, { kind: "handled" });
    assert.equal(pressMenu(model, "enter").model, model);
  });

  it("keeps the menu closed for the trigger it picked", () => {
    const model = answered("/co", commands("compact"));
    const picked = pressMenu(model, "enter").model;
    assert.deepEqual(menuView(followMenu(picked, T1, "/co", 3)), { kind: "closed" });
  });
});

describe("pickMenuRow", () => {
  it("picks the row drawn at the index among the rows in view", () => {
    const model = answered("/", manyCommands(12));
    assert.deepEqual(pickMenuRow(model, 1).press, { kind: "picked", text: "/cmd-01 ", caret: 8 });
  });

  it("counts the index from the top of the scrolled window", () => {
    let model = answered("/", manyCommands(12));
    model = pressMenu(model, "up").model;
    assert.deepEqual(pickMenuRow(model, 0).press, { kind: "picked", text: "/cmd-04 ", caret: 8 });
    assert.deepEqual(pickMenuRow(model, MENU_ROWS - 1).press, { kind: "picked", text: "/cmd-11 ", caret: 8 });
  });

  it("picks nothing for an index with no row shown there, and changes nothing", () => {
    const model = answered("/", commands("a", "b"));
    for (const index of [2, 8, -1]) {
      const done = pickMenuRow(model, index);
      assert.deepEqual(done.press, { kind: "unhandled" });
      assert.equal(done.model, model);
    }
  });

  it("picks nothing while the menu shows no rows", () => {
    assert.deepEqual(pickMenuRow(typed("/"), 0).press, { kind: "unhandled" });
    assert.deepEqual(pickMenuRow(typed("hello"), 0).press, { kind: "unhandled" });
  });

  it("closes the menu after the pick", () => {
    const done = pickMenuRow(answered("/", commands("a")), 0);
    assert.deepEqual(menuView(done.model), { kind: "closed" });
  });
});

describe("retainMenu", () => {
  it("forgets the lists of the terminals that are not in the set, with their emails", () => {
    const model = busyModel();
    const kept = retainMenu(model, new Set([T1]));
    assert.equal(menuEmail(kept, T2), undefined);
    assert.equal(menuEmail(model, T2), "me@example.com");
  });

  it("keeps the lists of the terminals in the set", () => {
    const model = busyModel();
    const kept = retainMenu(model, new Set([T1, T2]));
    assert.equal(menuEmail(kept, T2), "me@example.com");
    assert.deepEqual(names(kept).slice(0, 2), ["cmd-04", "cmd-05"]);
  });

  it("drops the read in flight of a terminal the list lost, so its answer is dropped", () => {
    const read = taken(typed("/"));
    const lost = retainMenu(read.model, new Set<string>());
    assert.equal(finishMenuRead(lost, read.ticket, commands("a"), NOW).kept, false);
  });

  it("reads the list of a terminal that came back, as if it never had one", () => {
    const model = retainMenu(answered("/", commands("a")), new Set<string>());
    const reopened = followMenu(followMenu(model, T1, "", 0), T1, "/", 1);
    assert.equal(takeMenuRead(reopened, NOW).ticket?.kind, "command");
  });

  it("returns the same model when every terminal it holds is in the set", () => {
    const model = busyModel();
    assert.equal(retainMenu(model, new Set([T1, T2])), model);
    assert.equal(retainMenu(model, new Set([T1, T2, "t3"])), model);
  });

  it("changes only the lists when it drops a terminal the menu does not follow", () => {
    const model = busyModel();
    const kept = retainMenu(model, new Set([T1]));
    assert.deepEqual([...kept.lists.keys()], [T1]);
    assert.deepEqual({ ...kept, lists: undefined }, { ...model, lists: undefined });
    assert.equal(kept.lists.get(T1), model.lists.get(T1));
  });

  it("resets the opened state, the shown kind and the asked commands together when it drops the terminal the menu follows", () => {
    const model = busyModel();
    assert.equal(model.commandsAsked, true);
    assert.equal(model.shownKind, "command");
    const dropped = retainMenu(model, new Set([T2]));
    assert.deepEqual([...dropped.lists.keys()], [T2]);
    assert.equal(dropped.opened, initialMenu.opened);
    assert.equal(dropped.shownKind, initialMenu.shownKind);
    assert.equal(dropped.commandsAsked, initialMenu.commandsAsked);
    assert.equal(menuView(dropped).kind, "closed");
  });

  it("closes the menu completely when it drops the terminal the menu follows: no rows, no highlight, no scroll", () => {
    const open = pressMenu(answered("/", manyCommands(12)), "up").model;
    assert.equal(open.rows.length > 0, true);
    assert.notEqual(open.highlightKey, undefined);
    const dropped = retainMenu(open, new Set<string>());
    assert.deepEqual(dropped.rows, initialMenu.rows);
    assert.equal(dropped.highlightKey, initialMenu.highlightKey);
    assert.equal(dropped.top, initialMenu.top);
    assert.deepEqual(menuView(dropped), { kind: "closed" });
  });

  it("picks no row after it dropped the terminal the menu follows", () => {
    const dropped = retainMenu(answered("/c", commands("clear", "compact")), new Set<string>());
    assert.equal(pickMenuRow(dropped, 0).press.kind, "unhandled");
    assert.equal(pickMenuRow(dropped, 1).press.kind, "unhandled");
  });

  it("keeps the rows, the highlight and the scroll when it drops a terminal the menu does not follow", () => {
    const model = busyModel();
    assert.equal(model.rows.length > 0, true);
    const kept = retainMenu(model, new Set([T1]));
    assert.equal(kept.rows, model.rows);
    assert.equal(kept.highlightKey, model.highlightKey);
    assert.equal(kept.top, model.top);
    assert.equal(pickMenuRow(kept, 0).press.kind, "picked");
  });

  it("hands out the read the menu showed again when the followed terminal was dropped and is followed again", () => {
    const dropped = retainMenu(busyModel(), new Set([T2]));
    const back = followMenu(dropped, T1, "/cmd", 4);
    assert.deepEqual(menuView(back), { kind: "message", text: "Reading the commands…" });
    assert.equal(takeMenuRead(back, NOW).ticket?.kind, "command");
  });

  it("hands out the commands read again for a closed menu when the followed terminal was dropped and is followed again", () => {
    const asked = askMenuCommands(followMenu(initialMenu, T1, "hello", 5), NOW);
    assert.equal(asked.ticket?.kind, "command");
    assert.equal(askMenuCommands(asked.model, NOW).ticket, undefined);
    const dropped = retainMenu(asked.model, new Set<string>());
    const back = followMenu(dropped, T1, "hello", 5);
    assert.equal(askMenuCommands(back, NOW).ticket?.kind, "command");
  });

  it("drops every list and resets the menu when no terminal is in the set", () => {
    const dropped = retainMenu(busyModel(), new Set<string>());
    assert.equal(dropped.lists.size, 0);
    assert.equal(dropped.opened, initialMenu.opened);
    assert.equal(dropped.shownKind, initialMenu.shownKind);
    assert.equal(dropped.commandsAsked, initialMenu.commandsAsked);
  });

  it("leaves a frozen input as it was", () => {
    for (const set of [new Set([T1]), new Set([T2]), new Set<string>(), new Set([T1, T2])]) {
      const model = busyModel();
      const before = structuredClone(model);
      deepFreeze(model);
      retainMenu(model, set);
      assert.deepEqual(model, before);
    }
  });
});

/** The highlighted row's place among the rows in view. */
function highlightOf(model: MenuModel): number | undefined {
  const view = menuView(model);
  return view.kind === "rows" ? view.highlighted : undefined;
}

describe("every function leaves its input as it was", () => {
  const calls: { name: string; run: (model: MenuModel) => unknown }[] = [
    { name: "followMenu", run: (model) => followMenu(model, T1, "/cmd-0", 6) },
    { name: "followMenu on another terminal", run: (model) => followMenu(model, T2, "@", 1) },
    { name: "takeMenuRead", run: (model) => takeMenuRead(model, NOW) },
    { name: "askMenuCommands", run: (model) => askMenuCommands(model, NOW + 11 * MINUTE) },
    { name: "menuEmail", run: (model) => menuEmail(model, T2) },
    {
      name: "finishMenuRead",
      run: (model) => finishMenuRead(model, { kind: "command", terminal: T1, token: 99 }, commands("a"), NOW),
    },
    { name: "menuView", run: (model) => menuView(model) },
    { name: "pressMenu on a key that moves", run: (model) => pressMenu(model, "down") },
    { name: "pressMenu on Escape", run: (model) => pressMenu(model, "escape") },
    { name: "pressMenu on Enter", run: (model) => pressMenu(model, "enter") },
    { name: "pickMenuRow", run: (model) => pickMenuRow(model, 1) },
    { name: "retainMenu", run: (model) => retainMenu(model, new Set([T2])) },
  ];

  for (const { name, run } of calls)
    it(`${name} writes nothing into a frozen model`, () => {
      const model = busyModel();
      const before = structuredClone(model);
      deepFreeze(model);
      run(model);
      assert.deepEqual(model, before);
    });

  it("a finish that keeps its answer returns a new model and leaves the old one without it", () => {
    const read = taken(typed("/"));
    const before = structuredClone(read.model);
    deepFreeze(read.model);
    const done = finishMenuRead(read.model, read.ticket, commands("a"), NOW);
    assert.notEqual(done.model, read.model);
    assert.deepEqual(read.model, before);
    assert.equal(menuView(read.model).kind, "message");
  });

  it("a follow returns a new model and the old one still shows what it did", () => {
    const model = answered("/", commands("a"));
    const after = followMenu(model, T1, "", 0);
    assert.notEqual(after, model);
    assert.deepEqual(names(model), ["a"]);
    assert.deepEqual(menuView(after), { kind: "closed" });
  });
});
