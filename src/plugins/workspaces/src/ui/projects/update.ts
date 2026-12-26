// What a message does to the list of projects' model, and the commands it asks for. Pure: no Herdr, no kit.
import { keptOrder, type Project } from "#kernel/projects.ts";
import { rowsOf, type ProjectsCommand, type ProjectsModel, type ProjectsMsg } from "./model.ts";

type Step = readonly [ProjectsModel, readonly ProjectsCommand[]];

/** Closes the popup and shows the project, which moves the focus to it; the one already shown only closes the popup. */
function choose(model: ProjectsModel, project: Project | undefined): Step {
  if (project === undefined) return [model, []];
  if (project.shown) return [model, [{ type: "closeOverlay", id: model.overlay }]];
  const action = { type: "run", name: "space.select", args: { id: project.id } } as const;
  return [model, [{ type: "closeThen", id: model.overlay, action }]];
}

/** Moves the keyboard to the next or the previous row, from one end to the other, and scrolls there. */
function move(model: ProjectsModel, direction: "up" | "down"): Step {
  const { list, at } = rowsOf(model);
  const index = (at + (direction === "down" ? 1 : list.length - 1)) % list.length;
  const next = list[index];
  return next === undefined ? [model, []] : [{ ...model, picked: next.id }, [{ type: "revealRow", index }]];
}

/**
 * Takes the projects there are now. When the picked one is no longer in the rows, the keyboard goes to the row that took its
 * place, or to the last one; when its row is at another position, the list scrolls to it, so Enter never chooses a row out of
 * sight.
 */
function read(model: ProjectsModel, projects: readonly Project[]): Step {
  const before = rowsOf(model).at;
  const now = { ...model, projects, order: keptOrder(model.order, projects) };
  const { list } = rowsOf(now);
  const stays = model.picked === undefined || list.some((project) => project.id === model.picked);
  const next = stays ? now : { ...now, picked: list[Math.min(before, list.length - 1)]?.id };
  const { at } = rowsOf(next);
  return [next, before >= 0 && at >= 0 && at !== before ? [{ type: "revealRow", index: at }] : []];
}

/**
 * The model after one message and the commands it asks for.
 *
 * @param {ProjectsModel} model - The list's model.
 * @param {ProjectsMsg} msg - The message.
 * @returns {Step} The model, the same object when nothing changed, and the commands.
 */
export function update(model: ProjectsModel, msg: ProjectsMsg): Step {
  switch (msg.type) {
    case "themeRead":
      return [{ ...model, theme: msg.theme }, []];
    case "projectsRead":
      return read(model, msg.projects);
    case "typed":
      return msg.text === model.query
        ? [model, []]
        : [{ ...model, query: msg.text, picked: undefined }, [{ type: "revealRow", index: 0 }]];
    case "fieldFocusChanged":
      return [model, []];
    case "submitted": {
      const { list, at } = rowsOf(model);
      return choose(model, list[at]);
    }
    case "arrowPressed":
      return move(model, msg.direction);
    case "projectChosen":
      return choose(
        model,
        model.projects.find((project) => project.id === msg.id),
      );
    case "left":
      return [model, [{ type: "closeOverlay", id: model.overlay }]];
  }
}
