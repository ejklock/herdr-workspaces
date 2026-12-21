// When the Changes view reads again: what it knew at its last read, whether the history logs must be read anew, and the window that merges bursts of watch batches into one refresh. No host import, so each runs under node.

/** What the view knew when it last read the history logs: the repository's refs fingerprint, the folder it showed and how many pages of each log it held. */
export type Known = { fingerprint: string; context: string; graphPages: number; commitPages: number };

/** The arguments that list every ref (branches, remotes, tags and `refs/stash`) with its object name: the branch list carries no object names, and the graph also shows tags. */
export const REF_OBJECTS_ARGS = ["for-each-ref", "--format=%(objectname) %(refname)"];

/** The refs fingerprint: what HEAD names, the branch list, every ref with its object name and the stash list, joined so that text moving between fields never yields the same string. */
export function refsFingerprint(head: string, refs: string, objects: string, stashes: string): string {
  return JSON.stringify([head, refs, objects, stashes]);
}

/** Whether the history logs must be read: always without a previous read, else when the folder or a log's pages differ or the refs moved. */
export function readsLogs(previous: Known | undefined, now: Known | undefined): boolean {
  if (previous === undefined || now === undefined) return true;
  return (
    previous.fingerprint !== now.fingerprint ||
    previous.context !== now.context ||
    previous.graphPages !== now.graphPages ||
    previous.commitPages !== now.commitPages
  );
}

/** A `poke` that runs `run` once `ms` after the last poke, never synchronously, with the context `schedule`'s timer hands its handler. A timer a later poke outdated still fires and is ignored by its sequence number; `schedule` is the host's timer. */
export function coalesce<Cx>(
  schedule: (ms: number, fire: (cx: Cx) => void) => void,
  run: (cx: Cx) => void,
  ms: number,
): () => void {
  let latest = 0;
  return () => {
    const mine = ++latest;
    schedule(ms, (cx) => {
      if (mine === latest) run(cx);
    });
  };
}
