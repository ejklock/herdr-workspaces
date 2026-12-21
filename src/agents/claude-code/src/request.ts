// What Claude Code waits for, read off the text of its screen, and the keys that answer it. While it waits, Claude Code
// draws its dialog in place of the input box: a rule (`─`, or `▔` over the plan-mode exit), the dialog's lines with its
// numbered options, and a last line of key hints that ends in "esc to cancel". A dialog with no numbered options may
// name a key per choice in that hint line instead (the auto mode check). A set of questions starts with a line of
// tabs ("Ask  Tests ✔   Branch   Submit", or "Ask · Color" for one question) and shows one question, then the review of
// the answers; a permission or the plan-mode exit starts with its title and holds its command between two dashed rules.
// The open tool call in the transcript tells a plan from a permission when the screen alone cannot.
import type { Turn } from "@herdr-ade/agent-port/conversation.ts";
import type { AgentRequest, KeyStep, RequestAnswer, RequestOption, RequestTab } from "@herdr-ade/agent-port/request.ts";

/** The rule Claude Code draws over a dialog. */
const RULE = /^\s*(?:─{20,}|▔{20,})\s*$/;
/** The dashed rule around a dialog's command or plan. */
const DASHED = /^\s*╌{10,}\s*$/;
/** The dialog's last line, its key hints. */
const HINTS = /\besc to cancel\s*$/i;
/** A key hint that names a choice ("enter to stay in auto mode"), between the hint line's dots; Esc's is the dismiss. */
const KEYED_CHOICE = /^\s*([a-z]+(?:\+[a-z]+)*) to (.+?)\s*$/i;
/** The arrow on the highlighted row of a list whose options carry no numbers (a picker, the folder trust). */
const UNNUMBERED_CURSOR = /^\s*❯\s/;
/** A bar Claude Code draws before a long question's text. */
const BAR = /^│\s*/;
/** A numbered option, with the arrow on the highlighted one. */
const OPTION = /^\s*(❯\s+)?(\d+)\.\s+(.*?)\s*$/;
/** The tab line of a set of questions: the word, then the questions' short names after a dot or after wide gaps. */
const TABS = /^\s*Ask(?:\s+·\s+(.+?)|\s{2,}(.+?))\s*$/;
/** The tick box a question that takes several options draws before each. */
const TICK = /^\[( |✔)\]\s+(.*)$/;
/** The check after an option the person chose before, and after a tab they answered. */
const CHOSEN = /\s+✔$/;
/** A line of the review: a question's short name, a colon, a wide gap and the answer. */
const REVIEW_LINE = /^\s*(.+?):\s{2,}(.+?)\s*$/;
const SUBMIT = /^Submit answers?$/;
/** The tool Claude Code asks its questions with, and the one that ends plan mode. */
const ASK_TOOL = "AskUserQuestion";
const PLAN_TOOL = "ExitPlanMode";
/** The most options a digit reaches. */
const DIGITS = 9;

/** An option line as drawn: its number, its text, whether the arrow is on it, and the lines under it. */
type Row = { number: number; text: string; highlighted: boolean; below: string[] };

/** The dialog's lines between its rule and its key hints, and the hint line; undefined when the screen shows no dialog. */
function dialogLines(screen: string): { lines: string[]; hints: string } | undefined {
  const lines = screen.split("\n").map((line) => line.trimEnd());
  let end = lines.length - 1;
  while (end >= 0 && (lines[end] ?? "").trim() === "") end -= 1;
  const hints = lines[end] ?? "";
  if (end < 0 || !HINTS.test(hints)) return undefined;
  let top = end - 1;
  while (top >= 0 && !RULE.test(lines[top] ?? "")) top -= 1;
  if (top < 0) return undefined;
  return { lines: lines.slice(top + 1, end).filter((line) => line.trim() !== ""), hints };
}

/** The choices a hint line names with a key each, Esc's left out: their labels and keys. */
function keyedChoices(hints: string): { label: string; keys: string[] }[] {
  return hints.split("·").flatMap((part) => {
    const match = KEYED_CHOICE.exec(part);
    const key = match?.[1]?.toLowerCase();
    if (match === null || key === undefined || key === "esc") return [];
    return [{ label: match[2] ?? "", keys: [key] }];
  });
}

/** The dialog's lines before its first option, and its options with the lines under each. */
function splitRows(lines: readonly string[]): { head: string[]; rows: Row[] } {
  const head: string[] = [];
  const rows: Row[] = [];
  for (const line of lines) {
    const match = OPTION.exec(line);
    if (match !== null) {
      rows.push({ number: Number(match[2]), text: match[3] ?? "", highlighted: match[1] !== undefined, below: [] });
      continue;
    }
    const last = rows.at(-1);
    if (last === undefined) head.push(line.trim());
    else last.below.push(line.trim());
  }
  return { head, rows };
}

/** The option the arrow is on, by its index; undefined when it is on none. */
const cursorOf = (rows: readonly Row[]): number | undefined => {
  const index = rows.findIndex((row) => row.highlighted);
  return index < 0 ? undefined : index;
};

/** The tabs of a set of questions, without the last one, Submit. */
function tabsOf(names: string): RequestTab[] {
  const parts = names
    .split(/\s{2,}|\s+·\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const questions = parts.length > 1 && parts.at(-1)?.replace(CHOSEN, "") === "Submit" ? parts.slice(0, -1) : parts;
  return questions.map((part) => ({ label: part.replace(CHOSEN, ""), answered: CHOSEN.test(part) }));
}

/** An option of a question as drawn: its tick and its check taken off its label. */
function questionOption(row: Row, multiple: boolean): RequestOption {
  const tick = multiple ? TICK.exec(row.text) : null;
  const text = tick === null ? row.text : (tick[2] ?? "");
  const description = row.below.join(" ").trim();
  return {
    label: text.replace(CHOSEN, ""),
    description: description === "" ? undefined : description,
    ticked: multiple ? tick?.[1] === "✔" : undefined,
    chosen: CHOSEN.test(text),
  };
}

/** A plain option: its label is its line, and the lines a narrow screen wrapped it onto. */
const plainOption = (row: Row): RequestOption => ({
  label: [row.text, ...row.below].join(" ").trim(),
  description: undefined,
  ticked: undefined,
  chosen: false,
});

/** The identity of a request: its kind and the words that do not change while the person answers. */
const identity = (parts: readonly unknown[]): string => JSON.stringify(parts);

/** A page of a set of questions: one question, or the review of the answers. */
function questionPage(tabLine: string, rest: readonly string[], turns: readonly Turn[]): AgentRequest | undefined {
  const match = TABS.exec(tabLine);
  if (match === null) return undefined;
  const tabs = tabsOf(match[1] ?? match[2] ?? "");
  const { head, rows } = splitRows(rest);
  if (rows.length === 0) return undefined;
  const labels = tabs.map((tab) => tab.label);
  if (rows.some((row) => SUBMIT.test(row.text))) {
    const answers = head.flatMap((line) => {
      const pair = REVIEW_LINE.exec(line);
      return pair === null ? [] : [{ label: pair[1] ?? "", answer: pair[2] ?? "" }];
    });
    const options = rows.map(plainOption);
    return {
      kind: "review",
      tabs,
      answers,
      options,
      cursor: cursorOf(rows),
      same: identity(["review", labels, answers, options.map((row) => row.label)]),
    };
  }
  const text = head
    .map((line) => line.replace(BAR, ""))
    .join(" ")
    .trim();
  const multiple = rows.some((row) => TICK.test(row.text));
  // Claude Code always ends a question's options with the one that takes the person's own words, whose label becomes
  // those words while they are typed.
  const asked = rows.slice(0, -1);
  const options = asked.map((row) => questionOption(row, multiple));
  const tab = tabIndexOf(tabs, text, turns);
  return {
    kind: "question",
    tabs,
    tab,
    text,
    multiple,
    options,
    ownAnswer: !multiple,
    ownOpen: !multiple && rows.at(-1)?.highlighted === true,
    cursor: cursorOf(asked),
    same: identity(["question", labels, text, options.map((row) => row.label)]),
  };
}

/**
 * Which tab the shown question is. The screen draws no mark on it, so the open call's questions tell it by its text;
 * without them, the first question the person has not answered, or the last when all are. Ticking an option marks a
 * tab answered, so only the call is sure.
 */
function tabIndexOf(tabs: readonly RequestTab[], text: string, turns: readonly Turn[]): number {
  const call = openCallOf(turns);
  const asked = call?.name === ASK_TOOL ? call.input["questions"] : undefined;
  if (Array.isArray(asked)) {
    const index = asked.findIndex(
      (entry) => typeof entry === "object" && entry !== null && "question" in entry && entry.question === text,
    );
    if (index >= 0 && index < tabs.length) return index;
  }
  const first = tabs.findIndex((tab) => !tab.answered);
  return first < 0 ? Math.max(0, tabs.length - 1) : first;
}

/** The lines between the first pair of dashed rules, and the lines before and after them. */
function dashedParts(head: readonly string[]): { before: string[]; inside: string[]; after: string[] } {
  const first = head.findIndex((line) => DASHED.test(line));
  const second = first < 0 ? -1 : head.findIndex((line, index) => index > first && DASHED.test(line));
  if (first < 0 || second < 0) return { before: [...head], inside: [], after: [] };
  return { before: head.slice(0, first), inside: head.slice(first + 1, second), after: head.slice(second + 1) };
}

/** The open call of the newest turn: its tool's name and input; undefined when the newest turn holds none. */
function openCallOf(turns: readonly Turn[]): { name: string; input: Readonly<Record<string, unknown>> } | undefined {
  const items = turns.at(-1)?.items ?? [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === "tool-call" && item.result === null) return { name: item.name, input: item.input };
  }
  return undefined;
}

/** The plan: the open call's `plan` when it gives one, else the lines between the dashed rules, else none. */
function planText(
  call: { name: string; input: Record<string, unknown> } | undefined,
  inside: readonly string[],
): string | undefined {
  const written = call?.input["plan"];
  if (typeof written === "string" && written.trim() !== "") return written;
  return inside.length > 0 ? inside.join("\n") : undefined;
}

/**
 * A permission or the plan-mode exit: a title, what it is for, the command or plan, the question and the options. A
 * dialog with no numbered options whose hint line names a key per choice (the auto mode check: "enter to stay in auto
 * mode · shift+tab to leave…") reads as a permission whose options are those choices.
 */
function choicePage(lines: readonly string[], hints: string, turns: readonly Turn[]): AgentRequest | undefined {
  const { head, rows } = splitRows(lines);
  const [title, ...rest] = head;
  if (title === undefined) return undefined;
  if (rows.length === 0) return keyedPage(title, rest, hints);
  const options = rows.map(plainOption);
  const cursor = cursorOf(rows);
  const call = openCallOf(turns);
  const { before, inside, after } = dashedParts(rest);
  if (call?.name === PLAN_TOOL || (call === undefined && /\bplan\b/i.test(title))) {
    const plan = planText(call, inside);
    return {
      kind: "plan",
      title,
      plan,
      options,
      cursor,
      same: identity(["plan", title, plan ?? null, options.map((row) => row.label)]),
    };
  }
  const detail = before.join(" ").trim();
  const question = (inside.length > 0 ? after : []).join(" ").trim();
  return {
    kind: "permission",
    title,
    detail: detail === "" ? undefined : detail,
    subject: inside,
    question,
    options,
    cursor,
    same: identity(["permission", title, detail, inside, question, options.map((row) => row.label)]),
  };
}

/**
 * A dialog whose choices are keys its hint line names; undefined when the hint line names none but Esc, or when the
 * dialog holds a list whose options carry the arrow but no numbers, whose "enter to confirm" picks the highlighted row
 * and is no choice of its own.
 */
function keyedPage(title: string, rest: readonly string[], hints: string): AgentRequest | undefined {
  if (rest.some((line) => UNNUMBERED_CURSOR.test(line))) return undefined;
  const choices = keyedChoices(hints);
  if (choices.length === 0) return undefined;
  const detail = rest.join(" ").trim();
  const options = choices.map((choice) => ({
    label: choice.label,
    description: undefined,
    ticked: undefined,
    chosen: false,
  }));
  return {
    kind: "permission",
    title,
    detail: detail === "" ? undefined : detail,
    subject: [],
    question: "",
    options,
    cursor: undefined,
    same: identity(["keyed", title, options.map((row) => row.label)]),
    keyed: choices.map((choice) => choice.keys),
  };
}

/**
 * What Claude Code waits for, read off its screen.
 *
 * @param {string} screen - The terminal's screen as text, as `hc read` prints it.
 * @param {readonly Turn[]} turns - The conversation's turns: the newest turn's open call tells the plan-mode exit from a
 *   permission and holds the plan.
 * @returns {AgentRequest | undefined} The question, review, plan or permission shown; undefined when the screen shows
 *   no dialog of options (numbered, or a key per choice in its hint line), or one it does not know (a question page whose tab line is not where it should be).
 */
export function readClaudeCodeRequest(screen: string, turns: readonly Turn[]): AgentRequest | undefined {
  const dialog = dialogLines(screen);
  if (dialog === undefined || dialog.lines.length === 0) return undefined;
  const [first, ...rest] = dialog.lines;
  if (first !== undefined && TABS.test(first)) return questionPage(first, rest, turns);
  if (openCallOf(turns)?.name === ASK_TOOL) return undefined;
  return choicePage(dialog.lines, dialog.hints, turns);
}

/** The key that picks an option: its number up to the ninth, else the arrows from the highlighted one and Enter. */
function pickKeys(option: number, count: number, cursor: number | undefined): readonly string[] | undefined {
  if (!Number.isInteger(option) || option < 0 || option >= count) return undefined;
  if (option < DIGITS) return [String(option + 1)];
  if (cursor === undefined) return undefined;
  const steps = option - cursor;
  return [...Array<string>(Math.abs(steps)).fill(steps > 0 ? "down" : "up"), "enter"];
}

/** The key names that type the words: a space by its name, every other character as itself. */
function typedKeys(text: string): readonly string[] | undefined {
  // oxlint-disable-next-line no-control-regex -- the control characters are what the pattern rejects
  if (text.trim() === "" || /[\u0000-\u001f\u007f]/.test(text)) return undefined;
  return [...text].map((character) => (character === " " ? "space" : character));
}

/**
 * The keys that give Claude Code the answer to the request read just before.
 *
 * @param {AgentRequest} request - The request as `readClaudeCodeRequest` read it.
 * @param {RequestAnswer} answer - The person's answer.
 * @returns {readonly KeyStep[] | undefined} The steps for `hc keys`: one, but for own words, whose field opens first and is
 *   emptied before the words;
 *   undefined when the answer does not fit the request: a choice on a question of several options or a tick on one of
 *   one, an option that does not exist or a number key cannot reach, own words where none are taken or that hold a
 *   control character, back or skip outside a set of questions.
 */
export function claudeCodeRequestKeys(request: AgentRequest, answer: RequestAnswer): readonly KeyStep[] | undefined {
  switch (answer.kind) {
    case "dismiss":
      return oneStep(["escape"]);
    case "back":
      return oneStep(backKeys(request));
    case "skip":
      return oneStep(request.kind === "question" ? ["right"] : undefined);
    case "choose":
      return oneStep(chooseKeys(request, answer.option));
    case "tick":
      return oneStep(tickKeys(request, answer.options));
    case "own":
      return ownSteps(request, answer.text);
  }
}

/** The keys as one step that waits for nothing. */
const oneStep = (keys: readonly string[] | undefined): readonly KeyStep[] | undefined =>
  keys === undefined ? undefined : [{ keys }];

/** ← back to the previous question; only on a question or the review. */
const backKeys = (request: AgentRequest): readonly string[] | undefined =>
  request.kind === "question" || request.kind === "review" ? ["left"] : undefined;

/** The key that chooses the option: the key its hint names, else its number; not on a question of several options. */
function chooseKeys(request: AgentRequest, option: number): readonly string[] | undefined {
  if (request.kind === "permission" && request.keyed !== undefined) return request.keyed[option];
  return request.kind === "question" && request.multiple
    ? undefined
    : pickKeys(option, request.options.length, request.cursor);
}

/** Whether the index names one of the options a number key reaches. */
const digitOption = (index: number, count: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < Math.min(count, DIGITS);

/** The number keys of the options whose tick changes, then →; only on a question of several options. */
function tickKeys(request: AgentRequest, options: readonly number[]): readonly string[] | undefined {
  if (request.kind !== "question" || !request.multiple) return undefined;
  if (options.some((index) => !digitOption(index, request.options.length))) return undefined;
  const wanted = new Set(options);
  const changed = request.options.flatMap((row, index) => ((row.ticked === true) !== wanted.has(index) ? [index] : []));
  if (changed.some((index) => index >= DIGITS)) return undefined;
  return [...changed.map((index) => String(index + 1)), "right"];
}

/** The keys that empty Claude Code's text field: to the end of the line, then delete to its start (as the prompt box takes them). */
const CLEAR_FIELD = ["ctrl+e", "ctrl+u"];

/**
 * The number key of "Type something else", then, once the screen shows its field open on the same question, the keys
 * that empty the field (it keeps the words typed there before, which a person who came back to the question finds
 * again), the words key by key and Enter: words that start with a number never reach the list as a choice. Only where
 * the question takes own words.
 */
function ownSteps(request: AgentRequest, text: string): readonly KeyStep[] | undefined {
  if (request.kind !== "question" || !request.ownAnswer || request.options.length >= DIGITS) return undefined;
  const typed = typedKeys(text);
  if (typed === undefined) return undefined;
  const open = (now: AgentRequest): boolean => now.kind === "question" && now.same === request.same && now.ownOpen;
  return [{ keys: [String(request.options.length + 1)] }, { keys: [...CLEAR_FIELD, ...typed, "enter"], when: open }];
}
