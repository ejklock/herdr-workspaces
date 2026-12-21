/** The most a fetch, pull or push may take, in milliseconds: a slow remote needs longer than exec's default. */
export const NETWORK_TIMEOUT = 120000;

export const fetchArgs = (): string[] => ["fetch", "--prune"];

/** A pull that merges, never rebases; a conflict leaves the repository mid-merge for the person to resolve. */
export const pullArgs = (): string[] => ["pull", "--no-rebase"];

/** Pushes the current branch to its upstream. */
export const pushArgs = (): string[] => ["push"];

/** Pushes the branch to the remote under the same name and tracks it; the full refs and the `--` keep the branch and remote names from being read as options. */
export const publishArgs = (branch: string, remote: string): string[] => [
  "push",
  "-u",
  "--",
  remote,
  `refs/heads/${branch}:refs/heads/${branch}`,
];

/** The remote names in `git remote` output. */
export const parseRemotes = (text: string): string[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** The remote to publish to: "origin" when listed, else the only remote; with several and no origin the choice is not ours. */
export function pickRemote(remotes: readonly string[]): string | undefined {
  if (remotes.includes("origin")) return "origin";
  return remotes.length === 1 ? remotes[0] : undefined;
}
