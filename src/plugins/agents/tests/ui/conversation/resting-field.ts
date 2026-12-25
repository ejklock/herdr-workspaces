// The composer's field for a test that has none: its source starts and says nothing, its reading asks for nothing, what the
// completion menu follows is nothing, and the adapters of its commands are there over a field and a store nothing calls,
// as are those of a chat that shows no picture, of a chat with no scroll area and of an app that never answers.
import type { Adapters, Program, SourceSub } from "@herdr-ade/view-program";
import type { Composer } from "#ui/composer/store.ts";
import {
  fieldAdapters,
  FIELD_SOURCE,
  historyAdapters,
  listAdapters,
  menuAdapters,
  type EnterTarget,
} from "#adapters/composer.ts";
import { appAdapters } from "#adapters/app.ts";
import { paneAdapters } from "#adapters/own-pane.ts";
import { linkImages, type ImageDeps } from "#adapters/images.ts";
import { requestAdapters, type OwnField } from "#adapters/request.ts";
import { scrollAdapters } from "#adapters/scroll.ts";
import { subAgentAdapters, type SubAgentDeps } from "#adapters/sub-agent.ts";
import type { Glance } from "#chat-view/look-pace.ts";
import type { RequestDesk } from "#chat-view/requests.ts";
import type { ComposerField } from "#ui/composer/field.ts";
import type {
  FieldCommand,
  FieldSeen,
  HistoryCommand,
  ListCommand,
  MenuCommand,
  MenuSeen,
} from "#ui/composer/model.ts";
import { conversationProgram, type ConversationHost } from "#ui/conversation/program.ts";
import {
  initialModel,
  type AgentNow,
  type AppCommand,
  type AppSeen,
  type ClocksCommand,
  type Command,
  type FieldNow,
  type KeyboardCommand,
  type Model,
  type Msg,
} from "#ui/conversation/model.ts";
import type { ImagesCommand } from "#ui/images/model.ts";
import type { OwnPaneCommand, PaneLook } from "#ui/own-pane/model.ts";
import type { RequestHostCommand } from "#ui/request/model.ts";
import type { ScrollCommand, ScrollLook } from "#ui/scroll/model.ts";
import type { SubAgentCommand } from "#ui/sub-agent/model.ts";

/** The source of a field's events for a test that has no field. */
export const idleField: SourceSub<Msg> = { key: FIELD_SOURCE, kind: "source", start: () => () => undefined };

/**
 * What a chat that shows no terminal reads of its field: nothing is asked of it.
 *
 * @returns {FieldSeen} The reading.
 */
export const restingField = (): FieldSeen => ({
  shown: undefined,
  conversation: false,
  placeholder: undefined,
  field: { terminal: undefined, text: "", placeholder: "" },
});

/**
 * What the completion menu follows while no terminal is shown: nothing, so it stays closed and reads no list.
 *
 * @returns {MenuSeen} The reading.
 */
const restingMenu = (): MenuSeen => ({ terminal: undefined, draft: "", caret: 0, now: 0 });

/** A scroll area that is not drawn, so the look at it changes nothing. */
const restingScroll = (): ScrollLook => ({
  area: { offset: 0, viewport: 0, content: 0, before: undefined, tracked: false },
  subAgentArea: { offset: 0, viewport: 0, content: 0, before: undefined, tracked: false },
  pending: [],
  recheckDue: false,
  dueBefore: false,
  nearDue: false,
});

/** A look that finds no chat pane and no focus, so the pane's part changes nothing. */
const restingPane = (): PaneLook => ({
  token: "resting",
  focused: undefined,
  before: undefined,
  likelyAt: undefined,
  chatPanes: [],
  claims: {},
  named: undefined,
  namedForOthers: [],
  terminalInNoPane: undefined,
  onScreen: true,
  now: 0,
});

/** The source of the host's commands for a test that sends none. */
const restingCommands: SourceSub<Msg> = { key: "focusCommands", kind: "source", start: () => () => undefined };

/** What the drawing shows of the app, the scroll's watch with its look at the focus and the panes, the field and the agent's status the watches read in a chat that is not laid out, shows no terminal and no sub-agent and where no agent waits for the person. */
export const restingAgent = {
  app: (): AppSeen => ({ ...initialModel.app, branch: undefined, local: undefined }),
  local: (): undefined => undefined,
  macOS: false,
  scroll: { look: restingScroll },
  pane: restingPane,
  onScreen: (): boolean => true,
  lookAtQueue: (): void => undefined,
  glance: (): Glance => [],
  now: (): number => 0,
  clocksDue: (): boolean => false,
  focusCommands: restingCommands,
  pending: (): readonly never[] => [],
  fieldNow: (): FieldNow => ({ held: undefined, text: "", caret: 0, shell: false, now: 0 }),
  agentNow: (): AgentNow => ({ held: undefined, lists: { agents: [], panes: [], terminals: [] }, at: 0 }),
  subAgentDrawn: (): undefined => undefined,
  framePictures: (): undefined => undefined,
  images: linkImages({} as ImageDeps).source,
};

/**
 * A tick's look that finds nothing new of the scroll and the panes.
 *
 * @param {Partial<Extract<Msg, { type: "look" }>>} over - What else it read.
 * @returns {Msg} The message.
 */
export const lookWith = (over: Partial<Extract<Msg, { type: "look" }>> = {}): Msg => ({
  type: "look",
  scroll: restingScroll(),
  pane: restingPane(),
  clocksDue: false,
  ...over,
});

/** An app's answer that never comes, so the commands the program asks as it starts change nothing of the model. */
const unanswered = <T>(): Promise<T> => new Promise<T>(() => undefined);

/** The adapters of the field's commands, of the menu's, of the sent messages', of the request card's, of the sub-agent's, of the pictures', of the scroll's, of the pane's, of the keyboard's and of the app's, over a field, a store, a screen, a desk, a session and a computer that nothing calls, and an app that never answers. */
export const restingFieldAdapters = (): Adapters<
  | FieldCommand
  | MenuCommand
  | HistoryCommand
  | ListCommand
  | RequestHostCommand
  | SubAgentCommand
  | ImagesCommand
  | ScrollCommand
  | OwnPaneCommand
  | KeyboardCommand
  | ClocksCommand
  | AppCommand,
  Msg
> => ({
  ...appAdapters({
    sleep: unanswered,
    knownAgents: unanswered,
    hc: unanswered,
    keepLocal: () => undefined,
    askDraw: () => undefined,
    run: () => undefined,
  }),
  ...linkImages({} as ImageDeps).adapters,
  ...subAgentAdapters({} as SubAgentDeps),
  ...scrollAdapters({
    session: { loadEarlier: () => undefined, awaitSent: () => undefined },
    askDraw: () => undefined,
    sleep: unanswered,
    report: () => undefined,
  }),
  "clocks.settle": () => undefined,
  "keyboard.give": () => undefined,
  "keyboard.viewLeft": () => undefined,
  ...paneAdapters({
    shared: () => undefined,
    setShared: () => undefined,
    report: () => undefined,
  }),
  ...requestAdapters({
    desk: {} as Pick<RequestDesk, "look" | "answer">,
    terminal: () => undefined,
    ownField: {} as OwnField,
    now: () => 0,
    report: () => undefined,
  }),
  ...fieldAdapters({} as ComposerField, {} as Pick<Composer, "draft">, {} as EnterTarget),
  ...menuAdapters({
    lists: { commands: () => Promise.reject(new Error("no list")), files: () => Promise.reject(new Error("no list")) },
    field: {} as ComposerField,
    store: {} as Pick<Composer, "edit">,
    seen: restingMenu,
    now: () => 0,
    report: () => undefined,
  }),
  ...historyAdapters({
    field: {} as ComposerField,
    store: {} as Pick<Composer, "edit">,
    seen: restingMenu,
    report: () => undefined,
  }),
  ...listAdapters({ choose: () => undefined, report: () => undefined }),
});

/**
 * The root program with a view of the test's own in place of the chat's, which needs the kit.
 *
 * @param {ConversationHost} host - What the program reads and listens to.
 * @param {(model: Model, dispatch: (msg: Msg) => void) => string} [draw] - Draws a model; what it answers is the tree.
 * @returns {Program<Model, Msg, Command, undefined>} The program, to be mounted on a scripted host.
 */
export const programDrawnBy = (
  host: ConversationHost,
  draw: (model: Model, dispatch: (msg: Msg) => void) => string = () => "drawn",
): Program<Model, Msg, Command, undefined> =>
  conversationProgram(host, { view: (model, _handles, dispatch) => draw(model, dispatch), handles: undefined });
