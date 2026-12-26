// The search's `update`: what each message does to the model and which commands it asks for. Pure.
import { planOf, replaceQueryOf, requestOf, summaryOf, toggled, type ResultCounts, type Shown } from "#search/panel.ts";
import type { FileToReplace, ResolvedTargets } from "#search/replace-run.ts";
import { isRunning, type SearchOutcome } from "#search/run.ts";
import {
  inputsOf,
  replacePreviewOf,
  rowsOf,
  type FieldName,
  type OptionName,
  type Place,
  type SearchCommand,
  type SearchModel,
  type SearchMsg,
} from "./model.ts";

/** A model and the commands that go with it. */
type Step = readonly [SearchModel, readonly SearchCommand[]];

const unchanged = (model: SearchModel): Step => [model, []];

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Shows `shown` in place of the results and stops any search still running: the next generation makes whatever the stopped
 * search still says stale.
 */
function settle(model: SearchModel, shown: Shown | undefined, note?: string): Step {
  return [
    {
      ...model,
      generation: model.generation + 1,
      outcome: shown,
      summary: summaryOf(shown),
      searched: undefined,
      searchedQuery: undefined,
      attempt: undefined,
      searching: false,
      waiting: false,
      note,
      confirm: undefined,
      selectedKey: undefined,
    },
    [{ type: "stopSearch" }],
  ];
}

/**
 * Searches for the current fields in the focused space's folder; the search before it is stopped by the adapter that starts the
 * next one, and what it still says is dropped by its generation.
 */
function search(model: SearchModel, preservedNote?: string): Step {
  const base = { ...model, confirm: undefined, selectedKey: undefined, waiting: false };
  const inputs = inputsOf(model);
  const plan = planOf(inputs, model.place?.root);
  if (plan.kind === "clear") return settle(base, undefined, preservedNote);
  if (plan.kind === "no-folder" || model.place === undefined) return settle(base, { kind: "no-folder" }, preservedNote);
  const generation = model.generation + 1;
  return [
    {
      ...base,
      generation,
      attempt: { place: model.place, query: replaceQueryOf(inputs) },
      searching: true,
      note: preservedNote,
    },
    [{ type: "startSearch", generation, place: model.place, request: plan.request }],
  ];
}

/** What a change to a field or a switch does: an empty query clears at once, any other waits for the quiet. */
function changed(model: SearchModel): Step {
  const next = { ...model, confirm: undefined, selectedKey: undefined, typing: model.typing + 1 };
  const plan = planOf(inputsOf(model), model.place?.root);
  if (plan.kind === "clear") return settle(next, undefined);
  if (plan.kind === "no-folder") return settle(next, { kind: "no-folder" });
  return [{ ...next, waiting: true }, []];
}

/** What Enter in a field does: the same as a change, but a search starts at once. */
function submitted(model: SearchModel): Step {
  const [next, commands] = changed(model);
  return next.waiting ? search(next) : [next, commands];
}

function withField(model: SearchModel, field: Exclude<FieldName, "replace">, text: string): SearchModel {
  if (field === "query") return { ...model, query: text };
  return field === "include" ? { ...model, include: text } : { ...model, exclude: text };
}

function withOption(model: SearchModel, option: OptionName, on: boolean): SearchModel {
  if (option === "matchCase") return { ...model, matchCase: on };
  return option === "wholeWord" ? { ...model, wholeWord: on } : { ...model, regex: on };
}

/** What a change to a field does. */
function fieldChanged(model: SearchModel, field: FieldName, text: string): Step {
  if (field === "replace") return [{ ...model, replace: text, confirm: undefined, note: undefined }, []];
  return changed(withField(model, field, text));
}

const samePlace = (a: Place | undefined, b: Place | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The focused space changed folder: the query typed is searched there at once. */
function placeRead(model: SearchModel, place: Place | undefined): Step {
  if (samePlace(model.place, place)) return unchanged(model);
  const next = { ...model, place, confirm: undefined, selectedKey: undefined };
  return requestOf(inputsOf(next)) === undefined ? [next, []] : search(next);
}

/** What a search answered: shown when it is the newest search's and says something new; the end of the run stops the polling. */
function heard(model: SearchModel, generation: number, outcome: SearchOutcome): Step {
  if (generation !== model.generation || outcome === model.outcome) return unchanged(model);
  return [
    {
      ...model,
      outcome,
      summary: summaryOf(outcome),
      searched: model.attempt?.place ?? model.searched,
      searchedQuery: model.attempt?.query ?? model.searchedQuery,
      searching: isRunning(outcome),
      confirm: undefined,
    },
    [],
  ];
}

/** A click on a row: a file row folds, a match row asks the diff pane to show it. */
function clicked(model: SearchModel, key: string): Step {
  rowsOf(model);
  if (model.searched === undefined) return unchanged(model);
  const click = model.rows.click(key, model.searched, replacePreviewOf(model));
  if (click === undefined) return unchanged(model);
  if (click.kind === "toggle")
    return [{ ...model, selectedKey: key, collapsed: toggled(model.collapsed, click.path) }, []];
  return [{ ...model, selectedKey: key }, [{ type: "openMatch", target: click.target }]];
}

function secondaryClicked(model: SearchModel, key: string): Step {
  rowsOf(model);
  if (model.rows.rowKind(key) === undefined) return unchanged(model);
  return [{ ...model, selectedKey: key, replaceOpen: true }, []];
}

/** Starts a replace of `targets` in the place that was searched, unless one runs or nothing was searched. */
function startReplace(model: SearchModel, targets: readonly FileToReplace[], resolved?: ResolvedTargets): Step {
  const { searched, searchedQuery } = model;
  if (model.replacing || searched === undefined || searchedQuery === undefined || targets.length === 0)
    return unchanged(model);
  return [
    { ...model, replacing: true, confirm: undefined },
    [
      {
        type: "replace",
        targets,
        resolved,
        query: searchedQuery,
        replace: model.replace,
        preserveCase: model.preserveCase,
        place: searched,
      },
    ],
  ];
}

/** Replace All: asks the question, counting the files the replace would write, and replaces nothing yet. */
function replaceAllAsked(model: SearchModel): Step {
  rowsOf(model);
  if (!model.replaceOpen || model.replacing || model.rows.totals().occurrences === 0) return unchanged(model);
  const id = model.confirmCount + 1;
  return [
    { ...model, confirm: { id, counts: undefined, targets: undefined }, confirmCount: id, note: undefined },
    [{ type: "resolveCounts", id, targets: model.rows.allTargets(), on: model.searched?.on ?? null }],
  ];
}

function replaceConfirmed(model: SearchModel): Step {
  if (model.confirm?.counts === undefined) return unchanged(model);
  rowsOf(model);
  return startReplace(model, model.rows.allTargets(), model.confirm.targets);
}

function replaceSelection(model: SearchModel, targetOf: "matchTarget" | "fileTarget"): Step {
  rowsOf(model);
  const target = model.selectedKey === undefined ? undefined : model.rows[targetOf](model.selectedKey);
  return target === undefined ? unchanged(model) : startReplace(model, [target]);
}

function replaceFinished(model: SearchModel, note: string, done: boolean): Step {
  const next = { ...model, replacing: false };
  return done ? search(next, note) : [{ ...next, note }, []];
}

/** What the loop gives when a command's adapter threw: a search that failed is its outcome, the others unlock what they held. */
function failed(model: SearchModel, command: SearchCommand, error: unknown): Step {
  const message = messageOf(error);
  switch (command.type) {
    case "startSearch":
    case "pollSearch":
      return heard(model, command.generation, { kind: "error", message });
    case "resolveCounts":
      return model.confirm?.id === command.id
        ? [{ ...model, confirm: undefined, note: `Cannot count the files: ${message}` }, []]
        : unchanged(model);
    case "replace":
      return [{ ...model, replacing: false, note: `Replace failed: ${message}` }, []];
    case "stopSearch":
    case "openMatch":
      return unchanged(model);
    default: {
      const unreachable: never = command;
      return unreachable;
    }
  }
}

function matchOpened(model: SearchModel, failure: string | undefined): Step {
  const note = failure === undefined ? undefined : `Cannot open the file: ${failure}`;
  return note === model.note ? unchanged(model) : [{ ...model, note }, []];
}

function fieldSubmitted(model: SearchModel, field: FieldName): Step {
  return field === "replace" ? replaceAllAsked(model) : submitted(model);
}

function quietElapsed(model: SearchModel, ticket: number): Step {
  return ticket === model.typing && model.waiting ? search(model) : unchanged(model);
}

/** A tick of the poll clock: the running search is read again, and the model is the same, so nothing is drawn. */
function pollTicked(model: SearchModel): Step {
  return model.searching ? [model, [{ type: "pollSearch", generation: model.generation }]] : unchanged(model);
}

function replaceCancelled(model: SearchModel): Step {
  return model.confirm === undefined ? unchanged(model) : [{ ...model, confirm: undefined }, []];
}

function countsResolved(model: SearchModel, id: number, counts: ResultCounts, targets: ResolvedTargets): Step {
  return model.confirm?.id === id
    ? [{ ...model, confirm: { ...model.confirm, counts, targets } }, []]
    : unchanged(model);
}

/** The keyboard came to a field or left it. One field's leaving is heard after the next one took the keyboard, so it clears only itself. */
function fieldFocused(model: SearchModel, field: FieldName, on: boolean): Step {
  if ((model.focused === field) === on) return unchanged(model);
  return [{ ...model, focused: on ? field : undefined }, []];
}

/** What each message does, by its type. */
type Handlers = {
  readonly [Type in SearchMsg["type"]]: (model: SearchModel, msg: Extract<SearchMsg, { type: Type }>) => Step;
};

const HANDLERS: Handlers = {
  placeRead: (model, msg) => placeRead(model, msg.place),
  themeRead: (model, msg) => [{ ...model, theme: msg.theme }, []],
  fieldChanged: (model, msg) => fieldChanged(model, msg.field, msg.text),
  fieldSubmitted: (model, msg) => fieldSubmitted(model, msg.field),
  fieldFocused: (model, msg) => fieldFocused(model, msg.field, msg.on),
  optionToggled: (model, msg) => changed(withOption(model, msg.option, msg.on)),
  preserveCaseToggled: (model, msg) => [{ ...model, preserveCase: msg.on, confirm: undefined }, []],
  replaceToggled: (model, msg) => [
    { ...model, replaceOpen: msg.open, confirm: msg.open ? model.confirm : undefined },
    [],
  ],
  quietElapsed: (model, msg) => quietElapsed(model, msg.ticket),
  pollTicked: (model) => pollTicked(model),
  searchHeard: (model, msg) => heard(model, msg.generation, msg.outcome),
  rowClicked: (model, msg) => clicked(model, msg.key),
  rowSecondaryClicked: (model, msg) => secondaryClicked(model, msg.key),
  matchOpened: (model, msg) => matchOpened(model, msg.failure),
  replaceAllAsked: (model) => replaceAllAsked(model),
  replaceMatchAsked: (model) => replaceSelection(model, "matchTarget"),
  replaceFileAsked: (model) => replaceSelection(model, "fileTarget"),
  replaceConfirmed: (model) => replaceConfirmed(model),
  replaceCancelled: (model) => replaceCancelled(model),
  countsResolved: (model, msg) => countsResolved(model, msg.id, msg.counts, msg.targets),
  replaceFinished: (model, msg) => replaceFinished(model, msg.note, msg.done),
  commandFailed: (model, msg) => failed(model, msg.command, msg.error),
};

/**
 * The model after one message and the commands it asks for.
 *
 * @param {SearchModel} model - The model before the message.
 * @param {SearchMsg} msg - What reached the program.
 * @returns {readonly [SearchModel, readonly SearchCommand[]]} The model after it and the commands to run once the screen is drawn.
 */
export function update(model: SearchModel, msg: SearchMsg): Step {
  // The table pairs each message type with its own message; the lookup by a union's type cannot show TypeScript that pairing.
  const handle = HANDLERS[msg.type] as (model: SearchModel, msg: SearchMsg) => Step;
  return handle(model, msg);
}
