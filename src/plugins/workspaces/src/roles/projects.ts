// The projects role: the popup the name of the project in focus opens, as a program on the shared view loop. This is where the
// program meets Herdr: its projects are the active workspace's spaces and their agents, and its field is the kit's own.
import { agents, panes, shared, terminals, theme } from "herdr";
import { ScrollHandle } from "gpui-base";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { programDelegate, startProgram } from "@herdr-ade/view-program";
import { closeThenAdapter } from "#adapters/close-then.ts";
import { roleWarning } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import { spaceColors } from "#adapters/space-colors.ts";
import { listedSpaces } from "#adapters/space-list.ts";
import { projectsOf, type Project } from "#kernel/projects.ts";
import { withChatAgents } from "#kernel/rows.ts";
import { storeFromShared, visibleSpaces } from "#kernel/store.ts";
import { makeFieldHandles } from "#ui/field/view/handles.ts";
import { projectsList } from "#ui/projects/index.ts";
import { ACTIVE_KEY, STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

/** The spaces of the active workspace with their agents, those behind a chat included. The sidebar keeps the shared copy of the store fresh. */
function readProjects(): readonly Project[] {
  const all = listedSpaces();
  const active = shared(ACTIVE_KEY);
  const store = storeFromShared(shared(STORE_CACHE_KEY));
  // `terminals()` lists plain records, each with the address and the state the rule reads.
  const live = terminals() as unknown as Parameters<typeof withChatAgents>[1];
  const running = withChatAgents(agents(), live, panes(), all, shared(CHAT_PANES_SHARED));
  return projectsOf(visibleSpaces(store, typeof active === "string" ? active : null, all), running, spaceColors());
}

export default programDelegate("the projects list", (props, cx) => {
  const { program, adapters } = projectsList({
    theme: () => theme() as Theme,
    projects: readProjects,
    makeHandles: (handlesCx) => ({ ...makeFieldHandles(handlesCx, ""), scroll: ScrollHandle.new() }),
  });
  return startProgram(
    program,
    {
      adapters: { closeOverlay: hostAdapters.closeOverlay, closeThen: closeThenAdapter, ...adapters },
      commandFailed: failTheTask,
      warn: roleWarning("projects"),
    },
    props,
    cx,
  );
});
