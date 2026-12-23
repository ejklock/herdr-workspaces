// Which card the chat's input area draws and what it says it attached, drawn alone over the kit's stand-ins: the input card
// or, in its place, the request of the terminal the card acts for, and how many sub-agents its status line counts.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Palette } from "@herdr-ade/look";
import { elementTree, type ElementNode } from "@herdr-ade/view-program/testing";
import type { FocusHandle } from "gpui-kit";
import type { TextareaState } from "gpui-base";
import type { AgentRequest, SubAgent } from "@herdr-ade/agent-port";
import type { SessionState } from "#chat-view/session.ts";
import type { Card } from "#ui/composer/store.ts";
import type { KeyboardHolder } from "#ui/conversation/keyboard.ts";
import { initialModel, type Model } from "#ui/conversation/model.ts";
import type { Presses } from "#ui/conversation/view/presses.ts";
import { resetBench } from "./bench-mounted.ts";
import { idOf, says } from "./card-driver.ts";

const { TextareaState: Field } = await import("./bench-base.ts");
const { inputArea, queuedArea } = await import("#ui/conversation/view/input-area.ts");

afterEach(resetBench);

const LOOK = { palette: new Palette({ foreground: "#101010" }), width: 960 } as const;
const VIEW = { kind: "conversation", turns: [] } as unknown as Extract<SessionState, { kind: "conversation" }>;

const card: Card = {
  button: "send",
  enabled: true,
  stopping: false,
  stopWaits: false,
  state: "Idle",
  hint: undefined,
  shell: false,
  error: undefined,
  chips: [],
  notice: undefined,
  held: undefined,
  mode: "steer",
  switchable: false,
  queued: [],
};

const PERMISSION: AgentRequest = {
  kind: "permission",
  title: "Bash command",
  detail: undefined,
  subject: ["ls"],
  question: "Do you want to proceed?",
  options: [],
  cursor: undefined,
  same: "p",
};

/** The model while the agent of a terminal waits on a permission. */
const asked = (terminal: string): Model => ({
  ...initialModel,
  request: {
    ...initialModel.request,
    shown: {
      terminal,
      request: PERMISSION,
      choice: { same: "p", highlighted: 0, ticked: [] },
    },
  },
});

/** What the area draws while the card acts for `terminal`: each element, and what the frame was told is attached. */
function area(terminal: string | undefined, model: Model, states: readonly SubAgent["state"][] = []) {
  const attached: KeyboardHolder[] = [];
  const field = Field.new() as unknown as TextareaState;
  const focus = {} as FocusHandle;
  const parts = {
    frame: { attach: (holder: KeyboardHolder) => void attached.push(holder) },
    between: { terminal: () => terminal },
    keyboard: { field: { state: () => field }, menu: focus, request: focus, ownField: field },
    session: { folder: () => undefined, subAgents: () => states.map((state) => ({ state }) as SubAgent) },
    composer: { card: () => card },
    presses: {} as Presses,
    ticking: (_key: string, read: () => string) => read(),
  };
  const drawn = [...queuedArea(parts, model, LOOK), ...inputArea(parts, model, VIEW, LOOK)];
  return { drawn: drawn.map((element) => elementTree(element) as ElementNode), attached };
}

describe("the card the input area draws", () => {
  it("is the request of the terminal it acts for", () => {
    const { drawn, attached } = area("t1", asked("t1"));
    assert.deepEqual([drawn.map(idOf), attached], [["chat-request"], ["request"]]);
  });

  it("is the input card while the request shown is another terminal's", () => {
    const { drawn, attached } = area("t1", asked("t2"));
    assert.deepEqual([drawn.map(idOf), attached], [["chat-card"], ["field"]]);
  });

  it("is none, with nothing attached, while it acts for no terminal", () => {
    const { drawn, attached } = area(undefined, asked("t1"));
    assert.deepEqual([drawn, attached], [[], []]);
  });

  it("counts the sub-agents that run, not those that ended", () => {
    const { drawn } = area("t1", initialModel, ["running", "done", "running"]);
    assert.ok(drawn[0] !== undefined && says(drawn[0], "2 sub-agents running"));
  });
});
