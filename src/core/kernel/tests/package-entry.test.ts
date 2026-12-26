import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as byPackageName from "@herdr-ade/kernel";
import * as byOwnAlias from "#kernel/index.ts";

const EXPORTS = new Set([
  "CHAT_FOLDERS_SHARED",
  "CHAT_PANES_SHARED",
  "LAST_FILES_SHARED",
  "LogWriter",
  "agentTurnsOf",
  "joinedLastFiles",
  "lastFileOf",
  "localMachines",
  "machineToReach",
  "parseChatFolders",
  "parseChatPanePairs",
  "shownAgentStatus",
  "withChatFolder",
  "withLastFile",
  "withoutLastFile",
]);

describe("the kernel package entry", () => {
  it("resolves by the package name through the workspace link", () => {
    assert.deepEqual(new Set(Object.keys(byPackageName)), EXPORTS);
  });

  it("resolves a module of its own through the # alias", () => {
    assert.deepEqual(new Set(Object.keys(byOwnAlias)), EXPORTS);
  });

  it("reaches the same module by name and by alias", () => {
    assert.equal(byPackageName, byOwnAlias);
  });
});
