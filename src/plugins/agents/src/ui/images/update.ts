// The pictures' `update`: what each message makes of the model and which commands it asks for. A message that changes
// nothing gives back the same model. Another source starts over: its pictures are not the ones shown before, whatever
// their keys, and what a fetch or a fade's wait of an earlier source says is left out by its generation.
// Pure: it imports no Herdr and no kit.
import type { ImageReference } from "@herdr-ade/agent-port";
import type { ImageSize } from "#chat-view/image-size.ts";
import { imageKey, type ImageSource, type ImageState } from "#chat-view/images.ts";
import type { ImagesModel, ImagesMsg, ImagesStep } from "#ui/images/model.ts";

const LOADING: ImageState = { kind: "loading" };

/** The model as it is, with nothing to do. */
const unmoved = (model: ImagesModel): ImagesStep => [model, []];

const stated = (model: ImagesModel, key: string, state: ImageState): ImagesModel => ({
  ...model,
  states: new Map(model.states).set(key, state),
});

/** Another source holds other pictures, so none of them is asked for, opened or faded; the cache is cleaned once. */
function shown(model: ImagesModel, source: ImageSource): ImagesStep {
  if (source === model.source) return unmoved(model);
  return [
    {
      source,
      generation: model.generation + 1,
      states: new Map(),
      open: new Set(),
      appearing: new Set(),
      appeared: new Set(),
      fading: false,
      cleaned: true,
    },
    model.cleaned ? [] : [{ type: "images.cleanCache" }],
  ];
}

function requested(model: ImagesModel, reference: ImageReference): ImagesStep {
  const key = imageKey(reference);
  if (model.states.has(key)) return unmoved(model);
  return [stated(model, key, LOADING), [{ type: "images.fetch", generation: model.generation, reference }]];
}

function retried(model: ImagesModel, reference: ImageReference): ImagesStep {
  const key = imageKey(reference);
  if (model.states.get(key)?.kind !== "failed") return unmoved(model);
  return [stated(model, key, LOADING), [{ type: "images.retry", generation: model.generation, reference }]];
}

function toggled(model: ImagesModel, reference: ImageReference): ImagesStep {
  const key = imageKey(reference);
  const open = new Set(model.open);
  if (!open.delete(key)) open.add(key);
  return [{ ...model, open }, []];
}

/** A picture not faded in yet waits for the fade, which one ask serves for every picture drawn until it fires. */
function drawn(model: ImagesModel, reference: ImageReference): ImagesStep {
  const key = imageKey(reference);
  if (model.appeared.has(key) || model.appearing.has(key)) return unmoved(model);
  return [
    { ...model, appearing: new Set(model.appearing).add(key), fading: true },
    model.fading ? [] : [{ type: "images.fade", generation: model.generation }],
  ];
}

/** The wait of a source left since fades nothing in. */
function faded(model: ImagesModel, generation: number): ImagesStep {
  if (generation !== model.generation || (!model.fading && model.appearing.size === 0)) return unmoved(model);
  const appeared = new Set([...model.appeared, ...model.appearing]);
  return [{ ...model, appeared, appearing: new Set(), fading: false }, []];
}

const sameSize = (a: ImageSize | undefined, b: ImageSize | undefined): boolean =>
  a?.width === b?.width && a?.height === b?.height;

function sameState(held: ImageState | undefined, told: ImageState): boolean {
  if (held?.kind === "ready") return told.kind === "ready" && held.path === told.path && sameSize(held.size, told.size);
  if (held?.kind === "failed") return told.kind === "failed" && held.reason === told.reason;
  return held?.kind === told.kind;
}

/** A fetch of a source left since says nothing, and a state told again, as the loading a retry announces is, moves nothing. */
function settled(model: ImagesModel, told: Extract<ImagesMsg, { type: "settled" }>): ImagesStep {
  if (told.generation !== model.generation || sameState(model.states.get(told.key), told.state)) return unmoved(model);
  return [stated(model, told.key, told.state), []];
}

/** Takes a step further by one picture, keeping the commands of both in order. */
const further =
  (move: (model: ImagesModel, reference: ImageReference) => ImagesStep) =>
  ([model, commands]: ImagesStep, reference: ImageReference): ImagesStep => {
    const [next, more] = move(model, reference);
    return [next, [...commands, ...more]];
  };

const drawnWhenReady = (model: ImagesModel, reference: ImageReference): ImagesStep =>
  model.states.get(imageKey(reference))?.kind === "ready" ? drawn(model, reference) : unmoved(model);

/** The source, then each picture asked for, then each one that is ready drawn. */
function framed(model: ImagesModel, source: ImageSource, references: readonly ImageReference[]): ImagesStep {
  const asked = references.reduce(further(requested), shown(model, source));
  return references.reduce(further(drawnWhenReady), asked);
}

/**
 * The state after a message, and what the host is to do.
 *
 * @param {ImagesModel} model - The state now.
 * @param {ImagesMsg} msg - What happened.
 * @returns {ImagesStep} The state that follows, the same object when nothing changed, and the commands in order.
 */
export function updateImages(model: ImagesModel, msg: ImagesMsg): ImagesStep {
  switch (msg.type) {
    case "shown":
      return shown(model, msg.source);
    case "framed":
      return framed(model, msg.source, msg.references);
    case "requested":
      return requested(model, msg.reference);
    case "settled":
      return settled(model, msg);
    case "toggled":
      return toggled(model, msg.reference);
    case "retry":
      return retried(model, msg.reference);
    case "drawn":
      return drawn(model, msg.reference);
    case "faded":
      return faded(model, msg.generation);
  }
}
