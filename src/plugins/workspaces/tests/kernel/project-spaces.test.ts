import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { projectPlaces, projectSpaces } from "#kernel/project-spaces.ts";

const space = (id: string, folder: string, machine: string | null = null) => ({
  id,
  folder,
  machine,
  tabs: [{ id: `tab-${id}` }],
});
const SPACES = [space("a", "/w/app"), space("b", "/w/app-fix"), space("c", "/w/site", "box"), space("d", "")];

const work = (panes: readonly { pane: string; tab: string; cwd?: string | null; mod?: string }[] = []) => ({
  panes,
  chatPanes: undefined as unknown,
});

describe("the places to look at for the project in focus", () => {
  it("are its own and the ones of the spaces with an agent, shown as a chat or not", () => {
    const chat = work([{ pane: "p1", tab: "tab-c", mod: "chat-view" }]);
    assert.deepEqual(projectPlaces("a", SPACES, chat, [{ space: "a" }], undefined), [
      { space: "a", on: null, folder: "/w/app", repo: undefined },
      { space: "c", on: "box", folder: "/w/site", repo: undefined },
    ]);
    assert.deepEqual(projectPlaces("b", SPACES, work(), [], undefined), [
      { space: "b", on: null, folder: "/w/app-fix", repo: undefined },
    ]);
  });

  it("are the folder the space's first terminal is in now, else the space's own", () => {
    const panes = [
      { pane: "p1", tab: "tab-a", cwd: null },
      { pane: "p2", tab: "tab-a", cwd: "/w/app/src" },
      { pane: "p3", tab: "tab-a", cwd: "/tmp" },
      { pane: "p4", tab: "gone", cwd: "/x" },
    ];
    assert.deepEqual(projectPlaces("a", SPACES, work(panes), [], undefined), [
      { space: "a", on: null, folder: "/w/app/src", repo: undefined },
    ]);
  });

  it("are the terminal behind a chat, whose folder Herdr does not say, not the folder the space was opened from", () => {
    const chat = {
      panes: [
        { pane: "p1", tab: "tab-c", mod: "chat-view" },
        { pane: "p2", tab: "tab-c", cwd: "/tmp" },
      ],
      chatPanes: [["p1", "box/t1"]],
    };
    assert.deepEqual(projectPlaces("a", SPACES, chat, [], undefined)[1], {
      space: "c",
      on: "box",
      terminal: "box/t1",
      repo: undefined,
    });
  });

  it("are not the folder a space was opened from once its repository is known, as while its agent turns into a chat", () => {
    const parked = work([{ pane: "p1", tab: "tab-b", mod: "editor" }]);
    const placed = (repos: unknown) => projectPlaces("b", SPACES, parked, [], repos);
    assert.deepEqual(placed({ b: "app" }), [{ space: "b", on: null, repo: "app" }]);
    assert.deepEqual(placed({}), [{ space: "b", on: null, folder: "/w/app-fix", repo: undefined }]);
  });

  it("say the repository each was last known to be at", () => {
    const repos = { a: "app", b: 1 };
    const places = projectPlaces("a", SPACES, work(), [{ space: "b" }], repos);
    assert.deepEqual(
      places.map(({ space: id, repo }) => [id, repo]),
      [
        ["a", "app"],
        ["b", undefined],
      ],
    );
  });

  it("leave out a space with no folder", () => {
    assert.deepEqual(projectPlaces("d", SPACES, work(), [{ space: "gone" }], undefined), []);
  });
});

describe("the spaces of the project in focus", () => {
  const repos = { b: "app", c: "site", a: "app" };

  it("are the shown one first, and the others at the same repository", () => {
    assert.deepEqual(projectSpaces("a", repos), ["a", "b"]);
    assert.deepEqual(projectSpaces("b", repos), ["b", "a"]);
    assert.deepEqual(projectSpaces("c", repos), ["c"]);
  });

  it("are the shown one alone while its repository is unknown, or what is shared is no record of names", () => {
    assert.deepEqual(projectSpaces("d", repos), ["d"]);
    for (const shared of [undefined, null, "app", 1, { a: null, b: null }, { a: 1, b: 1 }])
      assert.deepEqual(projectSpaces("a", shared), ["a"]);
  });
});
