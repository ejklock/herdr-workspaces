// The terminals of the project in focus: the ones with no agent, as rows under the project's agents. Pure: no Herdr, no kit.
import type { Fleet, PaneFact, TerminalRow } from "#ui/agents/model.ts";

/** A name Herdr gave a tab nobody named: its position. */
const isPosition = (name: string): boolean => /^\d+$/.test(name);

/**
 * What a terminal's row says: the name of its pane, else its tab's when it is alone there, else what it runs. A tab's name says
 * nothing about one of several terminals, nor does the position an unnamed tab goes by.
 */
function titleOf(pane: PaneFact, tabName: string, alone: boolean): string {
  const ofTab = alone && !isPosition(tabName) ? tabName : undefined;
  return [pane.name, ofTab, pane.program?.name, pane.title].find(Boolean) ?? "Terminal";
}

/**
 * The terminals of a project that no agent runs in, in the order of its tabs.
 *
 * @param {Fleet} fleet - What Herdr lists.
 * @param {string} project - The id of the space in focus.
 * @param {ReadonlyMap<string, string>} listed - The agents, by address: their terminals have a card of their own.
 * @returns {readonly TerminalRow[]} The rows; none for a space Herdr does not list.
 */
export function terminalRows(
  fleet: Fleet,
  project: string,
  listed: ReadonlyMap<string, string>,
): readonly TerminalRow[] {
  const tabs = fleet.spaces.find((space) => space.id === project)?.tabs ?? [];
  return tabs.flatMap((tab) => {
    const inTab = fleet.panes.filter((pane) => pane.tab === tab.id);
    return inTab
      .filter((pane) => pane.terminal && !listed.has(pane.terminal))
      .map((pane) => ({
        pane: pane.pane,
        title: titleOf(pane, tab.name, inTab.length === 1),
        program: pane.program,
        running: pane.program?.shell !== true,
        focused: pane.focused === true,
      }));
  });
}
