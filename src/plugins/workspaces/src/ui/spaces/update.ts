// What happens to the spaces list on each message: the host's values read again, the timers, the answers of commands and the
// person's actions. One handler per message type; a handler gives the same model object when nothing changed, so the loop
// asks for no redraw. Pure: it imports no Herdr and no kit.

import { newSpaceOffersFolder, newSpacePopupHeight } from "#kernel/new-space.ts";
import { firstListedSpace, placeLabelArgs } from "#kernel/rows.ts";
import { addTarget } from "#kernel/add-target.ts";
import { activeWorkspace, spaceGroup } from "#kernel/store.ts";
import { FOCUS_KEY, focusReady, isNewWindowRequest } from "#kernel/window.ts";
import { COLORS_KEY, withColors, writeSettled } from "#ui/spaces/colors.ts";
import { adopt, flipped, unchanged } from "#ui/spaces/data.ts";
import { finishCheck, findDue, repoChanged, requestChecks } from "#ui/spaces/git.ts";
import { groupSpaceOf, isLoading, listedRows, unplacedOf } from "#ui/spaces/listing.ts";
import type { Command, FoldKey, Model, Msg, OverlayRequest, Step } from "#ui/spaces/model.ts";
import { afterSettled, settleStore, storeFile } from "#ui/spaces/new-space.ts";
import { promoteShown } from "#ui/spaces/shown.ts";

const stay = (model: Model): Step => [model, []];

const popup = (width: number, height: number, props: Record<string, unknown>): Command => ({
  type: "openOverlay",
  spec: { mod: "workspaces", kind: "popup", width, height, props } satisfies OverlayRequest,
});

const select = (id: string): Command => ({ type: "run", name: "space.select", args: { id } });

/** The command that saves a set of folded ids under its key. */
const saveFolds = (key: FoldKey, folded: ReadonlySet<string>): Command => ({
  type: "saveFolds",
  key,
  ids: [...folded],
});

/**
 * Puts a space in a group of the active workspace (none when `groupId` is undefined) unless it is already there.
 *
 * @param {Model} model - The model.
 * @param {string} spaceId - The space whose group entry changes.
 * @param {string | undefined} groupId - The group, or none.
 * @returns {readonly Command[]} The command that writes the store, or none.
 */
function setGroup(model: Model, spaceId: string, groupId: string | undefined): readonly Command[] {
  if (spaceGroup(model.store, model.active, spaceId) === groupId) return [];
  return [
    {
      type: "setGroup",
      path: storeFile(model),
      active: model.active,
      spaces: model.spaces.map(({ id, machine }) => ({ id, machine })),
      spaceId,
      groupId,
    },
  ];
}

/** Releasing a dragged space on a row moves it there and into that row's group (none for the rows in no group). */
function drop(model: Model, from: number, index: number, groupId: string | undefined): readonly Command[] {
  const dragged = model.spaces[from];
  if (dragged === undefined) return [];
  const move: Command = { type: "run", name: "space.move", args: { id: dragged.id, index: index + 1 } };
  return [move, ...setGroup(model, groupSpaceOf(model, dragged.id), groupId)];
}

/**
 * A window opened for a workspace sets the focus flag: once the store has been read from disk (and holds the workspace, for
 * a workspace window) and the spaces are listed, the first listed space is selected and the flag is cleared. Without the
 * flag nothing happens.
 */
function focusFirst(model: Model): readonly Command[] {
  const id = model.active;
  const active = activeWorkspace(model.store, id);
  if (!focusReady({ flag: model.focusFlag, storeRead: model.storeRead, id, active })) return [];
  const rows = listedRows(model);
  if (isLoading(model, active?.machine ?? null)) return [];
  const first = firstListedSpace(model.store, id, rows);
  return [{ type: "setShared", key: FOCUS_KEY, value: null }, ...(first === undefined ? [] : [select(first)])];
}

/**
 * Looks at once for the places a change of the spaces, the panes or the machines makes due. Only the clock looks for a place's
 * age, so this needs no time.
 */
function lookAfterChange(model: Model, next: Model): Step {
  if (next === model) return stay(model);
  const { keys, ...learned } = findDue(next, { ...next, inFront: false });
  const looking = { ...next, ...learned };
  return keys.length > 0 ? requestChecks(looking, keys) : stay(looking);
}

/** The list of machines is asked for when somebody sees it; else it is owed until the list is back on screen. */
function machinesRefresh(model: Model, seen: boolean): Step {
  if (seen) return [model.machinesOwed ? { ...model, machinesOwed: false } : model, [{ type: "listMachines" }]];
  return stay(model.machinesOwed ? model : { ...model, machinesOwed: true });
}

/**
 * The look at the host by the clock: a space that waits for its git, the places whose git could have changed, and the focus flag.
 * The values the host holds are the ones the message carries; the model keeps only what the look learned.
 */
function tick(model: Model, { now, live }: Extract<Msg, { type: "tick" }>): Step {
  const seen: Model = {
    ...model,
    spaces: live.spaces,
    panes: live.panes,
    layouts: live.layouts,
    active: live.active,
    focusFlag: live.focusFlag,
  };
  const promoted = promoteShown(seen, now);
  const due = findDue(model, live, now);
  const learned: Model = {
    ...model,
    shown: promoted.shown,
    born: promoted.born,
    spacePlace: due.spacePlace,
    busy: due.busy,
    machineReady: due.machineReady,
  };
  const [looked, looks] = due.keys.length > 0 ? requestChecks(learned, due.keys, now) : stay(learned);
  const commands = [...looks, ...focusFirst(promoted)];
  return [unchanged(model, looked) ? model : looked, commands];
}

const handlers: { readonly [T in Msg["type"]]: (model: Model, msg: Extract<Msg, { type: T }>) => Step } = {
  themeRead: (model, { theme }) => stay(adopt(model, "theme", theme)),
  narrowRead: (model, { narrow }) => stay(adopt(model, "narrow", narrow)),
  terminalsRead: (model, { terminals }) => stay(adopt(model, "terminals", terminals)),
  chatPanesRead: (model, { chatPanes }) => stay(adopt(model, "chatPanes", chatPanes)),
  layoutsRead: (model, { layouts }) => lookAfterChange(model, adopt(model, "layouts", layouts)),
  activeRead: (model, { active }) => stay(adopt(model, "active", active)),
  homeRead: (model, { home }) => stay(adopt(model, "home", home)),
  focusFlagRead: (model, { flag }) => stay(adopt(model, "focusFlag", flag)),
  spacesRead: (model, { spaces }) => {
    const [looked, looks] = lookAfterChange(model, promoteShown(adopt(model, "spaces", spaces)));
    const [colored, writes] = withColors(looked);
    return [colored, [...looks, ...writes]];
  },
  panesRead: (model, { panes }) => lookAfterChange(model, promoteShown(adopt(model, "panes", panes))),
  colorsRead: (model, { colors }) => {
    // The first reading repeats what the list started from; only a change of the shared colors says a write has landed.
    const next = adopt(model, "sharedColors", colors);
    return withColors(next === model ? model : writeSettled(next));
  },
  storeFollowed: (model, { store, read }) => {
    const next = adopt(model, "store", store);
    return stay(next.storeRead === read ? next : { ...next, storeRead: read });
  },
  folderRequestRead: (model, { request }) => {
    if (!isNewWindowRequest(request, model.handledFolderSeq)) return stay(model);
    // `isNewWindowRequest` holds only for a request whose seq is a finite number.
    const seq = (request as { readonly seq: number }).seq;
    return [{ ...model, handledFolderSeq: seq }, [settleStore(model)]];
  },
  tick,
  machinesRefreshAsked: (model, { seen }) => machinesRefresh(model, seen),
  machinesListed: (model, { machines }) =>
    machines === null ? stay(model) : stay({ ...model, machines: machines.filter((m) => !m.temporary) }),
  storeSettled: (model, { store }) => [model, afterSettled(model, store)],
  folderPicked: (model, { folder, create }) => [
    model,
    folder ? [{ type: "run", name: "space.new", args: { ...create, folder } }] : [],
  ],
  gitChecked: (model, { key, startedAt, answer }) => {
    const [next, commands] = finishCheck(model, key, startedAt, answer);
    return [promoteShown(next), commands];
  },
  repoChanged: (model, { repo }) => repoChanged(model, repo),
  watchFailed: (model, { repo }) => {
    const watching = new Set(model.watching);
    watching.delete(repo);
    return stay({ ...model, watching });
  },
  // A failed write of the colors is asked for again the next time the readings change; a failed write of another key leaves it.
  commandFailed: (model, { command, key }) =>
    stay(command === "setShared" && key === COLORS_KEY ? writeSettled(model) : model),
  newSpaceMenuAsked: (model) => {
    const rows = newSpaceOffersFolder(model.store, model.active) ? 2 : 1;
    return [model, [popup(220, newSpacePopupHeight(rows), { role: "menu", tab: "spaces-new" })]];
  },
  // `groupSpace` is the space whose group the menu's "Move to group…" changes (a nested worktree's main checkout).
  spaceMenuAsked: (model, { id, groupSpace }) => [
    model,
    [popup(200, 300, { role: "menu", tab: "space", target: { id, groupSpace } })],
  ],
  groupMenuAsked: (model, { id }) => [model, [popup(200, 120, { role: "menu", tab: "group", target: { id } })]],
  rowPressed: (model, { index }) => stay({ ...model, pressed: index, over: index }),
  rowReleased: (model, { index, id, groupId }) => {
    const from = model.pressed;
    const released = from === null ? model : { ...model, pressed: null };
    if (from !== null && from !== index) return [released, drop(model, from, index, groupId)];
    return [released, [select(id)]];
  },
  compactRowClicked: (model, { id }) => [model, [select(id)]],
  rowHovered: (model, { id, on }) => {
    if ((model.hovered === id) === on) return stay(model);
    return stay({ ...model, hovered: on ? id : null });
  },
  // The list leaves the screen with the focus, so the card never hears the pointer leave it.
  focusAsked: (model, { id }) => [{ ...model, hovered: null }, [{ type: "focusSpace", space: id }]],
  listReleased: (model) => stay(model.pressed === null ? model : { ...model, pressed: null }),
  groupHeaderReleased: (model, { groupId }) => {
    const from = model.pressed;
    if (from === null) {
      const foldedGroups = flipped(model.foldedGroups, groupId);
      return [{ ...model, foldedGroups }, [saveFolds("groups.folded", foldedGroups)]];
    }
    const dragged = model.spaces[from];
    const moved = dragged === undefined ? [] : setGroup(model, groupSpaceOf(model, dragged.id), groupId);
    return [{ ...model, pressed: null }, moved];
  },
  machineHeaderClicked: (model, { key }) => {
    const folded = flipped(model.folded, key);
    return [{ ...model, folded }, [saveFolds("machines.folded", folded)]];
  },
  machineSpaceRequested: (model, { machine }) => [model, [{ type: "run", name: "space.new", args: { machine } }]],
  unplacedAddRequested: (model, { address }) => {
    const term = unplacedOf(model).find((t) => t.address === address);
    const target = term === undefined ? undefined : addTarget(term, model.spaces, model);
    const args = term === undefined || target === undefined ? undefined : placeLabelArgs(term, target);
    if (target === undefined || args === undefined) return stay(model);
    return [model, [{ type: "placeTerminal", args, spaceId: target.id }]];
  },
  unplacedCloseRequested: (model, { address }) => [
    model,
    [{ type: "run", name: "terminal.kill", args: { terminal: address } }],
  ],
  coreRowClicked: (model) => {
    const workspace = activeWorkspace(model.store, model.active);
    return workspace === undefined ? stay(model) : [model, [{ type: "openWorkspaceDialog", workspace }]];
  },
};

/**
 * The model after one message and the commands it asks for.
 *
 * @param {Model} model - The model the message meets.
 * @param {Msg} msg - The message.
 * @returns {Step} The new model (the same object when nothing changed) and the commands to run.
 */
export function update(model: Model, msg: Msg): Step {
  // The table pairs each message type with its own handler; the lookup by a generic type cannot show TypeScript that pairing.
  const handler = handlers[msg.type] as (model: Model, msg: Msg) => Step;
  return handler(model, msg);
}
