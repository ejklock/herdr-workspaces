import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CARD_STYLES,
  cardFooter,
  cardStyleFromLayout,
  cardStyleOf,
  cardTarget,
  cardTitle,
  clampTitle,
  elapsedText,
  isAgentTerminal,
  kidAsAgent,
  liveLine,
  monogram,
  spaceCardFooter,
} from "#kernel/card.ts";
import { WORKSPACE_COLORS, badgeFill, statusLook } from "@herdr-ade/look";

test("elapsed text: seconds, then minutes, then hours with leftover minutes", () => {
  const at = 1_000_000;
  const after = (seconds) => elapsedText(at, at + seconds * 1000);
  assert.equal(after(0), "0s");
  assert.equal(after(59), "59s");
  assert.equal(after(60), "1m");
  assert.equal(after(3599), "59m");
  assert.equal(after(3600), "1h");
  assert.equal(after(3900), "1h 5m");
});

test("elapsed text: a missing or future stamp gives no time", () => {
  assert.equal(elapsedText(undefined, 5000), "");
  assert.equal(elapsedText(null, 5000), "");
  assert.equal(elapsedText(0, 5000), "");
  assert.equal(elapsedText(-1, 5000), "");
  assert.equal(elapsedText(6000, 5000), "");
});

test("monogram: the first letters of up to two words, a lone letter for one, a question mark for none", () => {
  assert.equal(monogram("herdr workspaces"), "HW");
  assert.equal(monogram("api"), "A");
  assert.equal(monogram(""), "?");
  assert.equal(monogram(undefined), "?");
  assert.equal(monogram("a b c"), "AB");
});

test("monogram: a leading emoji or space is skipped", () => {
  assert.equal(monogram("🚀 api"), "A");
  assert.equal(monogram("  api"), "A");
  assert.equal(monogram("🚀 herdr workspaces"), "HW");
});

test("monogram: a word with no letter or digit is not counted, and each word's leading symbols are skipped", () => {
  assert.equal(monogram("herdr - main"), "HM");
  assert.equal(monogram("web 🚀"), "W");
  assert.equal(monogram("api-v2 (old)"), "AO");
});

test("monogram: a name with no letter or digit shows its first visible character, a space before it skipped", () => {
  assert.equal(monogram("~"), "~");
  assert.equal(monogram("  ~"), "~");
  assert.equal(monogram("- + *"), "-");
  assert.equal(monogram("~ ~"), "~");
});

test("monogram: a name with a letter or digit after leading symbols keeps the letters rule", () => {
  assert.equal(monogram("  ~/x"), "X");
  assert.equal(monogram("~/herdr workspaces"), "HW");
});

test("monogram: an empty name or one of only spaces is still a question mark", () => {
  assert.equal(monogram(""), "?");
  assert.equal(monogram("   "), "?");
  assert.equal(monogram("\t\n"), "?");
  assert.equal(monogram(null), "?");
});

test("monogram: an emoji as the whole name shows as one whole character, never half a surrogate pair", () => {
  assert.equal(monogram("🚀"), "🚀");
  assert.equal(monogram("🚀🚀"), "🚀");
  assert.equal(monogram(" 🚀 "), "🚀");
  assert.equal(monogram("👨‍👩‍👧"), "👨‍👩‍👧");
  assert.equal(monogram("🇧🇷"), "🇧🇷");
});

test("status look: each status has its icon, theme key and label, and an unknown one looks idle", () => {
  assert.deepEqual(statusLook("blocked"), { icon: "circle-alert", color: "blocked", label: "Needs you" });
  assert.deepEqual(statusLook("working"), { icon: "loader-circle", color: "accent", label: "Working" });
  assert.deepEqual(statusLook("done"), { icon: "circle-check", color: "done", label: "Done" });
  assert.deepEqual(statusLook("idle"), { icon: "circle", color: "muted", label: "Idle" });
  assert.deepEqual(statusLook("unknown"), statusLook("idle"));
  assert.deepEqual(statusLook(undefined), statusLook("idle"));
});

test("card title: the tab's detail first, else the agent's own title without its leading symbol, else none", () => {
  assert.equal(cardTitle("fix login", "✳ Other"), "fix login");
  assert.equal(cardTitle(null, "✳ Fix the login"), "Fix the login");
  assert.equal(cardTitle("", "  Fix the login "), "Fix the login");
  assert.equal(cardTitle(null, ""), "");
  assert.equal(cardTitle(undefined, undefined), "");
});

test("card style: the shared value picks task or activity, and a missing, null or unknown value is task", () => {
  assert.equal(cardStyleOf("task"), "task");
  assert.equal(cardStyleOf("activity"), "activity");
  assert.equal(cardStyleOf(undefined), "task");
  assert.equal(cardStyleOf(null), "task");
  assert.equal(cardStyleOf("other"), "task");
});

test("card style: a settings file that still names the retired orb style gets the task card", () => {
  assert.equal(cardStyleOf("orb"), "task");
  assert.equal(
    cardStyleFromLayout(() => ({ agent_cards: "orb" })),
    "task",
  );
});

test("card style from the layout: the Agent cards option of Settings > Look picks task or activity", () => {
  assert.equal(
    cardStyleFromLayout(() => ({ agent_cards: "activity" })),
    "activity",
  );
  assert.equal(
    cardStyleFromLayout(() => ({ agent_cards: "task", chat_width: "full" })),
    "task",
  );
});

test("card style from the layout: a missing or unknown option, or a Herdr with no layout options, gives task and never throws", () => {
  assert.equal(
    cardStyleFromLayout(() => ({})),
    "task",
  );
  assert.equal(
    cardStyleFromLayout(() => ({ agent_cards: "rail" })),
    "task",
  );
  assert.equal(
    cardStyleFromLayout(() => ({ agent_cards: true })),
    "task",
  );
  assert.equal(
    cardStyleFromLayout(() => undefined),
    "task",
  );
  assert.equal(cardStyleFromLayout(undefined), "task");
  assert.equal(
    cardStyleFromLayout(() => {
      throw new Error("no layout loaded");
    }),
    "task",
  );
});

test("card styles: the layout's Agent cards option offers the same styles, in the same order, with task by default", () => {
  const layout = JSON.parse(readFileSync(new URL("../../../../../layouts/Workspaces.json", import.meta.url), "utf8"));
  const option = layout.options?.agent_cards;
  assert.equal(option?.kind, "choice");
  assert.equal(option?.label, "Agent cards");
  assert.equal(option?.default, "task");
  assert.deepEqual(
    option?.choices.map((choice) => [choice.value, choice.label]),
    CARD_STYLES.map((style) => [style.id, style.label]),
  );
  assert.equal(Object.keys(layout.options).at(-1), "agent_cards");
});

test("card styles: the menu lists task first, then activity, each with its label", () => {
  assert.deepEqual(
    CARD_STYLES.map((style) => style.id),
    ["task", "activity"],
  );
  assert.deepEqual(
    CARD_STYLES.map((style) => style.label),
    ["Task and live line", "Activity cards"],
  );
});

test("card title: a title that only names the agent's program says nothing, so the card never repeats its logo in words", () => {
  assert.equal(cardTitle("claude", "✳ Claude Code", "Claude Code"), "");
  assert.equal(cardTitle(null, "✳ Claude Code", "Claude Code"), "");
  assert.equal(cardTitle("CLAUDE", "", "Claude Code"), "");
  assert.equal(cardTitle("claude", "✳ Fix the login", "Claude Code"), "Fix the login");
  assert.equal(cardTitle("Claude Code review", "", "Claude Code"), "Claude Code review");
  assert.equal(cardTitle("codex", "", undefined), "codex");
});

test("live line: text that only names the agent's program gives way to the status word", () => {
  assert.equal(liveLine("✳ Claude Code", "claude", "working", "", "Claude Code"), "Working");
  assert.equal(liveLine("Claude Code", "Fix login", "blocked", "", "Claude Code"), "Fix login");
  assert.equal(liveLine("✳ Editing agents.js", null, "working", "", "Claude Code"), "✳ Editing agents.js");
});

test("clamped title: a title that fits two lines stays whole; a longer one ends at a word with an ellipsis within them", () => {
  assert.equal(clampTitle("Fix the login", 10), "Fix the login");
  assert.equal(clampTitle("a".repeat(20), 10), "a".repeat(20));
  assert.equal(clampTitle("Migrate auth to OAuth and rotate tokens", 10), "Migrate auth to…");
  assert.equal(clampTitle("a".repeat(21), 10), `${"a".repeat(19)}…`);
  assert.equal(clampTitle("aaaa bbbb ccc", 5), "aaaa bbbb…");
  assert.equal(clampTitle("Fix the login", 0), "Fix the login");
  assert.equal(clampTitle("", 10), "");
});

test("live line: the agent's own title first, else the tab's detail, else the status word", () => {
  assert.equal(liveLine("✳ Fixing the tests", "fix login", "working"), "✳ Fixing the tests");
  assert.equal(liveLine("", "fix login", "working"), "fix login");
  assert.equal(liveLine(undefined, "fix login", "blocked"), "fix login");
  assert.equal(liveLine("", null, "working"), "Working");
  assert.equal(liveLine(undefined, undefined, "blocked"), "Needs you");
  assert.equal(liveLine(null, "", "done"), "Done");
});

test("live line: a title or detail of only spaces counts as missing, and a kept one loses its edge spaces", () => {
  assert.equal(liveLine("   ", "fix login", "working"), "fix login");
  assert.equal(liveLine("   ", "  ", "idle"), "Idle");
  assert.equal(liveLine("  Fixing  ", "fix login", "working"), "Fixing");
});

test("live line: text equal to the title line shown above it, leading symbols aside, gives the status word instead", () => {
  assert.equal(liveLine("✳ Fixing the tests", "", "working", "Fixing the tests"), "Working");
  assert.equal(liveLine("Claude Code", "", "blocked", "Claude Code"), "Needs you");
  assert.equal(liveLine("", "fix login", "done", "fix login"), "Done");
  assert.equal(liveLine("✳ Fixing the tests", "fix login", "working", "fix login"), "✳ Fixing the tests");
  assert.equal(liveLine("Claude Code", "", "working", ""), "Claude Code");
});

test("card footer: this computer is 'default' with the monitor icon, another machine its name with the server icon", () => {
  assert.deepEqual(cardFooter("t1", "main"), { machine: { icon: "monitor", name: "default" }, branch: "main" });
  assert.deepEqual(cardFooter("build-box/t7", "feat/x"), {
    machine: { icon: "server", name: "build-box" },
    branch: "feat/x",
  });
});

test("card footer: a missing or empty branch leaves no branch part", () => {
  assert.equal(cardFooter("t1", null).branch, null);
  assert.equal(cardFooter("t1", undefined).branch, null);
  assert.equal(cardFooter("t1", "").branch, null);
});

test("badge fill: a stored hue name is its strong color, a hex stays, a theme key is the theme's color", () => {
  const theme = { accent: "#123456", ansi7: "#abcdef" };
  assert.equal(badgeFill("ansi4", theme), WORKSPACE_COLORS.ansi4);
  assert.equal(badgeFill("#ff0000", theme), "#ff0000");
  assert.equal(badgeFill("ansi7", theme), "#abcdef");
});

test("badge fill: no stored color, or a name that is neither a hue nor a theme key, is the Spaces list's default hue", () => {
  const theme = { accent: "#123456" };
  assert.equal(badgeFill(undefined, theme), "#22a99a");
  assert.equal(badgeFill("", theme), "#22a99a");
  assert.equal(badgeFill("no-such-color", theme), "#22a99a");
});

const repoGit = (over = {}) => ({
  name: "web",
  branch: "feat/cards",
  ahead: 0,
  behind: 0,
  repo: '[null,"/root/web/.git"]',
  linked: false,
  ...over,
});

const coreList = [
  { name: "base-digital", target: "sh -c" },
  { name: "vps", target: "ssh vps" },
];

test("space card footer: a space of this computer shows the monitor icon alone, This computer in its tooltip", () => {
  const here = { label: "This computer", icon: "monitor", here: true };
  assert.deepEqual(spaceCardFooter({ name: "web", machine: null }, { folder: "/root/web" }).machine, here);
  assert.deepEqual(spaceCardFooter({ name: "web" }, { folder: "/root/web", machines: coreList }).machine, here);
});

test("space card footer: a space on a core run on this computer by sh -c shows the monitor icon and the core's name", () => {
  assert.deepEqual(spaceCardFooter({ name: "web", machine: "base-digital" }, { machines: coreList }).machine, {
    label: "base-digital",
    icon: "monitor",
    here: false,
  });
});

test("space card footer: a space on another machine shows the server icon and the machine's name, listed or not", () => {
  const vps = { label: "vps", icon: "server", here: false };
  assert.deepEqual(spaceCardFooter({ name: "web", machine: "vps" }, { machines: coreList }).machine, vps);
  assert.deepEqual(spaceCardFooter({ name: "web", machine: "vps" }, {}).machine, vps);
});

test("space card footer: a machines value that is not a list counts as not loaded, so the machine shows the server icon", () => {
  assert.deepEqual(spaceCardFooter({ name: "web", machine: "base-digital" }, { machines: {} as never }), {
    badge: "W",
    machine: { label: "base-digital", icon: "server", here: false },
    folder: undefined,
    branch: undefined,
    ahead: 0,
    behind: 0,
    place: "",
  });
});

test("space card footer: the folder is the base name of the space's place, a trailing slash ignored", () => {
  assert.equal(spaceCardFooter({ name: "web" }, { folder: "/root/work/web" }).folder, "web");
  assert.equal(spaceCardFooter({ name: "web" }, { folder: "/root/work/web//" }).folder, "web");
});

test("space card footer: a space with no folder, or at the root, has no folder part", () => {
  for (const folder of [undefined, "", "/"])
    assert.equal(spaceCardFooter({ name: "web" }, { folder }).folder, undefined);
});

test("space card footer: main and master show as any other branch", () => {
  assert.equal(spaceCardFooter({ name: "web" }, { git: repoGit({ branch: "main" }) }).branch, "main");
  assert.equal(spaceCardFooter({ name: "web" }, { git: repoGit({ branch: "master" }) }).branch, "master");
  assert.equal(spaceCardFooter({ name: "web" }, { git: repoGit() }).branch, "feat/cards");
});

test("space card footer: a clean branch shows no counts; 2 ahead and 1 behind both; 0 ahead and 3 behind only the behind", () => {
  const counts = (over) => {
    const { ahead, behind } = spaceCardFooter({ name: "web" }, { git: repoGit(over) });
    return [ahead, behind];
  };
  assert.deepEqual(counts({}), [0, 0]);
  assert.deepEqual(counts({ ahead: 2, behind: 1 }), [2, 1]);
  assert.deepEqual(counts({ ahead: 0, behind: 3 }), [0, 3]);
  assert.deepEqual(counts({ ahead: 4, behind: 0 }), [4, 0]);
});

test("space card footer: a folder that is no repo, or whose git is not read yet, has the folder alone", () => {
  for (const git of [null, undefined]) {
    const footer = spaceCardFooter({ name: "docs" }, { git, folder: "/root/docs" });
    assert.deepEqual([footer.branch, footer.ahead, footer.behind, footer.place], [undefined, 0, 0, "docs"]);
  }
});

test("space card footer: a detached head reads detached, as git status reports it or with no branch at all", () => {
  assert.equal(spaceCardFooter({ name: "web" }, { git: repoGit({ branch: "(detached)" }) }).branch, "detached");
  assert.equal(spaceCardFooter({ name: "web" }, { git: repoGit({ branch: null }) }).branch, "detached");
});

test("space card footer: folder and branch are one text joined with a middle dot, so a long pair is cut at its end, the branch first", () => {
  const long = "feature/a-very-long-branch-name-that-does-not-fit-the-card";
  assert.equal(
    spaceCardFooter({ name: "web" }, { git: repoGit({ branch: long }), folder: "/root/web" }).place,
    `web · ${long}`,
  );
  assert.equal(spaceCardFooter({ name: "web" }, { git: repoGit(), folder: "" }).place, "feat/cards");
});

test("space card footer: the badge letters are the monogram of the space's name, as its agents' cards show", () => {
  for (const name of ["herdr workspaces", "api", "🚀 api", "~", "🚀", ""])
    assert.equal(spaceCardFooter({ name }, {}).badge, monogram(name));
});

test("sub-agent card: a terminal started with hc under an agent reads as an agent of the parent's space, with its own name and status", () => {
  const parent = { address: "t2", space: "s1", space_name: "api", tab: "w1", status: "working" };
  const kid = {
    address: "t9",
    state: "live",
    name: "formal-proofs",
    title: "Provas formais",
    status: "error",
    program: { name: "Claude Code" },
    report: { app: "claude-code" },
  };
  const card = kidAsAgent(kid, parent, "blocked", "t9");
  assert.deepEqual(
    [
      card.address,
      card.space,
      card.space_name,
      card.tab,
      card.status,
      card.title,
      card.app,
      card.program.name,
      card.focused,
      card.pane,
    ],
    ["t9", "s1", "formal-proofs", "w1", "blocked", "Provas formais", "claude-code", "Claude Code", true, null],
  );
  assert.equal(
    kidAsAgent({ address: "t8", state: "live", template: "shell" }, parent, "idle", "t2").space_name,
    "shell",
  );
  assert.equal(kidAsAgent({ address: "t7", state: "live" }, parent, "idle", undefined).space_name, "t7");
});

test("sub-agent card: only a terminal whose program reported itself gets a card; a plain one keeps the slim row", () => {
  assert.equal(isAgentTerminal({ address: "t9", report: { app: "claude-code" } }), true);
  assert.equal(isAgentTerminal({ address: "t8", report: {} }), false);
  assert.equal(isAgentTerminal({ address: "t7", status: "idle" }), false);
});

test("agent card click: a card with a pane focuses it and offers actions; a sub-agent card with none peeks its terminal", () => {
  assert.deepEqual(cardTarget({ address: "t2", pane: "p4" }), { kind: "pane", pane: "p4" });
  assert.deepEqual(cardTarget({ address: "t9", pane: null }), { kind: "peek", terminal: "t9" });
  const kid = kidAsAgent(
    { address: "t9", state: "live", report: { app: "claude-code" } },
    { space: "s1", tab: "w1" },
    "working",
    undefined,
  );
  assert.deepEqual(cardTarget(kid), { kind: "peek", terminal: "t9" });
});
