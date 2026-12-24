// The spaces list before any message: the model from what the host holds at the start, and the commands to run first.
// Pure: it imports no Herdr and no kit.

import { withColors } from "#ui/spaces/colors.ts";
import type { Model, Seed, Step } from "#ui/spaces/model.ts";

/**
 * Starts the list. A space listed at the start does not wait for its git; the store is empty until the store source gives
 * what it holds.
 *
 * @param {Seed} seed - What the host holds now and the folds an earlier run saved.
 * @returns {Step} The model, and the first commands: the machine list, the wait for the key command, and the badge colors.
 */
export function initModel(seed: Seed): Step {
  const model: Model = {
    theme: seed.theme,
    narrow: seed.narrow,
    spaces: seed.spaces,
    panes: seed.panes,
    terminals: seed.terminals,
    chatPanes: seed.chatPanes,
    layouts: seed.layouts,
    active: seed.active,
    home: seed.home,
    sharedColors: seed.sharedColors,
    colors: {},
    colorsPending: false,
    focusFlag: seed.focusFlag,
    store: { version: 1, workspaces: [], assign: {} },
    storeRead: false,
    machines: [],
    shown: new Set(seed.spaces.map((s) => s.id)),
    born: {},
    git: {},
    checked: {},
    unsure: new Set(),
    pending: [],
    batch: [],
    refreshing: false,
    watching: new Set(),
    busy: {},
    machineReady: {},
    spacePlace: {},
    pressed: null,
    over: null,
    hovered: null,
    folded: new Set(seed.foldedMachines),
    foldedGroups: new Set(seed.foldedGroups),
    handledFolderSeq: seed.handledFolderSeq,
  };
  const [colored, writes] = withColors(model);
  return [colored, [{ type: "listMachines" }, { type: "awaitKeyCommand" }, ...writes]];
}
