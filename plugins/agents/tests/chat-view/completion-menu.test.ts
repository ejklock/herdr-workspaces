import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CompletionMenu, type MenuView, type ReadTicket } from "../../src/chat-view/completion-menu.ts";
import type { AgentCommand, CommandsAnswer, FilesAnswer } from "../../src/port/conversation.ts";

// The state of the composer's completion menu, driven as the chat view drives it: follow the draft and the caret, take the
// read the open menu asks for, hand in the answer, press keys, and read what to draw. The clock is the test's.

const SECOND = 1000;
const MINUTE = 60 * SECOND;

class FakeClock {
  time = 1_000_000;
  now = (): number => this.time;
  advance(milliseconds: number): void {
    this.time += milliseconds;
  }
}

const commandsAnswer = (...names: string[]): CommandsAnswer => ({ kind: "commands", commands: names.map((name): AgentCommand => ({ name, description: `Does ${name}`, argumentHint: "[x]" })) });
const filesAnswer = (...paths: string[]): FilesAnswer => ({ kind: "files", paths, cut: false });

const TERMINAL = "t1";

/** A menu with a clock, and the draft typed as the view reports it: the text and the caret, which defaults to its end. */
const setup = (): { menu: CompletionMenu; clock: FakeClock; type: (draft: string, caret?: number, terminal?: string) => void } => {
  const clock = new FakeClock();
  const menu = new CompletionMenu(clock);
  return { menu, clock, type: (draft, caret = draft.length, terminal = TERMINAL) => menu.follow(terminal, draft, caret) };
};

const rowsOf = (view: MenuView): { kind: "command" | "file"; name: string }[] => {
  assert.equal(view.kind, "rows");
  return view.kind === "rows" ? view.rows.map(row => ({ kind: row.kind, name: row.kind === "command" ? row.name : row.path })) : [];
};
const namesOf = (view: MenuView): string[] => rowsOf(view).map(row => row.name);
const highlightedOf = (view: MenuView): string | undefined => (view.kind === "rows" ? namesOf(view)[view.highlighted] : undefined);

/** Opens the menu on a draft and answers the read it asks for with the given commands. */
const openWithCommands = (names: string[], draft = "/"): ReturnType<typeof setup> => {
  const given = setup();
  given.type(draft);
  const read = given.menu.takeRead();
  assert.ok(read !== undefined);
  given.menu.finish(read, commandsAnswer(...names));
  return given;
};

describe("opening and following the draft", () => {
  it("opens a command menu with an empty query for a slash at the start of the draft", () => {
    const { menu } = openWithCommands(["compact", "clear", "qa-walkthrough:run"]);
    const view = menu.view();
    assert.deepEqual(namesOf(view), ["clear", "compact", "qa-walkthrough:run"]);
    assert.deepEqual(view.kind === "rows" && view.rows[0], { kind: "command", name: "clear", argumentHint: "[x]", description: "Does clear" });
  });

  it("narrows the commands to the ranked ones as the query grows", () => {
    const { menu, type } = openWithCommands(["recommend", "qa:compose", "compact", "clear"]);
    type("/com");
    assert.deepEqual(namesOf(menu.view()), ["compact", "qa:compose", "recommend"]);
    type("/comp");
    assert.deepEqual(namesOf(menu.view()), ["compact", "qa:compose"]);
    type("/compa");
    assert.deepEqual(namesOf(menu.view()), ["compact"]);
  });

  it("opens a file menu for an at sign and narrows it", () => {
    const { menu, type } = setup();
    type("@src/m");
    const read = menu.takeRead();
    assert.ok(read !== undefined);
    menu.finish(read, filesAnswer("src/main.ts", "README.md", "src/domino.ts"));
    assert.deepEqual(namesOf(menu.view()), ["src/main.ts", "src/domino.ts"]);
    type("@src/ma");
    assert.deepEqual(namesOf(menu.view()), ["src/main.ts"]);
    type("see @");
    assert.deepEqual(namesOf(menu.view()), ["README.md", "src/main.ts", "src/domino.ts"]);
  });

  it("gives a file row its name and the folder it is in", () => {
    const { menu, type } = setup();
    type("@main");
    const read = menu.takeRead();
    assert.ok(read !== undefined);
    menu.finish(read, filesAnswer("src/deep/main.ts", "main.ts"));
    const view = menu.view();
    assert.deepEqual(view.kind === "rows" && view.rows, [
      { kind: "file", path: "main.ts", name: "main.ts", folder: "" },
      { kind: "file", path: "src/deep/main.ts", name: "main.ts", folder: "src/deep" },
    ]);
  });

  it("closes when the caret moves out of the trigger word or the draft has no trigger", () => {
    const { menu, type } = openWithCommands(["compact"]);
    type("/com", 0);
    assert.equal(menu.view().kind, "closed");
    type("/com", 4);
    assert.equal(menu.view().kind, "rows");
    type("hello");
    assert.equal(menu.view().kind, "closed");
  });

  it("is closed for no shown terminal", () => {
    const { menu } = setup();
    menu.follow(undefined, "/", 1);
    assert.equal(menu.view().kind, "closed");
    assert.equal(menu.takeRead(), undefined);
  });
});

describe("Escape", () => {
  it("closes the menu and keeps it closed while the same trigger stays", () => {
    const { menu, type } = openWithCommands(["compact", "clear"], "/c");
    assert.deepEqual(menu.press("escape"), { kind: "handled" });
    assert.equal(menu.view().kind, "closed");
    type("/co");
    assert.equal(menu.view().kind, "closed");
    type("/co", 1);
    assert.equal(menu.view().kind, "closed");
  });

  it("lets the menu open again on a new trigger", () => {
    const { menu, type } = openWithCommands(["compact"], "/c");
    menu.press("escape");
    type("");
    assert.equal(menu.view().kind, "closed");
    type("/c");
    assert.deepEqual(namesOf(menu.view()), ["compact"]);
  });

  it("opens a file menu on the same draft that has a command menu Escape closed", () => {
    const { menu, type } = openWithCommands(["compact"], "/c");
    menu.press("escape");
    type("/c @");
    assert.equal(menu.view().kind, "message");
  });

  it("is not handled by a closed menu", () => {
    const { menu } = setup();
    assert.deepEqual(menu.press("escape"), { kind: "unhandled" });
  });
});

describe("the highlight", () => {
  it("starts on the first row and moves with the arrows, wrapping at both ends", () => {
    const { menu } = openWithCommands(["a1", "b2", "c3"]);
    assert.equal(highlightedOf(menu.view()), "a1");
    assert.deepEqual(menu.press("down"), { kind: "handled" });
    assert.equal(highlightedOf(menu.view()), "b2");
    menu.press("down");
    menu.press("down");
    assert.equal(highlightedOf(menu.view()), "a1");
    menu.press("up");
    assert.equal(highlightedOf(menu.view()), "c3");
    menu.press("up");
    assert.equal(highlightedOf(menu.view()), "b2");
  });

  it("stays on the highlighted row when a narrowing keeps it", () => {
    const { menu, type } = openWithCommands(["compact", "complete", "clear"], "/c");
    menu.press("down");
    assert.equal(highlightedOf(menu.view()), "compact");
    type("/co");
    assert.deepEqual(namesOf(menu.view()), ["compact", "complete"]);
    assert.equal(highlightedOf(menu.view()), "compact");
    type("/com");
    assert.equal(highlightedOf(menu.view()), "compact");
  });

  it("goes to the first row when a narrowing drops the highlighted one", () => {
    const { menu, type } = openWithCommands(["compact", "complete", "clear"], "/c");
    menu.press("down");
    menu.press("down");
    assert.equal(highlightedOf(menu.view()), "complete");
    type("/clea");
    assert.equal(highlightedOf(menu.view()), "clear");
    type("/co");
    assert.equal(highlightedOf(menu.view()), "compact");
  });

  it("shows at most 8 rows and keeps the highlighted one in view", () => {
    const names = Array.from({ length: 12 }, (_, index) => `cmd-${String(index).padStart(2, "0")}`);
    const { menu } = openWithCommands(names);
    const first = menu.view();
    assert.deepEqual(first.kind === "rows" && [first.rows.length, first.above, first.below], [8, 0, 4]);
    for (let step = 0; step < 9; step++) menu.press("down");
    const scrolled = menu.view();
    assert.equal(highlightedOf(scrolled), "cmd-09");
    assert.deepEqual(scrolled.kind === "rows" && [scrolled.rows.length, scrolled.above, scrolled.below], [8, 2, 2]);
    menu.press("down");
    menu.press("down");
    assert.equal(highlightedOf(menu.view()), "cmd-11");
    const last = menu.view();
    assert.deepEqual(last.kind === "rows" && [last.rows.length, last.above, last.below], [8, 4, 0]);
    menu.press("down");
    assert.equal(highlightedOf(menu.view()), "cmd-00");
    const wrapped = menu.view();
    assert.deepEqual(wrapped.kind === "rows" && [wrapped.above, wrapped.below], [0, 4]);
    menu.press("up");
    assert.equal(highlightedOf(menu.view()), "cmd-11");
    const back = menu.view();
    assert.deepEqual(back.kind === "rows" && [back.rows.length, back.above, back.below], [8, 4, 0]);
  });
});

describe("picking", () => {
  it("gives the draft with the command and the caret after it, and closes, on Enter", () => {
    const { menu, type } = openWithCommands(["compact", "clear"], "/c");
    type("/comx", 4);
    assert.deepEqual(menu.press("enter"), { kind: "picked", text: "/compact x", caret: 9 });
    assert.equal(menu.view().kind, "closed");
  });

  it("picks the highlighted row on Tab", () => {
    const { menu } = openWithCommands(["compact", "clear"], "/c");
    menu.press("down");
    assert.deepEqual(menu.press("tab"), { kind: "picked", text: "/compact ", caret: 9 });
  });

  it("picks a file with the path in the draft, quoted when it holds a space", () => {
    const { menu, type } = setup();
    type("see @a");
    const read = menu.takeRead();
    assert.ok(read !== undefined);
    menu.finish(read, filesAnswer("a b/c.ts"));
    assert.deepEqual(menu.press("tab"), { kind: "picked", text: 'see @"a b/c.ts" ', caret: 16 });
  });

  it("picks the row that was clicked, counted among the rows shown", () => {
    const names = Array.from({ length: 12 }, (_, index) => `cmd-${String(index).padStart(2, "0")}`);
    const { menu } = openWithCommands(names);
    for (let step = 0; step < 9; step++) menu.press("down");
    assert.deepEqual(menu.pickShown(1), { kind: "picked", text: "/cmd-03 ", caret: 8 });
    assert.equal(menu.view().kind, "closed");
  });

  it("picks nothing for a click on a row that is not shown", () => {
    const { menu } = openWithCommands(["compact"]);
    assert.deepEqual(menu.pickShown(3), { kind: "unhandled" });
    assert.equal(menu.view().kind, "rows");
  });

  it("does not handle Enter or the arrows on a closed menu", () => {
    const { menu, type } = setup();
    type("hello");
    for (const key of ["enter", "tab", "up", "down"] as const) assert.deepEqual(menu.press(key), { kind: "unhandled" });
  });
});

describe("what the menu says when it has no row", () => {
  it("says it is reading while a list is being read, and holds Tab and the arrows but not Enter", () => {
    const { menu } = setup();
    menu.follow(TERMINAL, "/", 1);
    assert.deepEqual(menu.view(), { kind: "message", text: "Reading the commands…" });
    assert.deepEqual(menu.press("tab"), { kind: "handled" });
    assert.deepEqual(menu.press("down"), { kind: "handled" });
    assert.deepEqual(menu.press("enter"), { kind: "unhandled" });
    menu.follow(TERMINAL, "@", 1);
    assert.deepEqual(menu.view(), { kind: "message", text: "Reading the files…" });
  });

  it("says nothing matches when a list is read and the query fits none", () => {
    const { menu, type } = openWithCommands(["compact"]);
    type("/zzz");
    assert.deepEqual(menu.view(), { kind: "message", text: "No matching commands" });
    assert.deepEqual(menu.press("enter"), { kind: "unhandled" });
    assert.deepEqual(menu.press("tab"), { kind: "handled" });
  });

  it("says there are no files for a folder with none, and no commands for an agent with none", () => {
    const files = setup();
    files.type("@");
    const read = files.menu.takeRead();
    assert.ok(read !== undefined);
    files.menu.finish(read, filesAnswer());
    assert.deepEqual(files.menu.view(), { kind: "message", text: "No matching files" });
    const commands = openWithCommands([]);
    assert.deepEqual(commands.menu.view(), { kind: "message", text: "No matching commands" });
  });

  it("says why a list could not be read", () => {
    const { menu } = setup();
    menu.follow(TERMINAL, "@", 1);
    const read = menu.takeRead();
    assert.ok(read !== undefined);
    menu.finish(read, { kind: "unknown", reason: "listing /work exited with 3" });
    assert.deepEqual(menu.view(), { kind: "message", text: "Could not read the files: listing /work exited with 3" });
    assert.deepEqual(menu.press("enter"), { kind: "unhandled" });
  });
});

describe("when a list is read again", () => {
  /** Opens the menu with a draft, takes the read it asks for, answers it, and closes the menu. */
  const readOnce = (given: ReturnType<typeof setup>, draft: string, answer: CommandsAnswer | FilesAnswer): void => {
    given.type(draft);
    const read = given.menu.takeRead();
    assert.ok(read !== undefined);
    given.menu.finish(read, answer);
    given.type("");
  };

  it("reads the commands the first time the slash menu opens", () => {
    const { menu, type } = setup();
    type("/");
    assert.ok(menu.takeRead() !== undefined);
  });

  it("does not read the commands again 9 minutes 59 seconds after they were read, and does at 10 minutes", () => {
    const given = setup();
    readOnce(given, "/", commandsAnswer("compact"));
    given.clock.advance(10 * MINUTE - SECOND);
    given.type("/");
    assert.equal(given.menu.takeRead(), undefined);
    assert.deepEqual(namesOf(given.menu.view()), ["compact"]);
    given.type("");
    given.clock.advance(SECOND);
    given.type("/");
    assert.ok(given.menu.takeRead() !== undefined);
  });

  it("does not read the files again 29 seconds after they were read, and does at 30 seconds", () => {
    const given = setup();
    readOnce(given, "@", filesAnswer("a.ts"));
    given.clock.advance(29 * SECOND);
    given.type("@");
    assert.equal(given.menu.takeRead(), undefined);
    given.type("");
    given.clock.advance(SECOND);
    given.type("@");
    assert.ok(given.menu.takeRead() !== undefined);
  });

  it("keeps the two kinds of list apart", () => {
    const given = setup();
    readOnce(given, "/", commandsAnswer("compact"));
    given.type("@");
    assert.equal(given.menu.takeRead()?.kind, "file");
  });

  it("starts no second read of a kind while one is in flight, however often the menu opens", () => {
    const { menu, type } = setup();
    type("/");
    const read = menu.takeRead();
    assert.ok(read !== undefined);
    assert.equal(menu.takeRead(), undefined);
    type("");
    type("/");
    assert.equal(menu.takeRead(), undefined);
    menu.finish(read, commandsAnswer("compact"));
    assert.deepEqual(namesOf(menu.view()), ["compact"]);
  });

  it("asks for a read only when the menu opens, not at each key typed in it", () => {
    const { menu, type } = openWithCommands(["compact"]);
    type("/c");
    type("/co");
    assert.equal(menu.takeRead(), undefined);
  });

  it("reads a list that could not be read again the next time the menu opens", () => {
    const given = setup();
    readOnce(given, "/", { kind: "unknown", reason: "machine unreachable" });
    given.clock.advance(SECOND);
    given.type("/");
    assert.ok(given.menu.takeRead() !== undefined);
  });

  it("drops an answer that arrives after the shown terminal changed", () => {
    const { menu, type } = setup();
    type("/");
    const read: ReadTicket | undefined = menu.takeRead();
    assert.ok(read !== undefined);
    type("/", 1, "t2");
    assert.equal(menu.finish(read, commandsAnswer("compact")), false);
    assert.deepEqual(menu.view(), { kind: "message", text: "Reading the commands…" });
    type("/", 1, TERMINAL);
    assert.ok(menu.takeRead() !== undefined, "the dropped answer ended that read, so the next opening reads again");
    assert.equal(menu.view().kind, "message");
  });

  it("gives no second read when the same terminal comes back while its read is still running", () => {
    const { menu, type } = setup();
    type("/");
    const read = menu.takeRead();
    assert.ok(read !== undefined);
    type("/", 1, "t2");
    assert.ok(menu.takeRead() !== undefined);
    type("/", 1, TERMINAL);
    assert.equal(menu.takeRead(), undefined);
    assert.equal(menu.finish(read, commandsAnswer("compact")), true);
    assert.deepEqual(namesOf(menu.view()), ["compact"]);
  });

  it("gives no second read when the menu stops being offered for the terminal and is offered again", () => {
    const { menu, type } = setup();
    type("/");
    const read = menu.takeRead();
    assert.ok(read !== undefined);
    menu.follow(undefined, "/", 1);
    assert.equal(menu.view().kind, "closed");
    type("/");
    assert.equal(menu.takeRead(), undefined);
    assert.equal(menu.finish(read, commandsAnswer("compact")), true);
  });

  it("drops the answer of a read that ends while another terminal is shown, and reads again on the way back", () => {
    const { menu, type } = setup();
    type("@");
    const read = menu.takeRead();
    assert.ok(read !== undefined);
    type("@", 1, "t2");
    assert.equal(menu.finish(read, filesAnswer("a.ts")), false);
    type("@", 1, TERMINAL);
    assert.equal(menu.view().kind, "message");
    assert.equal(menu.takeRead()?.kind, "file");
  });

  it("keeps the lists of each terminal apart", () => {
    const given = setup();
    readOnce(given, "/", commandsAnswer("compact"));
    given.type("/", 1, "t2");
    assert.ok(given.menu.takeRead() !== undefined);
    given.type("/", 1, TERMINAL);
    assert.equal(given.menu.takeRead(), undefined);
    assert.deepEqual(namesOf(given.menu.view()), ["compact"]);
  });

  it("forgets the lists of terminals that are closed", () => {
    const given = setup();
    readOnce(given, "/", commandsAnswer("compact"));
    given.menu.retain(new Set(["t9"]));
    given.type("/");
    assert.ok(given.menu.takeRead() !== undefined);
  });
});
