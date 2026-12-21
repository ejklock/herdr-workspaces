// An image pasted into the chat's field reaches the agent's own prompt as Ctrl+V, which leaves the agent's token in its
// prompt; what is typed in the field after it and sent goes out behind the token, driven through the mounted chat view the
// way a person does it.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readClaudeCodePrompt } from "@herdr-ade/agent-claude-code";
import { drawn, drawnUntil, hcCalls, program, prompt, resetBench } from "./bench-mounted.ts";
import { ClaudePrompt } from "./claude-prompt.ts";
import { click, enter, fieldOf, interrupts, openChat, quiet, sends, type, works, type Chat } from "./card-driver.ts";

afterEach(resetBench);

/** A chat on an idle agent whose prompt is the model's, after the person pasted an image into the field and the agent attached it. */
async function afterImagePaste(status = "idle"): Promise<{ chat: Chat; agent: ClaudePrompt }> {
  const agent = new ClaudePrompt();
  prompt.reader = readClaudeCodePrompt;
  program.answers = agent.answers;
  const chat = await openChat(status);
  fieldOf(chat).handlers.get("paste_other")?.({}, chat.cx);
  await drawnUntil(chat.view, chat.cx, () => agent.images > 0);
  assert.equal(agent.text, "[Image #1] ", "the agent's prompt does not hold the image's token");
  return { chat, agent };
}

/** Draws until the card says what it has to say about the typed text: a send went out or the card offers Send anyway. */
const answered = (chat: Chat, agent: ClaudePrompt) => (): boolean =>
  agent.submitted.length > 0 || works(drawn(chat.view, chat.cx), "Send anyway");

describe("a message typed after an image pasted into the field", () => {
  it("goes out once behind the image's token on Enter", async () => {
    const { chat, agent } = await afterImagePaste();
    type(chat, "describe it");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, answered(chat, agent));
    await quiet(chat);
    assert.deepEqual(agent.submitted, ["[Image #1] \ndescribe it"]);
    assert.equal(sends().length, 1);
    assert.deepEqual(interrupts(), []);
  });

  it("goes out once behind the image's token on the Send button", async () => {
    const { chat, agent } = await afterImagePaste();
    type(chat, "describe it");
    click(chat, "Send");
    await drawnUntil(chat.view, chat.cx, answered(chat, agent));
    await quiet(chat);
    assert.deepEqual(agent.submitted, ["[Image #1] \ndescribe it"]);
    assert.equal(sends().length, 1);
  });

  it("goes out once when Enter is pressed twice", async () => {
    const { chat, agent } = await afterImagePaste();
    type(chat, "describe it");
    enter(chat);
    enter(chat);
    await drawnUntil(chat.view, chat.cx, answered(chat, agent));
    await quiet(chat);
    assert.deepEqual(agent.submitted, ["[Image #1] \ndescribe it"]);
    assert.equal(sends().length, 1);
  });

  it("never interrupts the agent, whatever the card shows", async () => {
    const { chat, agent } = await afterImagePaste();
    type(chat, "describe it");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, answered(chat, agent));
    await quiet(chat);
    assert.equal(
      hcCalls.some((call) => call[0] === "interrupt"),
      false,
    );
  });
});
