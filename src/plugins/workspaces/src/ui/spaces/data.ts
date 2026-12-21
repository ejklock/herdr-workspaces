// Small pure helpers the spaces list's update shares: keeping a value that did not change, so that a message that changes
// nothing gives back the same model and asks for no redraw.

import type { Model } from "#ui/spaces/model.ts";

/**
 * Whether two plain values hold the same data.
 *
 * @param {unknown} a - One value.
 * @param {unknown} b - The other.
 * @returns {boolean} True when their JSON is the same (two undefined values count as the same).
 */
export const sameData = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Gives back the value the model already holds when the new one is the same data.
 *
 * @param {Value} held - The value in the model.
 * @param {Value} fresh - The value just read.
 * @returns {Value} `held` when they hold the same data, else `fresh`.
 */
export function keep<Value>(held: Value, fresh: Value): Value {
  return sameData(held, fresh) ? held : fresh;
}

/**
 * The model with one plain-data field set to a value just read; the same model when the field already holds that data.
 *
 * @param {Model} model - The model.
 * @param {Field} field - The field to set.
 * @param {Model[Field]} value - The value just read.
 * @returns {Model} The model with the value, or `model` itself when nothing changed.
 */
export function adopt<Field extends keyof Model>(model: Model, field: Field, value: Model[Field]): Model {
  return sameData(model[field], value) ? model : { ...model, [field]: value };
}

/**
 * Whether every field of `next` is the very value `model` holds.
 *
 * @param {Model} model - The model before.
 * @param {Model} next - The model after.
 * @returns {boolean} True when no field differs by identity.
 */
export function unchanged(model: Model, next: Model): boolean {
  return (Object.keys(next) as (keyof Model)[]).every((field) => model[field] === next[field]);
}

/**
 * A set with one member added when it was absent and removed when it was there.
 *
 * @param {ReadonlySet<string>} set - The set.
 * @param {string} member - The member to flip.
 * @returns {ReadonlySet<string>} A new set.
 */
export function flipped(set: ReadonlySet<string>, member: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(member)) next.add(member);
  return next;
}
