import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { projectsRootOf } from "#port/transcript-path.ts";

describe("the folder the helper reads from", () => {
  it("is the projects folder the transcript's folder sits in", () => {
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      "/home/u/.claude/projects",
    );
    assert.equal(projectsRootOf("/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl"), "/projects");
    assert.equal(
      projectsRootOf("/root/.claude-work/projects/-a-b/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      "/root/.claude-work/projects",
    );
  });

  it("is the projects folder of the session a sub-agent's transcript sits under", () => {
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001/subagents/agent-a1b2.jsonl"),
      "/home/u/.claude/projects",
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001/other/agent-a1b2.jsonl"),
      undefined,
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001/subagents/notes.jsonl"),
      undefined,
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/other/-work/0aaaaaaa-0000-4000-8000-000000000001/subagents/agent-a1b2.jsonl"),
      undefined,
    );
  });

  it("refuses `..` only as a whole path segment, not inside a folder name", () => {
    assert.equal(
      projectsRootOf("/home/u/a..b/.claude/projects/-w/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      "/home/u/a..b/.claude/projects",
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-wo..rk/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      "/home/u/.claude/projects",
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/../projects/-w/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      undefined,
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-w/../0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      undefined,
    );
  });
});
