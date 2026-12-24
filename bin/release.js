#!/usr/bin/env node
// Prepares and tags a release.
//
//   npm run release -- X.Y.Z          bumps the version on a release branch and opens its pull request
//   npm run release -- X.Y.Z --tag    tags the commit where main reached X.Y.Z and pushes the tag
//
// Every precondition is checked before the first change; a refusal prints one line naming the reason, exits 1 and
// leaves the repository and origin as they were.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const trunk = "main";
const packageName = "@ejklock/herdr-ade";
const workflowPage = "https://github.com/ejklock/herdr-workspaces/actions/workflows/release.yml";
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const usage = "usage: npm run release -- X.Y.Z [--tag]";

class Refusal extends Error {
  constructor(message, status = 1) {
    super(message);
    this.status = status;
  }
}

/**
 * Runs a program with an argument array, never through a shell.
 *
 * @param {string} program The program to run, found on PATH.
 * @param {string[]} args The arguments, passed as given.
 * @param {{ inherit?: boolean }} [options] With `inherit`, the program writes to this process's output as it runs.
 * @returns {{ ok: boolean, stdout: string, stderr: string }} The outcome; `ok` is an exit status of 0.
 */
function run(program, args, { inherit = false } = {}) {
  const result = spawnSync(program, args, {
    encoding: "utf8",
    stdio: inherit ? ["ignore", "inherit", "inherit"] : "pipe",
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trimEnd(),
    stderr: (result.stderr ?? result.error?.message ?? "").trim(),
  };
}

/**
 * Runs git and returns its output, refusing with git's own message when it fails.
 *
 * @param {string[]} args The git arguments.
 * @returns {string} The trimmed standard output.
 * @throws {Refusal} When git exits with a failure.
 */
function git(args) {
  const result = run("git", args);
  if (!result.ok) throw new Refusal(`git ${args[0]} failed: ${result.stderr}`);
  return result.stdout;
}

function parseVersion(version) {
  return version.split(".").map(Number);
}

function isAbove(version, current) {
  const [a, b] = [parseVersion(version), parseVersion(current)];
  for (let part = 0; part < 3; part += 1) {
    if (a[part] !== b[part]) return a[part] > b[part];
  }
  return false;
}

function readManifest() {
  return JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
}

/**
 * Reads what origin holds at a ref without fetching, so a refusal leaves no trace in the clone.
 *
 * @param {string} ref The full ref name, such as `refs/heads/main`.
 * @returns {string | undefined} The object name the ref points at, or undefined when origin has no such ref.
 * @throws {Refusal} When origin cannot be read.
 */
function remoteRef(ref) {
  const listing = git(["ls-remote", "origin", ref]);
  const line = listing.split("\n").find((entry) => entry.split("\t")[1] === ref);
  return line?.split("\t")[0];
}

function requireCleanTree() {
  if (git(["status", "--porcelain", "--untracked-files=all"]))
    throw new Refusal("the working tree has uncommitted changes");
}

function requireTagAbsent(tag) {
  if (git(["tag", "--list", tag]) || remoteRef(`refs/tags/${tag}`)) throw new Refusal(`tag ${tag} already exists`);
}

function branchInitials() {
  const name = run("git", ["config", "user.name"]).stdout;
  const initials = name
    .split(/\s+/)
    .map((word) => word[0]?.toLowerCase() ?? "")
    .join("")
    .replace(/[^a-z0-9]/g, "");
  if (!initials) throw new Refusal("git config user.name is not set, and the release branch name needs its initials");
  return initials;
}

/**
 * Checks, in order, everything a release preparation needs and changes nothing.
 *
 * @param {string} version The version to release, as X.Y.Z.
 * @returns {string} The name of the release branch to create.
 * @throws {Refusal} Naming the first precondition that fails.
 */
function checkPreparation(version) {
  requireCleanTree();
  const branch = git(["branch", "--show-current"]);
  if (branch !== trunk) throw new Refusal(`checked out on ${branch || "a detached HEAD"}, not ${trunk}`);
  if (remoteRef(`refs/heads/${trunk}`) !== git(["rev-parse", "HEAD"]))
    throw new Refusal(`${trunk} differs from origin/${trunk}: bring them level first`);
  const current = readManifest().version;
  if (!isAbove(version, current)) throw new Refusal(`version ${version} is not above the current ${current}`);
  requireTagAbsent(`v${version}`);
  const releaseBranch = `chore/${branchInitials()}-release-${version}`;
  if (git(["branch", "--list", releaseBranch]) || remoteRef(`refs/heads/${releaseBranch}`))
    throw new Refusal(`branch ${releaseBranch} already exists`);
  return releaseBranch;
}

function requireOnlyVersionFilesChanged() {
  const changed = git(["status", "--porcelain", "--untracked-files=all"])
    .split("\n")
    .map((line) => line.slice(3));
  const unexpected = changed.filter((path) => path !== "package.json" && path !== "package-lock.json");
  if (unexpected.length) throw new Refusal(`the version bump also changed ${unexpected.join(", ")}`);
}

// The tree was clean when the branch was created, so every change and untracked file now in it came from the bump or
// the tests, and all of it goes.
function returnToTrunk(branch) {
  run("git", ["reset", "--quiet", "--hard", "HEAD"]);
  run("git", ["clean", "--quiet", "--force", "-d"]);
  run("git", ["switch", "--quiet", trunk]);
  run("git", ["branch", "--delete", "--force", branch]);
}

/**
 * Bumps the version on a new release branch, runs the tests, pushes the branch and opens its pull request.
 * A failure after the branch exists removes it and returns to main.
 *
 * @param {string} version The version to release, as X.Y.Z.
 * @returns {string} What `gh` printed for the pull request, its URL.
 * @throws {Refusal} When a precondition fails, or the bump, tests, push or pull request fails.
 */
function prepare(version) {
  const branch = checkPreparation(version);
  git(["switch", "--quiet", "--create", branch]);
  try {
    const bump = run("npm", ["version", version, "--no-git-tag-version", "--ignore-scripts"]);
    if (!bump.ok) throw new Refusal(`npm version failed: ${bump.stderr}`);
    requireOnlyVersionFilesChanged();
    for (const command of [["test"], ["run", "test:heavy"]]) {
      if (!run("npm", command, { inherit: true }).ok)
        throw new Refusal(`npm ${command.join(" ")} failed; nothing was committed or pushed`);
    }
    git(["add", "--", "package.json", "package-lock.json"]);
    git(["commit", "--quiet", "--message", `chore: release ${version}`]);
    const push = run("git", ["push", "--quiet", "--set-upstream", "origin", branch]);
    if (!push.ok) throw new Refusal(`push of ${branch} failed: ${push.stderr}`);
    const body = `Bumps the version to ${version}. After it merges, run \`npm run release -- ${version} --tag\`.`;
    const pullRequest = run("gh", [
      "pr",
      "create",
      "--base",
      trunk,
      "--head",
      branch,
      "--title",
      `chore: release ${version}`,
      "--body",
      body,
    ]);
    if (!pullRequest.ok)
      throw new Refusal(
        `branch ${branch} is pushed, but the pull request was not opened (${pullRequest.stderr}); open it with: gh pr create --base ${trunk} --head ${branch}`,
      );
    git(["switch", "--quiet", trunk]);
    return pullRequest.stdout;
  } catch (error) {
    returnToTrunk(branch);
    throw error;
  }
}

function versionAt(commit) {
  const shown = run("git", ["show", `${commit}:package.json`]);
  if (!shown.ok) return undefined;
  try {
    return JSON.parse(shown.stdout).version;
  } catch {
    return undefined;
  }
}

/**
 * Finds the commit on origin/main where package.json first reached the version, walking the first-parent history
 * back from the tip and stopping once the version falls below the one sought.
 *
 * @param {string} version The version to look for, as X.Y.Z.
 * @returns {string | undefined} The commit whose package.json says `version` and whose parent's does not.
 */
function findReleaseCommit(version) {
  let found;
  for (const commit of git(["rev-list", "--first-parent", `origin/${trunk}`]).split("\n")) {
    const at = versionAt(commit);
    if (at === version) found = commit;
    else if (found || at === undefined || !isAbove(at, version)) break;
  }
  return found;
}

/**
 * Tags the commit where main reached the version and pushes the tag. A rejected push removes the local tag.
 *
 * @param {string} version The released version, as X.Y.Z.
 * @returns {string} The lines telling the owner what to watch and approve next.
 * @throws {Refusal} When the tree is dirty, the tag exists, main never held the version or the push fails.
 */
function tagRelease(version) {
  const tag = `v${version}`;
  requireCleanTree();
  requireTagAbsent(tag);
  git(["fetch", "--quiet", "--no-tags", "origin", trunk]);
  const commit = findReleaseCommit(version);
  if (!commit)
    throw new Refusal(`no commit on origin/${trunk} has version ${version}; merge the release pull request first`);
  git(["tag", "--annotate", "--message", tag, tag, commit]);
  const push = run("git", ["push", "--quiet", "origin", `refs/tags/${tag}`]);
  if (!push.ok) {
    run("git", ["tag", "--delete", tag]);
    throw new Refusal(`push of ${tag} failed: ${push.stderr}`);
  }
  return [
    `Pushed ${tag} on ${commit}.`,
    `Watch the workflow: ${workflowPage}`,
    `Then approve the staged npm version with 2FA: npm stage approve ${packageName}@${version}`,
  ].join("\n");
}

function main(argv) {
  const tag = argv.includes("--tag");
  const operands = argv.filter((argument) => argument !== "--tag");
  if (operands.length !== 1 || operands[0].startsWith("-")) throw new Refusal(usage, 2);
  const [version] = operands;
  if (!versionPattern.test(version)) throw new Refusal(`${JSON.stringify(version)} is not X.Y.Z`);
  return tag ? tagRelease(version) : prepare(version);
}

try {
  process.stdout.write(`${main(process.argv.slice(2))}\n`);
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  process.stderr.write(`${error.status === 2 ? "" : "refused: "}${error.message}\n`);
  process.exit(error.status);
}
