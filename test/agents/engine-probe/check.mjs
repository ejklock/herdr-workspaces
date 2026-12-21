// Checks, in Node, that the two bundles draw the same view and behave the same way before the Docker run spends time on them.
// Each bundle runs in a child process under the mod runtime's limits (the standard prototypes frozen, the globals the runtime
// lacks removed, timer functions that refuse the call) against a recording stand-in for the three runtime modules. The child
// opens the list, fires the timer once, pins a card, focuses a card, reports the root's size and prints each stage as a tree;
// this script compares the trees of the two bundles and the facts each must hold.
// usage: node check.mjs <plain bundle> <effect bundle>
// Exits 0 when every check holds, 1 with the failed checks listed otherwise.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MISSING_GLOBALS = [
  "setImmediate",
  "clearImmediate",
  "structuredClone",
  "AbortController",
  "AbortSignal",
  "MessageChannel",
  "TextEncoder",
  "TextDecoder",
  "Event",
  "EventTarget",
  "CustomEvent",
  "Headers",
  "Request",
  "Response",
  "FormData",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "Intl",
  "BroadcastChannel",
  "navigator",
  "document",
  "self",
  "global",
  "WebAssembly",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "scheduler",
  "Worker",
];
const CARDS = 12;
const CHILD_SECONDS = 30;

// The runtime modules the bundles import, as one recording stand-in each. An element records its chain of calls; a handler
// (`on_click`, `on_size_change`) is kept so the check can call it as the host would.
const KIT = `
const record = (tag) => {
  const node = { tag, calls: [], kids: [], handlers: {} };
  const element = new Proxy(node, {
    get(target, name) {
      if (name === "node") return target;
      return (...args) => {
        if (name === "child") target.kids.push(args[0]);
        else if (name === "children") target.kids.push(...args[0]);
        else if (String(name).startsWith("on_")) target.handlers[name] = args[0];
        else target.calls.push([name, ...args]);
        return element;
      };
    },
  });
  return element;
};
export class View {}
export const div = () => record("div");
export const v_flex = () => record("v_flex");
export const h_flex = () => record("h_flex");
export const checking = () => false;
export const exec = async (_command, args) => { globalThis.__execLines.push(...args.slice(4)); return { code: 0, stdout: "", stderr: "" }; };
`;

/** The script a child runs: one bundle under the runtime's limits, driven through the whole list of stages. */
const CHILD = `
const [file, seconds, missingJson] = process.argv.slice(1);
const realTimeout = setTimeout;
for (const name of JSON.parse(missingJson)) delete globalThis[name];
for (const name of ["setTimeout", "setInterval"]) {
  globalThis[name] = () => { throw new Error(name + " is not available in the shell: use cx.timer.after(ms, callback)"); };
}
for (const prototype of [Object.prototype, Function.prototype, Array.prototype, String.prototype, Number.prototype]) Object.freeze(prototype);
globalThis.__execLines = [];
const wait = (ms) => new Promise((resolve) => realTimeout(resolve, ms));
const SETTLE_MS = 60;

const problems = [];
let notifies = 0;
const timers = [];
const secondSleeps = [];
const cx = {
  notify() { notifies += 1; },
  phase: () => "task",
  spawn(body) { void body(cx); return {}; },
  // A wait of a second or more is the loop's timer: it ends only when the check says a second has passed. A short one is the
  // log's flush, which really waits.
  sleep(ms) { return ms >= 1000 ? new Promise((resolve) => secondSleeps.push(resolve)) : wait(ms); },
  timer: { every(ms, handler) { timers.push(handler); return {}; }, after() { return {}; } },
};

const text = (child) => typeof child === "string" ? child : child.node ? flatten(child.node) : String(child);
const flatten = (node) => ({ tag: node.tag, calls: node.calls, kids: node.kids.map(text) });
const find = (node, id) => {
  if (node.calls.some((call) => call[0] === "id" && call[1] === id)) return node;
  for (const kid of node.kids) {
    if (typeof kid !== "string") {
      const found = find(kid.node, id);
      if (found) return found;
    }
  }
  return null;
};
const flat = (node) => JSON.stringify(flatten(node));

let View;
try {
  View = (await import(file)).default;
} catch (error) {
  process.stdout.write(JSON.stringify({ loaded: false, error: String(error && error.message ? error.message : error) }) + "\\n");
  process.exit(0);
}
const view = new View();
view.init(undefined, cx);
await wait(SETTLE_MS);
const stages = {};
const draw = () => view.render(cx).node;
const secondsOf = (root) => {
  const card = find(root, "card-agent-3");
  const line = JSON.stringify(flatten(card));
  const found = /working \\u00b7 (\\d+)s/.exec(line);
  return found ? Number(found[1]) : null;
};

let root = draw();
stages.opened = flat(root);
const secondsAtOpen = secondsOf(root);

// One period of the timer: the view's own timer fires once, or the clock's wait of a second ends once.
const notifiesBefore = notifies;
if (timers.length > 0) {
  for (const handler of timers) handler(cx);
} else {
  const ended = secondSleeps.splice(0);
  for (const resolve of ended) resolve();
}
await wait(SETTLE_MS);
root = draw();
stages.ticked = flat(root);
const secondsAfterTick = secondsOf(root);
const redrawsForTick = notifies - notifiesBefore;

const click = async (id) => {
  const element = find(root, id);
  if (!element || !element.handlers.on_click) { problems.push("no clickable element " + id); return; }
  const before = notifies;
  element.handlers.on_click({ click_count: 1, modifiers: {} }, cx);
  await wait(SETTLE_MS);
  root = draw();
  return notifies - before;
};
const pinRedraws = await click("card-agent-5-pin");
stages.pinned = flat(root);
await click("card-agent-5-pin");
stages.unpinned = flat(root);
const focusRedraws = await click("card-agent-7-focus");
stages.focused = flat(root);

if (root.handlers.on_size_change) root.handlers.on_size_change({ width: 300, height: 600 }, cx);
await wait(SETTLE_MS * 4);
process.stdout.write(JSON.stringify({
  loaded: true,
  stages,
  secondsAtOpen,
  secondsAfterTick,
  redrawsForTick,
  pinRedraws,
  focusRedraws,
  problems,
  records: globalThis.__execLines.map((line) => { try { return JSON.parse(line); } catch { return { what: "unparsed", line }; } }),
}) + "\\n");
process.exit(0);
`;

/** Runs one bundle in a child; its result, or a failure that names why it gave none. */
function runChild(file) {
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      CHILD,
      pathToFileURL(file).href,
      String(CHILD_SECONDS),
      JSON.stringify(MISSING_GLOBALS),
    ],
    { encoding: "utf8", timeout: (CHILD_SECONDS + 30) * 1000, maxBuffer: 16 * 1024 * 1024 },
  );
  const line = (child.stdout ?? "").trim().split("\n").pop() ?? "";
  try {
    return JSON.parse(line);
  } catch {
    return { loaded: false, error: `no result (exit ${child.status}): ${(child.stderr ?? "").trim().slice(0, 600)}` };
  }
}

/** The text of every string in a stage's tree, in order. */
function texts(stage) {
  return [...stage.matchAll(/"([^"\\]*)"/g)].map((match) => match[1]);
}

/** The failed checks of one bundle's result; none when it holds. */
function failuresOf(name, result) {
  if (!result.loaded) return [`${name}: the bundle did not load: ${result.error}`];
  const failed = [];
  const expect = (what, ok, detail) => {
    if (!ok) failed.push(`${name}: ${what}${detail ? ` (${detail})` : ""}`);
  };
  const opened = result.stages.opened;
  expect(
    `the list draws ${CARDS} cards`,
    (opened.match(/"card-agent-\d+"/g) ?? []).length === CARDS,
    `${(opened.match(/"card-agent-\d+"/g) ?? []).length} cards`,
  );
  expect(
    "every card has a Focus and a Pin action",
    (opened.match(/"Focus"/g) ?? []).length === CARDS && (opened.match(/"Pin"/g) ?? []).length === CARDS,
  );
  expect(
    "the stored pin shows on its card",
    texts(opened).some((line) => line.includes("pinned")),
  );
  expect("the timer starts at zero seconds", result.secondsAtOpen === 0, `shows ${result.secondsAtOpen}`);
  expect("one period of the timer adds one second", result.secondsAfterTick === 1, `shows ${result.secondsAfterTick}`);
  expect("the tick asks for a redraw", result.redrawsForTick >= 1, `${result.redrawsForTick} redraws`);
  expect(
    "the tick changes only the working card's status line",
    differing(result.stages.opened, result.stages.ticked) === 1,
    `${differing(result.stages.opened, result.stages.ticked)} texts differ`,
  );
  expect(
    "a pin changes only that card's status line",
    differing(result.stages.ticked, result.stages.pinned) === 1,
    `${differing(result.stages.ticked, result.stages.pinned)} texts differ`,
  );
  expect("pinning twice puts the card back", result.stages.unpinned === result.stages.ticked);
  expect("a pin asks for one redraw", result.pinRedraws === 1, `${result.pinRedraws} redraws`);
  expect(
    "a focus shows once the port has answered",
    texts(result.stages.focused).some((line) => line.includes("focused")),
  );
  expect("a focus asks for a redraw", result.focusRedraws >= 1, `${result.focusRedraws} redraws`);
  const what = result.records.map((record) => record.what);
  for (const record of ["init", "first-render", "first-layout"])
    expect(`the log holds a ${record} record`, what.includes(record), `holds ${what.join(", ")}`);
  expect(
    "the log's records carry the bundle's variant",
    result.records.every((record) => record.variant === name),
  );
  for (const problem of result.problems) failed.push(`${name}: ${problem}`);
  return failed;
}

/** How many text lines differ between two stages of a list that keeps its shape. */
function differing(before, after) {
  const left = texts(before);
  const right = texts(after);
  if (left.length !== right.length) return Number.POSITIVE_INFINITY;
  return left.filter((line, index) => line !== right[index]).length;
}

const [plainFile, effectFile] = process.argv.slice(2);
if (plainFile === undefined || effectFile === undefined || process.argv.length !== 4) {
  process.stderr.write("usage: node check.mjs <plain bundle> <effect bundle>\n");
  process.exit(2);
}
const work = join(dirname(resolve(plainFile)), "..", "check");
rmSync(work, { recursive: true, force: true });
for (const name of ["gpui-kit", "gpui-base", "herdr"]) {
  mkdirSync(join(work, "node_modules", name), { recursive: true });
  writeFileSync(
    join(work, "node_modules", name, "package.json"),
    JSON.stringify({ name, type: "module", exports: "./index.js" }),
  );
  writeFileSync(
    join(work, "node_modules", name, "index.js"),
    name === "gpui-base"
      ? 'export { v_flex, h_flex } from "gpui-kit";'
      : name === "herdr"
        ? 'export { checking, exec } from "gpui-kit";'
        : KIT,
  );
}
writeFileSync(join(work, "package.json"), JSON.stringify({ type: "module" }));
cpSync(resolve(plainFile), join(work, "plain.js"));
cpSync(resolve(effectFile), join(work, "effect.js"));
const results = { plain: runChild(join(work, "plain.js")), effect: runChild(join(work, "effect.js")) };
const failed = [...failuresOf("plain", results.plain), ...failuresOf("effect", results.effect)];
if (results.plain.loaded && results.effect.loaded) {
  for (const stage of Object.keys(results.plain.stages)) {
    if (results.plain.stages[stage] !== results.effect.stages[stage])
      failed.push(`the two loops draw a different tree at the stage "${stage}"`);
  }
}
if (failed.length > 0) {
  process.stdout.write(`check: failed\n${failed.map((line) => `  ${line}`).join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(
  `check: both bundles load under frozen prototypes with no timer function, draw ${CARDS} cards and the same tree at each of ${Object.keys(results.plain.stages).length} stages, and redraw after a tick (plain ${results.plain.redrawsForTick}, effect ${results.effect.redrawsForTick}), a pin (plain ${results.plain.pinRedraws}, effect ${results.effect.pinRedraws}) and a focus (plain ${results.plain.focusRedraws}, effect ${results.effect.focusRedraws})\n`,
);
