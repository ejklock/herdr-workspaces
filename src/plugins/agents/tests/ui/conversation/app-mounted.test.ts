// What the mounted chat draws of the app: the branch of the pane that shows its terminal, the zoom and the code font of
// the settings, the agent the app reports, the agent programs it knows and the machines that run on this computer, as
// each of them changes while the chat is open.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { CLAUDE_CODE_KEY } from "#adapters/chat-programs.ts";
import { terminalReads, type TerminalHost } from "#adapters/terminals.ts";
import {
  appSettings,
  drawn,
  drawnFor,
  drawnOnce,
  drawnUntil,
  knownPrograms,
  hcCalls,
  layOut,
  listedAgents,
  listedPanes,
  listTerminals,
  program,
  resetBench,
  shownWindow,
  terminals,
  start,
  transcript,
} from "./bench-mounted.ts";
import {
  asksOver,
  begin,
  fieldOf,
  freshTerminal,
  handlerOf,
  idOf,
  openChat,
  opened,
  quiet,
  says,
  type Chat,
} from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

// The specifier is a variable so the test typecheck, which has no Herdr types, does not follow it.
const HERDR = "herdr";
const host = (await import(HERDR)) as Omit<TerminalHost, "local">;
const { appSeen } = terminalReads({
  agents: host.agents,
  panes: host.panes,
  terminals: host.terminals,
  settings: host.settings,
  layoutOptions: host.layoutOptions,
  theme: host.theme,
  window: host.window,
  local: () => undefined,
});

afterEach(resetBench);

/** How long a chat takes to see that it left the screen. */
const NOTICED_MS = 400;

/** How long the draws a change asks for are counted. */
const WATCHED_MS = 600;

const byId = (tree: ElementNode, id: string): ElementNode | undefined => findNode(tree, (node) => idOf(node) === id);

/** Every line of text under an element, in drawing order. */
const linesOf = (node: ElementNode | string): string[] =>
  typeof node === "string" ? [node] : node.children.flatMap(linesOf);

/** One draw, and the tree of the frame after it. */
async function frame(chat: Chat): Promise<ElementNode> {
  await drawnOnce(chat.view, chat.cx);
  return drawn(chat.view, chat.cx);
}

/** The branch the card's prompt line writes after "git:("; undefined while it writes none. */
function branchOf(tree: ElementNode): string | undefined {
  const line = byId(tree, "chat-card-prompt");
  assert.ok(line !== undefined, "the card draws no prompt line");
  const words = linesOf(line);
  const at = words.indexOf("git:(");
  return at === -1 ? undefined : words[at + 1];
}

/** A pane of the app that shows the terminal, on a branch. */
const paneOn = (terminal: string, branch: string | null) => ({
  pane: "pane-1",
  terminal,
  tab: "tab-1",
  focused: false,
  status: null,
  program: { name: "Claude Code", key: CLAUDE_CODE_KEY, agent: true },
  branch,
});

/** The app's entry for the agent of the terminal. */
const agentOn = (terminal: string, status: string, focused = false) => ({
  address: terminal,
  tab: "tab-1",
  status,
  focused,
  program: { name: "Reviewer" },
});

/** The answer of `hc machine ls` for a computer whose one local core is named "core". */
const CORE_LISTED = {
  code: 0,
  stdout: JSON.stringify({ machines: [{ name: "core", target: "sh -c" }] }),
  stderr: "",
};

// First in this file: the machines last listed outlive a chat, and this needs a process in which none were listed yet.
describe("a chat whose own listing of the machines is still on its way", () => {
  it("names the program of its terminal once another chat has listed them, as that other chat does", async () => {
    let listings = 0;
    program.answers = (args) => {
      if (args[0] !== "machine") return undefined;
      listings += 1;
      return listings === 1 ? (new Promise(() => undefined) as never) : CORE_LISTED;
    };
    const [one, other] = [`core/${freshTerminal()}`, `core/${freshTerminal()}`];
    listTerminals([one, other], "working");
    transcript.lines = longTranscript(2);
    const first = begin(one);
    layOut(first.view, first.cx);
    await drawnFor(first.view, first.cx, 5);
    assert.equal(byId(drawn(first.view, first.cx), "chat-card"), undefined, "the machines were listed already");

    const lister = await opened(begin(other));
    await drawnUntil(lister.view, lister.cx, () => fieldOf(lister).placeholder.startsWith("Message Claude Code "));
    await opened(first);
    await quiet(first);
    assert.match(fieldOf(first).placeholder, /^Message Claude Code /);
  });
});

describe("the branch on the card", () => {
  it("is the one of the pane that shows the terminal, kept once no pane shows it and cleared by a pane with none", async () => {
    const terminal = freshTerminal();
    listedPanes.push(paneOn(terminal, "feature-x"));
    const chat = await openChat("idle", terminal);
    assert.equal(branchOf(await frame(chat)), "feature-x");

    listedPanes.length = 0;
    assert.equal(branchOf(await frame(chat)), "feature-x");

    listedPanes.push(paneOn(terminal, null));
    assert.equal(branchOf(await frame(chat)), undefined);
  });

  it("is kept for a terminal parked before the chat was first drawn", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal]);
    transcript.lines = longTranscript(2);
    listedPanes.push(paneOn(terminal, "feature-x"));
    const chat = begin(terminal);
    listedPanes.length = 0;
    await opened(chat);
    assert.equal(branchOf(await frame(chat)), "feature-x");
  });
});

describe("the settings of the app", () => {
  it("write the card's prompt line in the code font", async () => {
    const chat = await openChat();
    appSettings.font_family = "Iosevka";
    const line = byId(await frame(chat), "chat-card-prompt");
    const fonts = findFonts(line);
    assert.ok(fonts.length > 0, "no word of the prompt line takes a font");
    assert.deepEqual([...new Set(fonts)], ["Iosevka"]);
  });

  it("take the zoom off the height a row that opens was measured at", async () => {
    const chat = await openChat();
    appSettings.zoom = 1.25;
    const [row, tree] = await openedRow(chat);
    handlerOf(byId(tree, `${row}-content`), "on_size_change")({ width: 800, height: 500 }, chat.cx);
    const fold = byId(await frame(chat), `${row}-fold`);
    assert.equal(fold?.calls.find((call) => call.name === "h")?.args[0], 400);
  });
});

/** The families of every element under the node that names one. */
function findFonts(node: ElementNode | string | undefined): unknown[] {
  if (node === undefined || typeof node === "string") return [];
  const own = node.calls.filter((call) => call.name === "font_family").map((call) => call.args[0]);
  return [...own, ...node.children.flatMap(findFonts)];
}

/**
 * Opens the first row of the conversation that opens, and gives its id with the frame that draws its content. The
 * conversation is drawn to its end first: a row has no height of its own while the conversation still opens.
 */
async function openedRow(chat: Chat): Promise<readonly [string, ElementNode]> {
  const toggles = (node: ElementNode): boolean =>
    /-(header|toggle)$/.test(String(idOf(node) ?? "")) && node.calls.some((call) => call.name === "on_click");
  await drawnUntil(chat.view, chat.cx, () => findNode(drawn(chat.view, chat.cx), toggles) !== undefined);
  await quiet(chat);
  const before = await frame(chat);
  const header = findNode(before, toggles);
  const row = String(idOf(header as ElementNode)).replace(/-(header|toggle)$/, "");
  if (byId(before, `${row}-content`) === undefined) handlerOf(header, "on_click")({}, chat.cx);
  return [row, await frame(chat)];
}

describe("the agent the app reports", () => {
  it("names the chat's agent and the card's status", async () => {
    const chat = await openChat();
    await quiet(chat);
    listedAgents.push(agentOn(chat.terminal, "working"));
    const tree = await frame(chat);
    assert.ok(says(tree, "Reviewer"), "the header names no agent");
    assert.ok(says(tree, "working"), "the header writes no status");
    assert.ok(byId(tree, "chat-card-status-working") !== undefined, "the card shows no working status");
  });

  it("is read the same when only its focus changes", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal]);
    listedAgents.push(agentOn(terminal, "idle"));
    const before = appSeen(terminal);
    listedAgents[0] = agentOn(terminal, "idle", true);
    assert.deepEqual(appSeen(terminal), before);
    listedAgents[0] = agentOn(terminal, "working", true);
    assert.notDeepEqual(appSeen(terminal), before, "the reading does not follow the agent");
  });

  it("changes what the empty field says once the draws its new status asks for are made", async () => {
    const chat = await openChat();
    await quiet(chat);
    const idle = fieldOf(chat).placeholder;
    await asksOver(chat, WATCHED_MS, () => listTerminals([chat.terminal], "working"));
    assert.notEqual(fieldOf(chat).placeholder, idle);
    assert.match(fieldOf(chat).placeholder, /^Message Claude Code /);
  });
});

describe("the agent programs the app knows", () => {
  it("name the program of a terminal that is not flagged as an agent", async () => {
    knownPrograms.push({ key: "setup-screen" });
    const terminal = freshTerminal();
    listTerminals([terminal]);
    const [row] = terminals() as { program: unknown }[];
    assert.ok(row !== undefined);
    row.program = { name: "Setting Up", key: "setup-screen", agent: false };
    const chat = begin(terminal);
    await drawnUntil(chat.view, chat.cx, () => says(drawn(chat.view, chat.cx), "Setting Up"));
    assert.ok(says(drawn(chat.view, chat.cx), "Setting Up"));
  });
});

/** The turns the chat marked as looked at, in the order it did. */
const marked = (): string[][] => hcCalls.filter((call) => call[0] === "label");

/** Says how many turns the agent of the terminal finished and which one the core has as looked at. */
function turnsOf(terminal: string, turn: number, seen: number): void {
  listTerminals([terminal], "done", turn);
  const [row] = terminals() as { labels?: unknown }[];
  assert.ok(row !== undefined);
  row.labels = { "herdr.seen": String(seen) };
}

describe("a turn that ends while its chat is drawn", () => {
  it("is marked as looked at once, by the label every client shares, while the window is in front", async () => {
    const chat = await openChat();
    shownWindow.active = true;
    turnsOf(chat.terminal, 4, 3);
    await frame(chat);
    await quiet(chat);
    await frame(chat);
    assert.deepEqual(marked(), [["label", chat.terminal, "herdr.seen=4"]]);
    turnsOf(chat.terminal, 5, 4);
    await frame(chat);
    await quiet(chat);
    assert.deepEqual(marked().slice(1), [["label", chat.terminal, "herdr.seen=5"]]);
  });

  it("is marked by a chat opened over it, as each is after the app starts again", async () => {
    const terminal = freshTerminal();
    shownWindow.active = true;
    turnsOf(terminal, 4, 3);
    transcript.lines = longTranscript(2);
    const chat = await opened(begin(terminal));
    await quiet(chat);
    assert.deepEqual(marked(), [["label", terminal, "herdr.seen=4"]]);
  });

  it("is not marked by a pane opened for one of the agent's sub-agents", async () => {
    const terminal = freshTerminal();
    shownWindow.active = true;
    turnsOf(terminal, 4, 3);
    transcript.lines = longTranscript(2);
    const { view, cx } = start({ terminal, subAgent: "call-1" });
    layOut(view, cx);
    await drawnFor(view, cx, 5);
    assert.deepEqual(marked(), []);
  });

  it("is marked once however many times the core refuses it, until the chat is shown again", async () => {
    program.answers = (args) => (args[0] === "label" ? { code: 1, stdout: "", stderr: "gone" } : undefined);
    const chat = await openChat();
    shownWindow.active = true;
    turnsOf(chat.terminal, 4, 3);
    for (let draw = 0; draw < 4; draw += 1) await frame(chat);
    await quiet(chat);
    assert.equal(marked().length, 1);
    shownWindow.visible = false;
    await new Promise((resolve) => setTimeout(resolve, NOTICED_MS));
    shownWindow.visible = true;
    await frame(chat);
    await quiet(chat);
    assert.equal(marked().length, 2);
  });

  it("is left as news while another window is in front, and marked once this one is", async () => {
    const chat = await openChat();
    turnsOf(chat.terminal, 4, 3);
    await frame(chat);
    await quiet(chat);
    assert.deepEqual(marked(), []);
    shownWindow.active = true;
    await frame(chat);
    await quiet(chat);
    assert.deepEqual(marked(), [["label", chat.terminal, "herdr.seen=4"]]);
  });
});

describe("the agent named while no conversation is linked", () => {
  /** Draws a chat with no conversation over a program with that icon, and gives the pictures of its lines. */
  async function pictures(icon: string | null): Promise<string[]> {
    const terminal = freshTerminal();
    listTerminals([terminal]);
    const [row] = terminals() as { program: unknown }[];
    assert.ok(row !== undefined);
    row.program = { name: "Setting Up", key: "setup", agent: true, icon, tint: false };
    const chat = begin(terminal);
    await drawnUntil(chat.view, chat.cx, () => says(drawn(chat.view, chat.cx), "Setting Up"));
    return picturesOf(drawn(chat.view, chat.cx));
  }

  it("has its own icon", async () => {
    assert.ok((await pictures("icons/setup.svg")).includes("icons/setup.svg"));
  });

  it("has the robot when Herdr knows no icon for its program", async () => {
    assert.ok((await pictures(null)).includes("mods/chat-view/bot.svg"));
  });
});

/** The path of every icon and picture under an element. */
function picturesOf(node: ElementNode | string): string[] {
  if (typeof node === "string") return [];
  const own = node.tag === "svg" || node.tag === "image" ? [String(node.args?.[0])] : [];
  return [...own, ...node.children.flatMap(picturesOf)];
}

describe("the machines that run on this computer", () => {
  it("are those last read for a second chat, before its own listing answers", async () => {
    let listed = true;
    program.answers = (args) => {
      if (args[0] !== "machine") return undefined;
      // Once the first chat has its listing, no later one answers.
      if (!listed) return new Promise(() => undefined) as never;
      return CORE_LISTED;
    };
    const first = await openChat("working", `core/${freshTerminal()}`);
    await drawnUntil(first.view, first.cx, () => fieldOf(first).placeholder.startsWith("Message Claude Code "));
    listed = false;
    const second = await opened(begin(first.terminal));
    await quiet(second);
    assert.match(fieldOf(second).placeholder, /^Message Claude Code /);
  });
});
