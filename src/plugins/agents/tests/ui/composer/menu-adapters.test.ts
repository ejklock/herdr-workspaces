// The completion menu's commands as the root program reaches them: a list read asks the session and answers a message whatever
// it comes to, and a pick writes into the composer's field only while the field still holds what the pick was made from. The
// session is a fake that answers, rejects or waits, and the field a fake that records what it was told; neither the kit nor
// Herdr is imported.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import { menuAdapters } from "#adapters/composer.ts";
import type { MenuCommand, MenuSeen } from "#ui/composer/model.ts";
import type { Msg } from "#ui/conversation/model.ts";
import { recordingField } from "./recording-field.ts";

const NOW = 5_000;
const after: MenuSeen = { terminal: "t1", draft: "/clear ", caret: 7, now: NOW };

const commands: CommandsAnswer = { kind: "commands", commands: [{ name: "clear" }] };
const files: FilesAnswer = { kind: "files", paths: ["a.ts"], cut: false };

/** The adapters over a session that answers what it is given, a field and a store that record what they were told. */
function adapters(
  over: {
    commands?: () => Promise<CommandsAnswer>;
    files?: () => Promise<FilesAnswer>;
    field?: ReturnType<typeof recordingField>;
    clock?: () => number;
    edit?: (terminal: string, text: string) => void;
  } = {},
) {
  const field = over.field ?? recordingField({ holds: "t1", text: "/" });
  const reports: string[] = [];
  const edits: string[] = [];
  const built = menuAdapters({
    lists: {
      commands: over.commands ?? (() => Promise.resolve(commands)),
      files: over.files ?? (() => Promise.resolve(files)),
    },
    field: field.field,
    store: {
      edit: over.edit ?? ((terminal, text) => void edits.push(`${terminal} ${JSON.stringify(text)}`)),
    },
    seen: () => after,
    now: over.clock ?? (() => NOW),
    report: (message) => void reports.push(message),
  });
  return { built, field, reports, edits };
}

const run = (built: ReturnType<typeof menuAdapters>, command: MenuCommand): Promise<unknown> | unknown =>
  (built[command.type] as (cmd: MenuCommand) => unknown)(command);

const READ_COMMANDS: MenuCommand = {
  type: "composer.readList",
  ticket: { kind: "command", terminal: "t1", token: 4 },
};
const READ_FILES: MenuCommand = { type: "composer.readList", ticket: { kind: "file", terminal: "t1", token: 5 } };
const PICK: MenuCommand = { type: "composer.pickRow", terminal: "t1", from: "/", text: "/clear ", caret: 7 };

const answered = (ticket: MenuCommand & { type: "composer.readList" }, answer: CommandsAnswer | FilesAnswer): Msg => ({
  type: "composer",
  msg: { type: "menuAnswered", ticket: ticket.ticket, answer, now: NOW },
});

describe("the adapters of the menu's commands", () => {
  it("has an adapter for every command and no other", () => {
    assert.deepEqual(new Set(Object.keys(adapters().built)), new Set([READ_COMMANDS.type, PICK.type]));
  });
});

describe("a list read", () => {
  it("asks the session for the commands and answers them with the time they came", async () => {
    let time = 100;
    const { built } = adapters({
      commands: () => {
        time = NOW;
        return Promise.resolve(commands);
      },
      clock: () => time,
    });
    assert.deepEqual(await run(built, READ_COMMANDS), answered(READ_COMMANDS as never, commands));
  });

  it("asks the session for the files for a file ticket", async () => {
    const { built } = adapters({ commands: () => Promise.reject(new Error("asked the commands")) });
    assert.deepEqual(await run(built, READ_FILES), answered(READ_FILES as never, files));
  });

  it("answers that it could not read, with why, when the read rejects, and writes why to the log", async () => {
    const { built, reports } = adapters({ commands: () => Promise.reject(new Error("the agent went away")) });
    assert.deepEqual(
      await run(built, READ_COMMANDS),
      answered(READ_COMMANDS as never, { kind: "unknown", reason: "the agent went away" }),
    );
    assert.deepEqual(reports, ['The command "composer.readList" failed: Error: the agent went away']);
  });

  it("answers that it could not read when a files read rejects with something that is no error", async () => {
    const { built } = adapters({ files: () => Promise.reject("no folder") });
    assert.deepEqual(
      await run(built, READ_FILES),
      answered(READ_FILES as never, { kind: "unknown", reason: "no folder" }),
    );
  });
});

describe("a pick", () => {
  it("writes the text and the caret into the field that still holds what it was made from, and keeps the draft", async () => {
    const { built, field, edits } = adapters();
    assert.deepEqual(run(built, PICK), {
      type: "composer",
      msg: { type: "menuPicked", landed: true, seen: after },
    });
    assert.equal(field.field.value(), "/clear ");
    assert.equal(field.field.caret(), 7);
    assert.deepEqual(edits, ['t1 "/clear "']);
    assert.deepEqual(field.told, ['set "/clear " 7', "focus"]);
  });

  it("is dropped, with why written to the log, when the write into the field throws", () => {
    const recording = recordingField({ holds: "t1", text: "/" });
    const field = {
      ...recording,
      field: {
        ...recording.field,
        set: () => {
          throw new Error("the field is gone");
        },
      },
    };
    const { built, reports, edits } = adapters({ field });
    let answer: unknown;
    assert.doesNotThrow(() => void (answer = run(built, PICK)));
    assert.deepEqual(answer, { type: "composer", msg: { type: "menuPicked", landed: false, seen: after } });
    assert.deepEqual(reports, ['The command "composer.pickRow" failed: Error: the field is gone']);
    assert.deepEqual(edits, []);
  });

  it("is dropped, with why written to the log, when keeping the draft throws", () => {
    const { built, reports } = adapters({
      edit: () => {
        throw new Error("the store is full");
      },
    });
    let answer: unknown;
    assert.doesNotThrow(() => void (answer = run(built, PICK)));
    assert.deepEqual(answer, { type: "composer", msg: { type: "menuPicked", landed: false, seen: after } });
    assert.deepEqual(reports, ['The command "composer.pickRow" failed: Error: the store is full']);
  });

  it("is dropped, writing nothing, when the field holds another terminal's draft", () => {
    const field = recordingField({ holds: "t2", text: "/" });
    const { built, edits } = adapters({ field });
    assert.deepEqual(run(built, PICK), { type: "composer", msg: { type: "menuPicked", landed: false, seen: after } });
    assert.deepEqual(field.told, []);
    assert.deepEqual(edits, []);
  });

  it("is dropped, writing nothing, when the field's text moved on since the pick was made", () => {
    const field = recordingField({ holds: "t1", text: "/cl" });
    const { built, edits } = adapters({ field });
    assert.deepEqual(run(built, PICK), { type: "composer", msg: { type: "menuPicked", landed: false, seen: after } });
    assert.equal(field.field.value(), "/cl");
    assert.deepEqual(edits, []);
  });
});
