// Which handle holds the keyboard, over models built from the program's first one.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { keyboardHolder, type KeyboardHolder } from "#ui/conversation/keyboard.ts";
import { initialModel, type Model } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";

const CALL = "call-1";

const inPane: Model = { ...initialModel, app: { ...initialModel.app, options: { subagents_view: "pane" } } };
const inChat: Model = { ...initialModel, app: { ...initialModel.app, options: { subagents_view: "chat" } } };

const asked = (model: Model): Model => ({
  ...model,
  request: {
    ...model.request,
    shown: {
      terminal: "t1",
      request: {
        kind: "question",
        tabs: [{ label: "Parser", answered: false }],
        tab: 0,
        text: "Which parser?",
        multiple: false,
        options: [],
        ownAnswer: false,
        ownOpen: false,
        cursor: undefined,
        same: "parser",
      },
      choice: { same: "parser", highlighted: 0, ticked: [] },
    },
  },
});

const viewing = (model: Model, shown: string | undefined, pinned?: string): Model => ({
  ...model,
  subAgent: { ...model.subAgent, shown, pinned },
});

const chosen = (model: Model, callId: string | undefined): Model =>
  update(model, { type: "subAgent", msg: { type: "choose", callId } })[0];

const CASES: readonly { name: string; model: Model; holder: KeyboardHolder }[] = [
  { name: "nothing is shown over the conversation", model: inPane, holder: "field" },
  { name: "a request is shown", model: asked(inChat), holder: "request" },
  { name: "a sub-agent is shown in place of the pane", model: viewing(inPane, CALL), holder: "pane" },
  { name: "a request is shown while a sub-agent is", model: asked(viewing(inPane, CALL)), holder: "request" },
  { name: "a sub-agent is shown in the chat", model: viewing(inChat, CALL), holder: "field" },
  { name: "the options name no place for sub-agents", model: viewing(initialModel, CALL), holder: "field" },
  {
    name: "the pane was opened for a sub-agent it does not show",
    model: viewing(inPane, undefined, CALL),
    holder: "field",
  },
  { name: "the pane was opened for the sub-agent it shows", model: viewing(inPane, CALL, CALL), holder: "field" },
  { name: "a sub-agent was just chosen", model: chosen(inPane, CALL), holder: "pane" },
  { name: "the main agent was just chosen again", model: chosen(chosen(inPane, CALL), undefined), holder: "field" },
];

describe("the holder of the keyboard", () => {
  for (const { name, model, holder } of CASES)
    it(`is the ${holder} handle when ${name}`, () => {
      assert.equal(keyboardHolder(model), holder);
    });
});
