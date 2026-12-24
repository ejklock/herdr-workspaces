import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentCommand, CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import type { SessionState } from "#chat-view/session.ts";
import {
  menuEmail,
  menuView,
  type MenuKey,
  type MenuPress,
  type MenuView,
  type ReadTicket,
} from "#ui/composer/menu.ts";
import { initialComposer, type ComposerModel, type ComposerMsg } from "#ui/composer/model.ts";
import { updateComposer } from "#ui/composer/update.ts";

// The state of the composer's completion menu, driven as the chat view drives it: the composer's `update` takes the messages
// the field, the card and the answers of the reads send, and the test reads what the menu would draw. The clock is the test's.

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const parent: SessionState = { kind: "no-conversation" };

/**
 * The composer's menu as a caller of `update` sees it: each call sends one message and keeps the model it answers and the
 * reads it asks for, which the test takes one at a time, the one the open menu asks for or the one for a closed menu.
 */
class CompletionMenu {
  private readonly clock: { now(): number };
  private model: ComposerModel = initialComposer;
  private terminal: string | undefined;
  private draft = "";
  private caret = 0;
  private readonly reads: ReadTicket[] = [];

  /** @param {{ now(): number }} clock - The time each message carries. */
  constructor(clock: { now(): number }) {
    this.clock = clock;
  }

  private send(msg: ComposerMsg): readonly { type: string }[] {
    const [model, commands] = updateComposer(this.model, msg, parent);
    this.model = model;
    for (const command of commands) if (command.type === "composer.readList") this.reads.push(command.ticket);
    return commands;
  }

  private seen() {
    return { terminal: this.terminal, draft: this.draft, caret: this.caret, now: this.clock.now() };
  }

  follow(terminal: string | undefined, draft: string, caret: number): void {
    this.terminal = terminal;
    this.draft = draft;
    this.caret = caret;
    this.send({ type: "menuFollow", seen: this.seen() });
  }

  /** The read the open menu asked for, once. */
  takeRead(): ReadTicket | undefined {
    const kind = this.model.menu.shownKind;
    const at = this.reads.findIndex((read) => read.kind === kind && read.terminal === this.terminal);
    return kind === undefined || at < 0 ? undefined : this.reads.splice(at, 1)[0];
  }

  /** The read of the commands that the shown terminal asked for while the menu was closed, once. */
  askCommands(): ReadTicket | undefined {
    const at = this.reads.findIndex((read) => read.kind === "command" && read.terminal === this.terminal);
    return at < 0 ? undefined : this.reads.splice(at, 1)[0];
  }

  email(terminal: string | undefined): string | undefined {
    return menuEmail(this.model.menu, terminal);
  }

  /** Whether the answer was kept: the list of that terminal holds that very answer afterwards. */
  finish(ticket: ReadTicket, answer: CommandsAnswer | FilesAnswer): boolean {
    this.send({ type: "menuAnswered", ticket, answer, now: this.clock.now() });
    const lists = this.model.menu.lists.get(ticket.terminal);
    return (ticket.kind === "command" ? lists?.commands.answer : lists?.files.answer) === answer;
  }

  view(): MenuView {
    return menuView(this.model.menu);
  }

  press(key: MenuKey): MenuPress {
    const open = this.view().kind !== "closed";
    const commands = this.send({ type: "menuKey", key, terminal: TERMINAL, text: this.draft, seen: this.seen() });
    return this.pressed(commands, open);
  }

  pickShown(index: number): MenuPress {
    return this.pressed(this.send({ type: "menuRow", index }), false);
  }

  retain(terminals: ReadonlySet<string>): void {
    this.send({ type: "menuRetain", terminals: [...terminals] });
  }

  /** What a key or a click did: the pick it asked the field for, Enter it left to the card, or the menu taking the key. */
  private pressed(commands: readonly { type: string }[], open: boolean): MenuPress {
    const pick = commands.find((command) => command.type === "composer.pickRow") as
      | { text: string; caret: number }
      | undefined;
    if (pick !== undefined) return { kind: "picked", text: pick.text, caret: pick.caret };
    const leftEnter = commands.some((command) => command.type === "composer.enterKey");
    return open && !leftEnter ? { kind: "handled" } : { kind: "unhandled" };
  }
}

class FakeClock {
  time = 1_000_000;
  now = (): number => this.time;
  advance(milliseconds: number): void {
    this.time += milliseconds;
  }
}

const commandsAnswer = (...names: string[]): CommandsAnswer => ({
  kind: "commands",
  commands: names.map((name): AgentCommand => ({ name, description: `Does ${name}`, argumentHint: "[x]" })),
});
const filesAnswer = (...paths: string[]): FilesAnswer => ({ kind: "files", paths, cut: false });

const TERMINAL = "t1";

/** A menu with a clock, and the draft typed as the view reports it: the text and the caret, which defaults to its end. */
const setup = (): {
  menu: CompletionMenu;
  clock: FakeClock;
  type: (draft: string, caret?: number, terminal?: string) => void;
} => {
  const clock = new FakeClock();
  const menu = new CompletionMenu(clock);
  return {
    menu,
    clock,
    type: (draft, caret = draft.length, terminal = TERMINAL) => menu.follow(terminal, draft, caret),
  };
};

const rowsOf = (view: MenuView): { kind: "command" | "file"; name: string }[] => {
  assert.equal(view.kind, "rows");
  return view.kind === "rows"
    ? view.rows.map((row) => ({ kind: row.kind, name: row.kind === "command" ? row.name : row.path }))
    : [];
};
const namesOf = (view: MenuView): string[] => rowsOf(view).map((row) => row.name);
const highlightedOf = (view: MenuView): string | undefined =>
  view.kind === "rows" ? namesOf(view)[view.highlighted] : undefined;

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
    assert.deepEqual(view.kind === "rows" && view.rows[0], {
      kind: "command",
      name: "clear",
      argumentHint: "[x]",
      description: "Does clear",
    });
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

describe("reading the commands for a shown terminal while the menu is closed", () => {
  const withEmail = (email?: string, ...names: string[]): CommandsAnswer => ({
    ...commandsAnswer(...names),
    ...(email === undefined ? {} : { email }),
  });

  /** Shows the terminal with no trigger in the draft, asks for its commands and answers the read. */
  const askAndAnswer = (given: ReturnType<typeof setup>, answer: CommandsAnswer): void => {
    given.type("");
    const read = given.menu.askCommands();
    assert.ok(read !== undefined);
    assert.equal(given.menu.finish(read, answer), true);
  };

  it("hands out one read of the commands for the shown terminal, and none while it runs", () => {
    const { menu, type } = setup();
    type("hello");
    const read = menu.askCommands();
    assert.deepEqual(read && { kind: read.kind, terminal: read.terminal }, { kind: "command", terminal: TERMINAL });
    assert.equal(menu.askCommands(), undefined);
    assert.equal(menu.view().kind, "closed");
  });

  it("hands out no read when no terminal is shown", () => {
    const { menu } = setup();
    menu.follow(undefined, "", 0);
    assert.equal(menu.askCommands(), undefined);
  });

  it("keeps the email of the answer for that terminal", () => {
    const given = setup();
    assert.equal(given.menu.email(TERMINAL), undefined);
    askAndAnswer(given, withEmail("me@example.com", "compact"));
    assert.equal(given.menu.email(TERMINAL), "me@example.com");
  });

  it("keeps no email for an answer that carries none", () => {
    const given = setup();
    askAndAnswer(given, withEmail(undefined, "compact"));
    assert.equal(given.menu.email(TERMINAL), undefined);
  });

  it("replaces the email with none when a later answer carries none", () => {
    const given = setup();
    askAndAnswer(given, withEmail("me@example.com", "compact"));
    given.clock.advance(10 * MINUTE);
    given.type("/");
    const read = given.menu.takeRead();
    assert.ok(read !== undefined);
    given.menu.finish(read, withEmail(undefined, "compact"));
    assert.equal(given.menu.email(TERMINAL), undefined);
  });

  it("keeps the email through a read that could not be answered", () => {
    const given = setup();
    askAndAnswer(given, withEmail("me@example.com", "compact"));
    given.clock.advance(10 * MINUTE);
    given.type("/");
    const read = given.menu.takeRead();
    assert.ok(read !== undefined);
    given.menu.finish(read, { kind: "unknown", reason: "machine unreachable" });
    assert.equal(given.menu.email(TERMINAL), "me@example.com");
  });

  it("lists the commands it read when the slash menu opens within 10 minutes, with no read", () => {
    const given = setup();
    askAndAnswer(given, withEmail("me@example.com", "compact", "clear"));
    given.clock.advance(10 * MINUTE - SECOND);
    given.type("/");
    assert.equal(given.menu.takeRead(), undefined);
    assert.deepEqual(namesOf(given.menu.view()), ["clear", "compact"]);
  });

  it("reads the commands again for the slash menu at 10 minutes", () => {
    const given = setup();
    askAndAnswer(given, withEmail("me@example.com", "compact"));
    given.clock.advance(10 * MINUTE);
    given.type("/");
    assert.equal(given.menu.takeRead()?.kind, "command");
  });

  it("gives the slash menu no second read while the read for the closed menu runs, and lists its answer", () => {
    const { menu, type } = setup();
    type("");
    const read = menu.askCommands();
    assert.ok(read !== undefined);
    type("/");
    assert.equal(menu.takeRead(), undefined);
    assert.deepEqual(menu.view(), { kind: "message", text: "Reading the commands…" });
    menu.finish(read, commandsAnswer("compact"));
    assert.deepEqual(namesOf(menu.view()), ["compact"]);
  });

  it("hands out the read once while the terminal stays shown, even when it could not be answered", () => {
    const given = setup();
    askAndAnswer(given, { kind: "unknown", reason: "machine unreachable" });
    given.type("");
    assert.equal(given.menu.askCommands(), undefined);
  });

  it("reads again for a terminal that is shown again after another, when its commands are not fresh", () => {
    const given = setup();
    askAndAnswer(given, { kind: "unknown", reason: "machine unreachable" });
    given.type("", 0, "t2");
    given.type("");
    assert.equal(given.menu.askCommands()?.terminal, TERMINAL);
  });

  it("hands out no read for a terminal that is shown again after another while its commands are fresh", () => {
    const given = setup();
    askAndAnswer(given, withEmail("me@example.com", "compact"));
    given.type("", 0, "t2");
    given.type("");
    assert.equal(given.menu.askCommands(), undefined);
    assert.equal(given.menu.email(TERMINAL), "me@example.com");
  });

  it("drops the answer for a terminal that is no longer shown and keeps no email for it", () => {
    const { menu, type } = setup();
    type("");
    const read = menu.askCommands();
    assert.ok(read !== undefined);
    type("", 0, "t2");
    assert.equal(menu.finish(read, withEmail("me@example.com", "compact")), false);
    assert.equal(menu.email(TERMINAL), undefined);
    type("");
    assert.equal(menu.email(TERMINAL), undefined);
    assert.equal(menu.askCommands()?.terminal, TERMINAL, "the dropped answer ended that read");
  });

  it("keeps the email of each terminal apart", () => {
    const given = setup();
    askAndAnswer(given, withEmail("me@example.com", "compact"));
    given.type("", 0, "t2");
    assert.equal(given.menu.email("t2"), undefined);
    assert.equal(given.menu.email(TERMINAL), "me@example.com");
  });

  it("forgets the email of a terminal that is closed", () => {
    const given = setup();
    askAndAnswer(given, withEmail("me@example.com", "compact"));
    given.menu.retain(new Set(["t9"]));
    assert.equal(given.menu.email(TERMINAL), undefined);
  });
});
