// What a draw reads before it runs, from the model it is about to show and from what the host lends: what the session is
// told the chat sees, what the input card's field is asked to say, and the messages not yet shown. The model given is the
// one the readings before have already changed, so nothing here is a draw late. Pure: it imports no Herdr and no kit.
import { subAgentsOf } from "@herdr-ade/agent-port";
import { shownOf, type PendingMessage } from "#chat-view/pending.ts";
import { shownTerminalOf } from "#chat-view/shown.ts";
import type { TerminalRow } from "#chat-view/state.ts";
import { viewingPlaceholder } from "#chat-view/subagent-lines.ts";
import type { ComposerField } from "#ui/composer/field.ts";
import type { FieldSeen } from "#ui/composer/model.ts";
import { enterModifier, fieldPlaceholder, type Composer } from "#ui/composer/store.ts";
import type { Model, Seen } from "#ui/conversation/model.ts";
import { agentNameOf, cardTerminalOf, shownTerminal } from "#ui/conversation/target.ts";

/** What the readings take besides the model. */
export type ReadingParts = {
  readonly field: Pick<ComposerField, "holds" | "value" | "placeholder">;
  readonly composer: Pick<Composer, "card" | "pendingRows">;
  /** Every terminal of the app, parked ones included. */
  readonly rows: () => readonly TerminalRow[];
  /** The machines last listed as running on this computer; undefined until a listing answered. */
  readonly local: () => ReadonlySet<string> | undefined;
  /** The key of the session's due period; undefined while no recheck is due. */
  readonly recheckDue: () => number | undefined;
};

/** The readings a draw takes with the model it is about to show. */
export type DrawReadings = {
  /** What the chat sees of the app, which the session is told after a draw. */
  readonly seen: (model: Model) => Seen;
  /** What decides the field's text and placeholder, and what the field is now. */
  readonly fieldSeen: (model: Model) => FieldSeen;
  /** The messages sent that the conversation does not show yet, in the order sent, as the clock judges them now. */
  readonly pending: (model: Model) => readonly PendingMessage[];
};

/**
 * What the empty field should say: what the card's state calls for, or a sub-agent's viewing line while one is viewed.
 * Herdr gives a field its placeholder when it is made, so a new text is a new field. A terminal that left the app's list
 * names no program, while the lists may still say its status: no text is asked for then, and the field stays as it is.
 *
 * @param {Model} model - The model about to be drawn, with the app as this draw read it.
 * @param {ReadingParts} parts - The field, whose terminal the card acts for, and the composer, which answers the card.
 * @returns {string | undefined} The placeholder; undefined while the chat is not laid out, shows no conversation, or
 *   shows or acts for no terminal.
 */
function wantedPlaceholder(model: Model, { field, composer }: ReadingParts): string | undefined {
  const { session, subAgent } = model;
  const terminal = cardTerminalOf(model, field.holds());
  if (!model.laidOut || terminal === undefined || session.kind !== "conversation") return undefined;
  if (shownTerminal(model) === undefined) return undefined;
  const viewed = subAgentsOf(session.turns).find((agent) => agent.callId === subAgent.shown);
  if (viewed !== undefined) return viewingPlaceholder(viewed.agentType);
  return fieldPlaceholder(composer.card(terminal, model.app.status), agentNameOf(model), enterModifier(model.macOS));
}

/**
 * The readings a draw takes with the model it is about to show.
 *
 * @param {ReadingParts} parts - The field, the composer, the app's terminals and the session's due period.
 * @returns {DrawReadings} The readings; none keeps anything between two calls.
 */
export function drawReadings(parts: ReadingParts): DrawReadings {
  const { field, composer } = parts;
  return {
    seen: ({ terminal, laidOut }) => {
      const terminals = parts.rows();
      return {
        shown: laidOut ? shownTerminalOf({ terminal, terminals, local: parts.local() }) : undefined,
        open: terminals.map((row) => row.address),
        recheck: parts.recheckDue(),
      };
    },
    fieldSeen: (model) => ({
      shown: model.laidOut ? shownTerminal(model)?.terminal : undefined,
      conversation: model.session.kind === "conversation",
      placeholder: wantedPlaceholder(model, parts),
      field: { terminal: field.holds(), text: field.value(), placeholder: field.placeholder() },
    }),
    pending: (model) => {
      const terminal = cardTerminalOf(model, field.holds());
      if (terminal === undefined || model.session.kind !== "conversation") return [];
      return composer.pendingRows(terminal, shownOf(model.session));
    },
  };
}
