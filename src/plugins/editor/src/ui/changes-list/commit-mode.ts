// The commit mode: the upper column lists one commit's changed files in place of the working-tree changes, until Back or another place.
// Opening it starts a read of the files; only the latest read is taken. Pure: no Herdr, no kit.
import type { CommitRead } from "#list/commit-files.ts";
import type { ChangesMsg, ChangesModel } from "./model.ts";
import { claimOf, stay, type Step } from "./steps.ts";

/** The step that turns the upper column into the commit's changed files: it shows "Loading files…" while git reads them. `subject` is what the row drew, until the read gives git's. Nothing while no repository is read. */
export function openCommit(model: ChangesModel, sha: string, subject: string): Step {
  const at = claimOf(model);
  if (at === undefined) return stay(model);
  const epoch = model.epoch + 1;
  return [
    { ...model, epoch, selected: null, note: null, commitMode: { sha, subject, state: { kind: "loading" } } },
    [{ type: "openCommit", at, epoch, sha, subject }],
  ];
}

/** The commit mode of what a read of the commit's files found: its files, or the reason it could not be read. */
function modeOf(sha: string, subject: string, result: CommitRead): NonNullable<ChangesModel["commitMode"]> {
  if (result.kind === "failed") return { sha, subject, state: result };
  return {
    sha: result.commit,
    subject: result.subject,
    state: {
      kind: "ready",
      merge: result.merge,
      ...(result.parent === undefined ? {} : { parent: result.parent }),
      files: result.files,
      total: result.total,
    },
  };
}

/** What the read of a commit's files does: it shows when it is the latest one, and a read another opening or leaving outdated is dropped. */
export function commitFilesRead(
  model: ChangesModel,
  { epoch, sha, subject, result }: Extract<ChangesMsg, { type: "commitFilesRead" }>,
): Step {
  if (epoch !== model.epoch) return stay(model);
  return [{ ...model, commitMode: modeOf(sha, subject, result) }, []];
}

/** Back to the working-tree changes; a read of a commit's files still running is dropped. */
export const closeCommit = (model: ChangesModel): ChangesModel => ({
  ...model,
  commitMode: undefined,
  epoch: model.epoch + 1,
  selected: null,
});
