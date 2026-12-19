// The prompt port: what a terminal's agent has in the line where a person types, whatever the agent. Each agent's
// adapter reads that from the text of the terminal's screen, so the chat names no agent and never parses a screen
// itself; a new agent needs only a new adapter.

/**
 * What the prompt holds: nothing, text a person typed and did not send, or something the adapter cannot tell (no prompt
 * on the screen, a dialog, a screen it does not know).
 *
 * A draft's `text` is the whole draft, its lines joined by line breaks; a screen shows a draft that is longer than the
 * line wrapped, and a visual wrap counts as a line break, so the text cannot tell the two apart. `appendable` is false
 * when the agent reads the draft by its start (a shell command, a slash command), so a message put after it would
 * change what is submitted; only the adapter knows those starts, and the chat never looks at the text for them.
 *
 * `box` is the exact value of the prompt's box as the screen draws it, rows as drawn, with nothing left out: a draft
 * and the same draft followed by an empty row have alike texts and different boxes. It is for comparing two readings
 * for equality and nothing else; only the adapter derives it, and the chat never looks inside it. A reading that
 * cannot tell has no box, so it is never taken for a change or for a likeness.
 */
export type PromptReading =
  | { kind: "empty"; box: string }
  | { kind: "draft"; text: string; appendable: boolean; box: string }
  | { kind: "unknown" };

/**
 * Reads the prompt off a terminal's screen.
 *
 * @param {string} screen - The screen's text, as `hc read` prints it.
 * @returns {PromptReading} What the prompt holds.
 */
export type ReadPrompt = (screen: string) => PromptReading;
