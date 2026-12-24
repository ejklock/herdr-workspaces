// Making a new space: the core it lands on, what the "+" menu offers, and the request that opens the folder picker.
// Pure: it imports no Herdr, so it runs under Node.

import { runsOnThisComputer, type MachineRow } from "#kernel/rows.ts";
import { activeWorkspace, type Store, type Workspace } from "#kernel/store.ts";

/** The key command that makes a space, bound in keys.json as `workspaces.new-space`. */
export const NEW_SPACE_COMMAND = "new-space";

/** The shared key the "New space from folder…" menu item writes (`{ seq }`), so the Spaces block, which outlives the popup, opens the folder picker. */
export const FOLDER_SPACE_REQUEST_KEY = "workspaces.folder-space-request";

/**
 * The machine a new space is made on: the active workspace's core.
 *
 * @param {Store} store - The store that names the cores.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @returns {string | undefined} The core's name; undefined (the local core) otherwise.
 */
export function newSpaceMachine(store: Store, activeId: string | null | undefined): string | undefined {
  return activeWorkspace(store, activeId)?.machine;
}

/**
 * The `space.new` arguments for a new space.
 *
 * @param {Store} store - The store that names the cores.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @returns {{ machine?: string }} `{ machine }` when the active workspace names a core, else `{}`.
 */
export function newSpaceArgs(store: Store, activeId: string | null | undefined): { machine?: string } {
  const machine = newSpaceMachine(store, activeId);
  return machine ? { machine } : {};
}

/**
 * What a new space does: `{ edit: workspace }` when the active workspace names no core (a space made on the local core
 * would be listed only under Default), else `{ create: args }` for `space.new`.
 *
 * @param {Store} store - The store that names the cores.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @returns {{ edit: Workspace } | { create: { machine?: string } }} The step.
 */
export function newSpaceStep(
  store: Store,
  activeId: string | null | undefined,
): { edit: Workspace } | { create: { machine?: string } } {
  const active = activeWorkspace(store, activeId);
  if (active !== undefined && !active.machine) return { edit: active };
  return { create: newSpaceArgs(store, activeId) };
}

/**
 * Whether the core a new space would be made on is this computer: Default, or a workspace whose core `machines` (the
 * parsed `hc machine ls` list) shows reached by `sh -c`. False for any other target, an unlisted core, a workspace
 * with no core, and while `machines` is not a loaded list.
 *
 * @param {Store} store - The store that names the cores.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @param {MachineRow[] | undefined} machines - The parsed `hc machine ls` list.
 * @returns {boolean} True when the new space is made on this computer.
 */
export function newSpaceIsLocal(
  store: Store,
  activeId: string | null | undefined,
  machines: readonly (MachineRow | null | undefined)[] | undefined,
): boolean {
  const step = newSpaceStep(store, activeId);
  if ("edit" in step) return false;
  const name = step.create.machine;
  if (!name) return true;
  return runsOnThisComputer(machines, name);
}

/**
 * The height of the "+" menu's popup: the menu draws each row 31px tall inside 5px of padding on each side.
 *
 * @param {number} rows - How many items the menu lists.
 * @returns {number} The popup's height in pixels.
 */
export function newSpacePopupHeight(rows: number): number {
  return 10 + 31 * rows;
}

/**
 * Whether the "+" menu offers "New space from folder…": for any core of the active workspace, this computer or a
 * remote machine, and not for a workspace that names none (that opens Edit).
 *
 * @param {Store} store - The store that names the cores.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @returns {boolean} True when the menu offers it.
 */
export function newSpaceOffersFolder(store: Store, activeId: string | null | undefined): boolean {
  return !("edit" in newSpaceStep(store, activeId));
}
