// What a message does to the diff pane's model, and the commands it asks for. Pure: no Herdr, no kit.
import type { Row } from "#changes/diff.ts";
import { clampCursor, editorTarget, step, stops, type EditorTarget } from "#changes/nav.ts";
import {
  differsFrom,
  displayRows,
  reloadsOnTick,
  shownIndexOf,
  type DisplayRow,
  type View as DiffView,
  type ViewTarget,
} from "#changes/rows.ts";
import {
  CONTEXT,
  NO_TOKENS,
  colourTexts,
  tokensKey,
  type DiffPaneCommand,
  type DiffPaneModel,
  type DiffPaneMsg,
  type Placement,
  type RunCommand,
  type Tokens,
} from "./model.ts";

type Step = readonly [DiffPaneModel, readonly DiffPaneCommand[]];
type Loaded = Extract<DiffPaneMsg, { type: "loaded" }>;

/** The step that changes nothing: the same model object asks for no redraw. */
const stay = (model: DiffPaneModel): Step => [model, []];

/** The rows as drawn: a file shown at a line is drawn whole, a diff with its unchanged runs folded. */
function foldedRows(
  target: ViewTarget | undefined,
  rows: readonly Row[],
  expanded: ReadonlySet<number>,
): readonly DisplayRow[] {
  return target?.kind === "at" ? [...rows] : displayRows(rows, CONTEXT, expanded);
}

/**
 * Asks for the file to be read, as the newest load: every older answer is ignored from now on.
 *
 * @param {DiffPaneModel} model - The pane's model.
 * @param {ViewTarget} target - The file to read.
 * @returns {Step} The model waiting for the answer, and the command that asks for it.
 */
function startLoad(model: DiffPaneModel, target: ViewTarget): Step {
  const generation = model.generation + 1;
  return [{ ...model, generation, loading: true, owed: false }, [{ type: "loadView", target, generation }]];
}

/**
 * The target Herdr holds: a file that is not the one shown starts afresh, with its fold, cursor, notice and marks reset.
 *
 * @param {DiffPaneModel} model - The pane's model.
 * @param {ViewTarget | undefined} next - The target the shared slot and the props name.
 * @returns {Step} The model, the same object for the file already shown, and the load.
 */
function targetRead(model: DiffPaneModel, next: ViewTarget | undefined): Step {
  if (next === undefined || !differsFrom(next, model.target)) return stay(model);
  return startLoad(
    {
      ...model,
      target: next,
      expanded: new Set(),
      cursor: undefined,
      notice: undefined,
      deleted: false,
      marks: new Map(),
      centerPending: next.kind === "at" || next.kind === "replace",
      lostWatch: undefined,
    },
    next,
  );
}

/** What a load that found no rows to show leaves: the message alone, with nothing of the file before it. */
function showMessage(model: DiffPaneModel, view: Extract<DiffView, { kind: "message" }>): Step {
  return stay({
    ...model,
    loading: false,
    deleted: view.deleted === true,
    rows: [],
    shown: [],
    marks: new Map(),
    tokens: NO_TOKENS,
    tokensOf: undefined,
    message: view.text,
    cursor: undefined,
  });
}

/**
 * Puts the cursor on the change a file shown at a line or a replace preview asks to centre on, and asks for one scroll to its
 * row. A centre already scrolled to, or an answer that names none, leaves the model as it is.
 *
 * @param {DiffPaneModel} model - The model with the new rows.
 * @param {number | undefined} center - The row of the rows the answer centres on.
 * @returns {Step} The model, no longer waiting to centre once the scroll is asked.
 */
function centre(model: DiffPaneModel, center: number | undefined): Step {
  if (!model.centerPending || center === undefined) return stay(model);
  const row = model.target ? shownIndexOf(model.target, model.rows, CONTEXT, model.expanded, center) : center;
  const stop = stops(model.shown).indexOf(row);
  return [{ ...model, cursor: stop === -1 ? model.cursor : stop, centerPending: false }, [{ type: "scrollTo", row }]];
}

/**
 * Sets the colours of the answer at once when they were already computed; otherwise the file keeps the colours it had (a
 * line whose text changed is drawn plain), a different file starts plain, and a pass is asked to compute them.
 */
function colours(model: DiffPaneModel, generation: number, cached: Tokens | undefined): Step {
  const key = tokensKey(model.target);
  if (cached !== undefined) return stay({ ...model, tokens: cached, tokensOf: key });
  const text = colourTexts(model.target, model.rows);
  return [
    { ...model, tokens: model.tokensOf === key ? model.tokens : NO_TOKENS, tokensOf: key },
    [{ type: "colourLines", generation, path: model.target?.path ?? "", old: text.old, new: text.new }],
  ];
}

/** Applies the commands of a later step to the model that step ends with. */
function then(first: Step, next: (model: DiffPaneModel) => Step): Step {
  const [model, commands] = next(first[0]);
  return [model, [...first[1], ...commands]];
}

/**
 * Applies the answer of the newest load: rows with the fold, the marks and the cursor kept inside the stops that remain, the
 * centring and the colours; a message in place of the rows. An answer of an older load changes nothing.
 *
 * @param {DiffPaneModel} model - The pane's model.
 * @param {Loaded} msg - The answer and the number of the load it belongs to.
 * @returns {Step} The model and the commands the rows ask for.
 */
function loaded(model: DiffPaneModel, msg: Loaded): Step {
  if (msg.generation !== model.generation) return stay(model);
  const { view } = msg;
  if (view.kind === "message") return showMessage(model, view);
  const shown = foldedRows(model.target, view.rows, model.expanded);
  const withRows: DiffPaneModel = {
    ...model,
    loading: false,
    deleted: view.deleted === true,
    rows: view.rows,
    shown,
    marks: new Map((view.marks ?? []).map((mark) => [mark.row, mark])),
    message: view.rows.length === 0 ? "Empty file" : undefined,
    cursor: clampCursor(model.cursor, stops(shown).length),
  };
  return then(centre(withRows, view.center), (centred) => colours(centred, msg.generation, msg.cached));
}

/**
 * Puts the cursor on a stop and asks for the list to scroll to its row, centred.
 *
 * @param {DiffPaneModel} model - The pane's model.
 * @param {number} cursor - The stop, as an index among the stops.
 * @returns {Step} The model, the same object when no such stop exists, and the scroll.
 */
function goTo(model: DiffPaneModel, cursor: number): Step {
  const row = stops(model.shown)[cursor];
  return row === undefined ? stay(model) : [{ ...model, cursor }, [{ type: "scrollTo", row }]];
}

/** One stop on from the cursor, never past the first or the last; nothing for a file with no stop. */
function stepped(model: DiffPaneModel, direction: "previous" | "next"): Step {
  const cursor = step(model.cursor, stops(model.shown).length, direction);
  return cursor === undefined || cursor === model.cursor ? stay(model) : goTo(model, cursor);
}

/** Unfolds the hidden run a list key names; a key that names no run that is still hidden changes nothing. */
function rowToggled(model: DiffPaneModel, key: string): Step {
  const id = key.startsWith("hidden:") ? Number(key.slice("hidden:".length)) : Number.NaN;
  if (!model.shown.some((row) => row.kind === "hidden" && row.id === id)) return stay(model);
  const expanded = new Set(model.expanded).add(id);
  return stay({ ...model, expanded, shown: foldedRows(model.target, model.rows, expanded) });
}

/** The command that opens the file where `editorTarget` says: focus the pane that shows it, split the focused pane, or a new tab. */
function openCommand(where: EditorTarget, open: { path: string; on: string | null }): RunCommand {
  if (where.kind === "focus") return { type: "run", name: "pane.focus", args: { pane: where.pane } };
  if (where.kind === "split") {
    return {
      type: "run",
      name: "pane.split",
      args: { direction: "right", pane: where.pane, mod: "editor", props: open },
    };
  }
  return { type: "run", name: "tab.new", args: { mod: "editor", props: open } };
}

/**
 * Where the file opens in the editor, once the host said where the focus and the panes are. Nothing opens without a file shown
 * or a focus; an earlier notice is cleared as the command is asked, and a failed command sets it again.
 *
 * @param {DiffPaneModel} model - The pane's model.
 * @param {Placement} placement - The focus, the panes and the files the editor panes claim.
 * @returns {Step} The model without a notice, and the command to open the file.
 */
function placed(model: DiffPaneModel, placement: Placement): Step {
  const { target } = model;
  if (target === undefined) return stay(model);
  const path = `${target.root}/${target.path}`;
  const where = editorTarget({
    panes: placement.panes,
    claims: placement.claims,
    focused: placement.focused ?? null,
    path,
    on: target.on,
  });
  if (where === undefined) return stay(model);
  return [{ ...model, notice: undefined }, [openCommand(where, { path, on: target.on })]];
}

/** A command that failed: a failed run is the notice; a failed load is no longer loading, unless a newer load has begun. */
function commandFailed(model: DiffPaneModel, msg: Extract<DiffPaneMsg, { type: "commandFailed" }>): Step {
  const { command } = msg;
  if (command.type === "run") return stay({ ...model, notice: String(msg.error) });
  return command.generation === model.generation ? stay({ ...model, loading: false }) : stay(model);
}

/** Reads the file again, for the 10 s tick only when a file on another machine is shown and no load is running. */
function reload(model: DiffPaneModel, allowed: (target: ViewTarget) => boolean): Step {
  const { target } = model;
  return target === undefined || !allowed(target) ? stay(model) : startLoad(model, target);
}

/** Notes that a read is owed: nobody sees the pane while the window is not on screen, so nothing is read then. */
const owe = (model: DiffPaneModel): Step =>
  stay(model.owed || model.target === undefined ? model : { ...model, owed: true });

type Msg<T extends DiffPaneMsg["type"]> = Extract<DiffPaneMsg, { type: T }>;

/** What each kind of message does: one handler for each, so a message the pane gains cannot be left unhandled. */
const HANDLERS: { readonly [T in DiffPaneMsg["type"]]: (model: DiffPaneModel, msg: Msg<T>) => Step } = {
  targetRead: (model, msg) => targetRead(model, msg.target),
  wrapRead: (model, msg) => changed(model, "wrap", msg.wrap),
  themeRead: (model, msg) => stay({ ...model, theme: msg.theme }),
  fontRead: (model, msg) => changed(model, "font", msg.font),
  loaded,
  coloured: (model, msg) =>
    msg.generation === model.generation ? stay({ ...model, tokens: msg.tokens }) : stay(model),
  reloadTicked: (model, { shown }) =>
    shown ? reload(model, (target) => reloadsOnTick(target, model.loading)) : owe(model),
  folderChanged: (model, { shown }) => (shown ? reload(model, () => true) : owe(model)),
  shownRead: (model, { shown }) => (shown && model.owed ? reload(model, () => true) : stay(model)),
  watchLost: (model, msg) => stay({ ...model, lostWatch: msg.root }),
  stepped: (model, msg) => stepped(model, msg.direction),
  stopChosen: (model, msg) => goTo(model, msg.stop),
  rowToggled: (model, msg) => rowToggled(model, msg.key),
  resized: (model, msg) => changed(model, "bodyHeight", msg.height),
  wrapToggled: (model) => [model, [{ type: "writeWrap", wrap: !model.wrap }]],
  openRequested: (model) => (model.target === undefined ? stay(model) : [model, [{ type: "readPlacement" }]]),
  placementRead: placed,
  commandFailed,
};

/** The model with one field set to what Herdr or the host now says; the same object when it already held it. */
function changed<Field extends "wrap" | "font" | "bodyHeight">(
  model: DiffPaneModel,
  field: Field,
  value: DiffPaneModel[Field],
): Step {
  return model[field] === value ? stay(model) : stay({ ...model, [field]: value });
}

/**
 * The model after one message and the commands it asks for.
 *
 * @param {DiffPaneModel} model - The pane's model.
 * @param {DiffPaneMsg} msg - The message.
 * @returns {readonly [DiffPaneModel, readonly DiffPaneCommand[]]} The model, the same object when nothing changed, and the commands.
 */
export function update(model: DiffPaneModel, msg: DiffPaneMsg): Step {
  // The table pairs each kind of message with its own handler; the lookup by a union of kinds cannot show TypeScript that pairing.
  const handler = HANDLERS[msg.type] as (model: DiffPaneModel, msg: DiffPaneMsg) => Step;
  return handler(model, msg);
}
