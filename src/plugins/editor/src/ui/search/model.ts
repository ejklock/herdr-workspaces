// The search's model, the messages that change it and the commands it asks for. Pure: no Herdr, no kit.
import type { FileToShow } from "#kernel/diff-pane.ts";
import type { ReplaceQuery } from "#kernel/view-targets.ts";
import {
  RowsCache,
  type PanelRow,
  type ReplacePreview,
  type ResultCounts,
  type SearchInputs,
  type SearchRequest,
  type Shown,
} from "#search/panel.ts";
import type { FileToReplace, ResolvedTargets } from "#search/replace-run.ts";
import type { SearchOutcome } from "#search/run.ts";

/** The app's named theme colors, as Herdr gives them. */
export type Theme = Record<string, string>;

/** How long after the last change the search starts, so a burst of keystrokes costs one search, in milliseconds. */
export const DEBOUNCE_MS = 300;

/** The folder a search runs in and the machine it is on; none for this one. */
export type Place = { readonly root: string; readonly on: string | null };

/** The four text fields of the panel. */
export type FieldName = "query" | "replace" | "include" | "exclude";

/** The switches that change what a search matches. */
export type OptionName = "matchCase" | "wholeWord" | "regex";

/** The question asked before a replace across all results: `counts` and `targets` fill in once the files are resolved. */
export type Confirm = {
  /** Names the question, so an answer to an earlier one is ignored. */
  readonly id: number;
  readonly counts: ResultCounts | undefined;
  readonly targets: ResolvedTargets | undefined;
};

/** What the panel shows and where it stands; a message that changes nothing gives back the same object. */
export type SearchModel = {
  readonly query: string;
  readonly replace: string;
  readonly include: string;
  readonly exclude: string;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly regex: boolean;
  /** The field that has the keyboard; none while no field of the panel has it. */
  readonly focused: FieldName | undefined;
  readonly replaceOpen: boolean;
  readonly preserveCase: boolean;
  /** The focused space's folder and machine, none when it has no folder. */
  readonly place: Place | undefined;
  readonly theme: Theme;
  /** What the search came to so far, or nothing before a search or after the query was emptied. */
  readonly outcome: Shown | undefined;
  /** The summary line of `outcome`, worked out once for each outcome. */
  readonly summary: string | undefined;
  /** The folder and machine the outcome was searched in, which a click opens or replaces files from. */
  readonly searched: Place | undefined;
  /** The query that produced the outcome, kept stable across edits made while the next search waits. */
  readonly searchedQuery: ReplaceQuery | undefined;
  /** Where the search that runs now looks, and for what: it becomes `searched` once its first answer arrives. */
  readonly attempt: { readonly place: Place; readonly query: ReplaceQuery } | undefined;
  readonly collapsed: ReadonlySet<string>;
  readonly selectedKey: string | undefined;
  readonly confirm: Confirm | undefined;
  /** The number the next question takes. */
  readonly confirmCount: number;
  readonly replacing: boolean;
  /** What stands in place of the summary: a replace's result, or why something failed. */
  readonly note: string | undefined;
  /** Whether a search is running: its answers keep coming until it ends. */
  readonly searching: boolean;
  /** The number of the newest search; an answer for another number is ignored. */
  readonly generation: number;
  /** The number of the last change to the fields, so a quiet signal for an earlier one is ignored. */
  readonly typing: number;
  /** Whether a search waits for the quiet after a change. */
  readonly waiting: boolean;
  /**
   * The rows of the results, kept between messages. It is a memo: for the same outcome, folder and folds it gives the same rows
   * whatever it was asked before, so a model that holds it is as good as one that works the rows out again.
   */
  readonly rows: RowsCache;
};

/** A request of the host that the program makes by name. */
export type StartSearchCommand = {
  readonly type: "startSearch";
  readonly generation: number;
  readonly place: Place;
  readonly request: SearchRequest;
};
export type PollSearchCommand = { readonly type: "pollSearch"; readonly generation: number };
export type OpenMatchCommand = { readonly type: "openMatch"; readonly target: FileToShow };
export type ResolveCountsCommand = {
  readonly type: "resolveCounts";
  readonly id: number;
  readonly targets: readonly FileToReplace[];
  readonly on: string | null;
};
export type ReplaceCommand = {
  readonly type: "replace";
  readonly targets: readonly FileToReplace[];
  readonly resolved: ResolvedTargets | undefined;
  readonly query: ReplaceQuery;
  readonly replace: string;
  readonly preserveCase: boolean;
  readonly place: Place;
};

/** What the program asks the host to do, after the screen is drawn. */
export type SearchCommand =
  | StartSearchCommand
  | PollSearchCommand
  | { readonly type: "stopSearch" }
  | OpenMatchCommand
  | ResolveCountsCommand
  | ReplaceCommand;

/** What reaches the program: what Herdr holds, what a command answered, and what the person did. */
export type SearchMsg =
  | { readonly type: "placeRead"; readonly place: Place | undefined }
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "fieldChanged"; readonly field: FieldName; readonly text: string }
  | { readonly type: "fieldSubmitted"; readonly field: FieldName }
  | { readonly type: "fieldFocused"; readonly field: FieldName; readonly on: boolean }
  | { readonly type: "optionToggled"; readonly option: OptionName; readonly on: boolean }
  | { readonly type: "preserveCaseToggled"; readonly on: boolean }
  | { readonly type: "replaceToggled"; readonly open: boolean }
  | { readonly type: "quietElapsed"; readonly ticket: number }
  | { readonly type: "pollTicked" }
  | { readonly type: "searchHeard"; readonly generation: number; readonly outcome: SearchOutcome }
  | { readonly type: "rowClicked"; readonly key: string }
  | { readonly type: "rowSecondaryClicked"; readonly key: string }
  | { readonly type: "matchOpened"; readonly failure: string | undefined }
  | { readonly type: "replaceAllAsked" }
  | { readonly type: "replaceMatchAsked" }
  | { readonly type: "replaceFileAsked" }
  | { readonly type: "replaceConfirmed" }
  | { readonly type: "replaceCancelled" }
  | {
      readonly type: "countsResolved";
      readonly id: number;
      readonly counts: ResultCounts;
      readonly targets: ResolvedTargets;
    }
  | { readonly type: "replaceFinished"; readonly note: string; readonly done: boolean }
  | { readonly type: "commandFailed"; readonly command: SearchCommand; readonly error: unknown };

/**
 * The model before anything was typed: no folder known, no theme read, nothing searched. Its rows' memo is made here, so two
 * panels never share one.
 */
const start = (): SearchModel => ({
  query: "",
  replace: "",
  include: "",
  exclude: "",
  matchCase: false,
  wholeWord: false,
  regex: false,
  replaceOpen: false,
  preserveCase: false,
  place: undefined,
  theme: {},
  outcome: undefined,
  summary: undefined,
  searched: undefined,
  searchedQuery: undefined,
  attempt: undefined,
  collapsed: new Set(),
  selectedKey: undefined,
  confirm: undefined,
  confirmCount: 0,
  replacing: false,
  note: undefined,
  searching: false,
  generation: 0,
  typing: 0,
  waiting: false,
  focused: undefined,
  rows: new RowsCache(),
});

/**
 * The model the panel starts from.
 *
 * @param {unknown} _props - What the host gave the view; the folder and the theme are read from Herdr by readings.
 * @returns {readonly [SearchModel, readonly SearchCommand[]]} The starting model and no commands.
 */
export function init(_props: unknown): readonly [SearchModel, readonly SearchCommand[]] {
  return [start(), []];
}

/**
 * What the panel's fields and toggles hold, as the search's request is worked out from them.
 *
 * @param {SearchModel} model - The panel.
 * @returns {SearchInputs} The pattern, the three switches and the two glob fields.
 */
export function inputsOf(model: SearchModel): SearchInputs {
  return {
    pattern: model.query,
    matchCase: model.matchCase,
    wholeWord: model.wholeWord,
    regex: model.regex,
    include: model.include,
    exclude: model.exclude,
  };
}

/**
 * The rows of the results as the panel draws them now, from the model's memo.
 *
 * @param {SearchModel} model - The panel.
 * @returns {PanelRow[]} The rows in display order.
 */
export function rowsOf(model: SearchModel): PanelRow[] {
  return model.rows.rows(model.outcome, model.searched?.root ?? "", model.collapsed);
}

/**
 * What a click on a match shows when replace is open: the match as it would look replaced.
 *
 * @param {SearchModel} model - The panel.
 * @returns {ReplacePreview | undefined} The query, replacement and case rule, or nothing while replace is closed or nothing was searched.
 */
export function replacePreviewOf(model: SearchModel): ReplacePreview | undefined {
  if (!model.replaceOpen || model.searchedQuery === undefined) return undefined;
  return { query: model.searchedQuery, replace: model.replace, preserveCase: model.preserveCase };
}
