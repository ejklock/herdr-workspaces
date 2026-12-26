// Test design: the header looking up which repository each space is at while a project is in focus, driven through the chrome's
// public entry, with the answers git gives sent back as messages.
//
// | Case      | Scenario                                                  | Asserts                                              |
// | looks     | spaces at two folders, two spaces at one, one more later  | one look for each folder, and none twice             |
// | sharing   | the answers, one that changes nothing                     | the repositories by space, shared only when changed  |
// | moving    | a space moves to a folder known, unknown, or that fails   | the last repository known holds until git answers    |
// | restart   | an earlier run's value, one local answer of three         | the value holds for the spaces with no answer        |
// | chat      | a terminal behind a chat, that goes to its pane and back  | one look at the terminal for each time it is a chat  |
// | no answer | a folder in no repository; one that could not be asked    | the first is final; the second waits for the tick    |
// | focus     | out of focus and back                                     | nothing shared, nothing asked again                  |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SPACE_REPOS_KEY } from "#kernel/project-spaces.ts";
import { driveUpdate } from "@herdr-ade/view-program/testing";
import { chromeOver, commandsOf, hostState, mountChrome } from "./rig.ts";

/** Where a space is, with the repository that is shared for it when the host is read. */
const at = (space: string, folder: string, repo?: string, on: string | null = null) => ({ space, on, folder, repo });
const read = (...places: object[]) => ({ type: "placesRead", places });
const key = (folder: string, on: string | null = null) => JSON.stringify([on, folder]);
const look = (folder: string, on: string | null = null) => ({ type: "lookAtRepo", key: key(folder, on), on, folder });
const looked = (folder: string, repo: string | null | undefined) => ({ type: "repoLooked", key: key(folder), repo });
const shares = (value: object) => ({ type: "setShared", key: SPACE_REPOS_KEY, value });
const asked = (...msgs: object[]) => commandsOf({ header: true }, msgs);

const RETRY = { type: "looksDue" };
const MAIN = at("a", "/w/app");
const TREE = at("b", "/w/app-fix");

describe("the repositories the header looks up in focus", () => {
  it("are asked for once for each folder and machine", () => {
    assert.deepEqual(asked(read(MAIN, TREE, at("c", "/w/app"), at("d", "/w/app", undefined, "box"))), [
      look("/w/app"),
      look("/w/app-fix"),
      look("/w/app", "box"),
    ]);
    assert.deepEqual(asked(read(MAIN), read(MAIN, TREE)), [look("/w/app"), look("/w/app-fix")]);
  });

  it("are shared by space as the answers come, and not again when nothing changed", () => {
    const all = asked(
      read(MAIN, TREE),
      looked("/w/app", "app"),
      read(at("a", "/w/app", "app"), TREE),
      looked("/w/app-fix", "app"),
      read(at("b", "/w/app-fix", "app"), at("a", "/w/app", "app")),
    );
    assert.deepEqual(all.slice(2), [shares({ a: "app" }), shares({ a: "app", b: "app" })]);
  });

  it("follow a space that moves to a folder already known", () => {
    const moved = asked(read(at("a", "/w/site")), looked("/w/site", "site"), read(at("b", "/w/site", "app")));
    assert.deepEqual(moved.at(-1), shares({ b: "site" }));
  });

  it("stay as they were for a space that moves, until git answers for the new folder", () => {
    const known = [read(MAIN), looked("/w/app", "app")];
    const inside = read(at("a", "/w/app/src", "app"));
    assert.deepEqual(asked(...known, inside).slice(2), [look("/w/app/src")]);
    assert.deepEqual(asked(...known, inside, looked("/w/app/src", undefined)).slice(2), [look("/w/app/src")]);
    assert.deepEqual(asked(...known, inside, looked("/w/app/src", "app")).slice(2), [look("/w/app/src")]);
    assert.deepEqual(asked(...known, inside, looked("/w/app/src", "lib")).slice(3), [shares({ a: "lib" })]);
    assert.deepEqual(asked(...known, inside, looked("/w/app/src", null)).slice(3), [shares({})]);
  });

  it("keep what an earlier run shared for the spaces git has not answered for", () => {
    const again = asked(
      read(at("a", "/w/app", "app"), at("b", "/w/app-fix", "app"), at("c", "/w/site", "old")),
      looked("/w/site", "site"),
    );
    assert.deepEqual(again.slice(3), [shares({ a: "app", b: "app", c: "site" })]);
  });

  it("name none for a folder in no repository, which is not asked for again", () => {
    const none = asked(read(MAIN, TREE), looked("/w/app-fix", null), read(MAIN), RETRY, read(MAIN, TREE));
    assert.deepEqual(none.slice(2), []);
  });

  it("are asked for again on the tick alone when git could not be asked", () => {
    const failed = [read(TREE), looked("/w/app-fix", undefined), read(MAIN, TREE)];
    assert.deepEqual(asked(...failed), [look("/w/app-fix"), look("/w/app")]);
    assert.deepEqual(asked(...failed, RETRY, RETRY).slice(2), [look("/w/app-fix")]);
    assert.deepEqual(asked(...failed, read(MAIN), RETRY).slice(2), [], "a folder no space is at any more");
  });

  it("are asked for once by the terminal behind a chat, and again once it was back in its pane", () => {
    const chat = (repo?: string) => ({ space: "a", on: "box", terminal: "box/t1", repo });
    const chatKey = "terminal box/t1";
    const chatLook = { type: "lookAtRepo", key: chatKey, on: "box", terminal: "box/t1" };
    const answer = { type: "repoLooked", key: chatKey, repo: "app" };
    const once = asked(read(chat()), answer, read(chat("app"), MAIN), read(chat("app")));
    assert.deepEqual(once, [chatLook, shares({ a: "app" }), look("/w/app")]);
    const moved = asked(read(chat()), answer, read(at("a", "/w/site", "app", "box")), read(chat("app")));
    assert.deepEqual(moved.slice(2), [look("/w/site", "box"), chatLook]);
  });

  it("keep the repository of a space no pane of which says where it works, and ask nothing for it", () => {
    const nowhere = { space: "b", on: null, repo: "app" };
    assert.deepEqual(asked(read(nowhere)), []);
    const other = asked(read(nowhere, MAIN), looked("/w/app", "app"));
    assert.deepEqual(other, [look("/w/app"), shares({ b: "app", a: "app" })]);
  });

  it("take no late answer about a terminal that is no longer behind a chat, and ask again when it is", () => {
    const chat = { space: "a", on: "box", terminal: "box/t1", repo: "app" };
    const chatLook = { type: "lookAtRepo", key: "terminal box/t1", on: "box", terminal: "box/t1" };
    const says = (repo?: string) => ({ type: "repoLooked", key: "terminal box/t1", repo });
    const site = at("a", "/w/site", "app", "box");
    const siteLook = look("/w/site", "box");
    assert.deepEqual(asked(read(chat), read(site), says("app"), read(chat)), [chatLook, siteLook, chatLook]);
    assert.deepEqual(asked(read(chat), read(site), read(chat)), [chatLook, siteLook, chatLook]);
    assert.deepEqual(asked(read(chat), says(undefined), read(site), read(chat)), [chatLook, siteLook, chatLook]);
  });

  it("tick only while a look waits to be made again in focus", () => {
    const { program } = chromeOver();
    const ticksAfter = (props: object, ...msgs: object[]) => {
      const { model } = driveUpdate(program.update as never, program.init(props)[0], msgs);
      return program
        .subscriptions(model as never)
        .flatMap((sub) => (sub.kind === "tick" ? [[sub.ms, sub.toMsg()]] : []));
    };
    const failed = [read(TREE), looked("/w/app-fix", undefined)];
    assert.deepEqual(ticksAfter({ header: true }, read(TREE)), []);
    assert.deepEqual(ticksAfter({ header: true }, ...failed), [[60_000, RETRY]]);
    assert.deepEqual(ticksAfter({ header: true }, ...failed, RETRY), [], "asked again and not answered yet");
    assert.deepEqual(ticksAfter({ header: true }, ...failed, read()), [], "out of focus");
  });

  it("stay shared out of focus, and nothing is asked for on the way back", () => {
    const back = asked(read(MAIN), looked("/w/app", "app"), read(), read(at("a", "/w/app", "app")));
    assert.deepEqual(back, [look("/w/app"), shares({ a: "app" })]);
  });

  it("are read by the header alone", () => {
    const state = { ...hostState(), places: [MAIN] };
    const looks = (props: object) =>
      mountChrome(props, state).seen.filter((command) => (command as { type: string }).type === "lookAtRepo");
    assert.deepEqual(looks({ header: true }), [look("/w/app")]);
    assert.deepEqual([...looks({ footer: true }), ...looks({})], []);
  });
});
