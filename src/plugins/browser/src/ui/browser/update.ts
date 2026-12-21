// The browser pane's `update`: one handler for each message, each a pure step over the model. Pure: no Herdr, no kit.
import { normalizeUrl } from "#kernel/cdp.ts";
import { claimIsOpen, paneShown, stampedClaim, syncClaim } from "./claim.ts";
import type { Step } from "./claim.ts";
import { startingState } from "./model.ts";
import type { BrowserCommand, BrowserModel, BrowserMsg, HostSnapshot, Launch, Size } from "./model.ts";

const NO_COMMANDS: readonly BrowserCommand[] = [];

/** What a pane knows before Herdr or the browser has told it anything. */
const BLANK: Omit<BrowserModel, "token" | "checking"> = {
  theme: {},
  state: startingState(undefined),
  addressFocused: false,
  addressText: "",
  claim: { paneId: undefined, displaced: false, pendingProof: false, lastStampAt: undefined },
  visible: true,
  drawn: { width: 0, height: 0 },
  resize: { waiting: undefined, request: 0 },
};

/**
 * The model the pane starts with and the commands it asks first: it settles its claim from what Herdr reports, takes its
 * visibility from the pane it holds, and asks for the leftovers of dead copies to be swept. Under a host that only checks
 * the mod nothing is claimed and nothing is asked.
 *
 * @param {Launch} launch - Who this copy is, what Herdr reports, the page to open and the time.
 * @returns {Step} The first model and its commands.
 */
export function start(launch: Launch): Step {
  const blank: BrowserModel = { ...BLANK, token: launch.token, checking: launch.checking };
  if (launch.checking) return [blank, NO_COMMANDS];
  const opened: BrowserModel = {
    ...blank,
    state: startingState(launch.url),
    addressText: launch.url ?? "",
  };
  const [claimed, commands] = syncClaim(opened, launch.host, launch.now);
  const visible = paneShown(launch.host, claimed.claim.paneId);
  return [{ ...claimed, visible }, [...commands, { type: "sweepLeftovers" }]];
}

/** The model with the proof of the pane pending: its own focus is to be read against what Herdr reports as focused. */
function withProofPending(model: BrowserModel): BrowserModel {
  return model.claim.pendingProof ? model : { ...model, claim: { ...model.claim, pendingProof: true } };
}

/**
 * Puts the page's address in the address bar, whatever the bar holds: a person may have typed over it since. Nothing is put
 * while the bar has the keyboard or when the page has no address yet.
 */
function restorePageAddress(model: BrowserModel): Step {
  const url = model.state.url;
  if (model.addressFocused || url === "") return [model, NO_COMMANDS];
  return [{ ...model, addressText: url }, [{ type: "setAddress", text: url }]];
}

/** Puts the page's address in the address bar when it is not the address the pane last put there. */
function followPageAddress(model: BrowserModel): Step {
  return model.state.url === model.addressText ? [model, NO_COMMANDS] : restorePageAddress(model);
}

/** Settles the claim and the visibility from what Herdr reports. */
function readHost(model: BrowserModel, host: HostSnapshot, now: number): Step {
  if (model.checking) return [model, NO_COMMANDS];
  const [claimed, commands] = claimIsOpen(model.claim) ? syncClaim(model, host, now) : [model, NO_COMMANDS];
  const visible = paneShown(host, claimed.claim.paneId);
  if (visible === claimed.visible) return [claimed, commands];
  return [{ ...claimed, visible }, [...commands, { type: "showBrowser", visible }]];
}

/** A size change: rounded, ignored when it is not positive or equal to the one drawn, and otherwise waiting out its quiet period. */
function resized(model: BrowserModel, size: Size): Step {
  const width = Math.round(size.width);
  const height = Math.round(size.height);
  if (width <= 0 || height <= 0) return [model, NO_COMMANDS];
  if (width === model.drawn.width && height === model.drawn.height) return [model, NO_COMMANDS];
  const waiting = { width, height };
  return [{ ...model, drawn: waiting, resize: { waiting, request: model.resize.request + 1 } }, NO_COMMANDS];
}

/** The end of a quiet period: the browser is resized to the size that waited, unless a newer change replaced it. */
function resizeWaitEnded(model: BrowserModel, request: number): Step {
  const { waiting } = model.resize;
  if (waiting === undefined || request !== model.resize.request) return [model, NO_COMMANDS];
  return [
    { ...model, resize: { waiting: undefined, request } },
    [{ type: "resizeBrowser", width: waiting.width, height: waiting.height }],
  ];
}

type Handlers = {
  readonly [Type in BrowserMsg["type"]]: (model: BrowserModel, msg: Extract<BrowserMsg, { type: Type }>) => Step;
};

const handlers: Handlers = {
  themeRead: (model, msg) => [{ ...model, theme: msg.theme }, NO_COMMANDS],
  hostRead: (model, msg) => readHost(model, msg.host, msg.now),
  stampTicked: (model, msg) => {
    const [claim, commands] = stampedClaim(model.claim, model.token, msg.now);
    return [claim === model.claim ? model : { ...model, claim }, commands];
  },
  beatTicked: (model, msg) => {
    const [claimed, commands] = syncClaim(model, msg.host, msg.now);
    return [claimed, [...commands, { type: "beatBrowser" }]];
  },
  focusRequested: (model) => [withProofPending(model), [{ type: "focusViewport" }]],
  stateChanged: (model, msg) => followPageAddress({ ...model, state: msg.state }),
  addressFocusChanged: (model, msg) => {
    if (msg.focused) return [withProofPending({ ...model, addressFocused: true }), NO_COMMANDS];
    return restorePageAddress({ ...model, addressFocused: false });
  },
  addressSubmitted: (model, msg) => [
    { ...model, addressFocused: false },
    [{ type: "focusViewport" }, { type: "navigate", url: normalizeUrl(msg.text) }],
  ],
  addressClicked: (model) => [model, [{ type: "focusAddress" }]],
  navigated: (model) => restorePageAddress(model),
  viewportResized: (model, msg) => resized(model, msg.size),
  resizeWaited: (model, msg) => resizeWaitEnded(model, msg.request),
  historyPressed: (model, msg) => [model, [{ type: "stepHistory", step: msg.step }]],
  pointerUsed: (model, msg) => {
    const send: BrowserCommand = { type: "sendMouse", input: msg.input, drawn: model.drawn };
    if (msg.input.kind !== "press") return [model, [send]];
    return [withProofPending(model), [{ type: "focusViewport" }, send]];
  },
  keyUsed: (model, msg) => [model, [{ type: "sendKey", input: msg.input }]],
};

/**
 * The model after one message and the commands it asks for. A message that changes nothing the screen shows, a pointer move
 * or a key among them, gives back the same model object, so the loop draws nothing for it.
 *
 * @param {BrowserModel} model - The model the message meets.
 * @param {BrowserMsg} msg - What happened.
 * @returns {Step} The model after it and the commands it asks for.
 */
export function update(model: BrowserModel, msg: BrowserMsg): Step {
  // The table pairs each message type with its own handler; a lookup by the message's type cannot show TypeScript that pairing.
  const handler = handlers[msg.type] as (model: BrowserModel, msg: BrowserMsg) => Step;
  return handler(model, msg);
}
