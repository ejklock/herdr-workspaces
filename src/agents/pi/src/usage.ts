// The usage Pi records in its session file, summed on the Herdr side: every assistant message line carries the tokens
// of its call and the cost Pi priced it at, in dollars, so nothing is priced here. Lines may come in any order (the
// newest window first, then earlier pages), so the sums never depend on order and the model is the one of the line
// written last. Pure: it runs nothing.
import type { FollowLine, TokenTally } from "@herdr-ade/agent-port";

/** What Pi's session file says of its usage so far; each part is null until a line tells it. */
export type PiUsage = { model: string | null; tokens: TokenTally | null; costUsd: number | null };

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isName = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** What one line tells: the model it names, the tokens and the cost of a reply. */
type LineUsage = { model: string | undefined; tokens: TokenTally | undefined; costUsd: number | undefined };

const parsed = (text: string): Fields | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    return isFields(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

/** The tokens of a reply's usage, when all four counts are whole and not negative numbers. */
const tokensOf = (usage: Fields): TokenTally | undefined => {
  const { input, output, cacheRead, cacheWrite } = usage;
  return isCount(input) && isCount(output) && isCount(cacheRead) && isCount(cacheWrite)
    ? { input, output, cacheRead, cacheWrite }
    : undefined;
};

/** The cost Pi recorded for a reply, in dollars. */
const costOf = (usage: Fields): number | undefined => {
  const cost = usage.cost;
  return isFields(cost) && isCount(cost.total) ? cost.total : undefined;
};

/**
 * What one line of a Pi session file tells of the usage.
 *
 * @param {string} text - The line.
 * @returns {LineUsage | undefined} The model of a reply or a model change, and a reply's tokens and cost; undefined for a
 *   line that tells nothing of them.
 */
function usageOfLine(text: string): LineUsage | undefined {
  const line = parsed(text);
  if (line === undefined) return undefined;
  if (line.type === "model_change")
    return isName(line.modelId) ? { model: line.modelId, tokens: undefined, costUsd: undefined } : undefined;
  return line.type === "message" && isFields(line.message) ? usageOfReply(line.message) : undefined;
}

/**
 * What a message tells of the usage when it is the agent's reply.
 *
 * @param {Fields} message - The line's `message`.
 * @returns {LineUsage | undefined} The reply's model, tokens and cost; undefined for a message of another role.
 */
function usageOfReply(message: Fields): LineUsage | undefined {
  if (message.role !== "assistant") return undefined;
  const usage = isFields(message.usage) ? message.usage : undefined;
  const tokens = usage === undefined ? undefined : tokensOf(usage);
  return {
    model: isName(message.model) ? message.model : undefined,
    tokens,
    costUsd: usage === undefined || tokens === undefined ? undefined : costOf(usage),
  };
}

const NO_TOKENS: TokenTally = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** The sums of the usage of the lines given so far, and the model of the latest line that names one. */
export class PiUsageTally {
  private tokens: TokenTally | undefined;
  private costUsd: number | undefined;
  private model: { name: string; at: number } | undefined;

  /**
   * Adds lines of the session file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const line of lines) {
      const told = usageOfLine(line.text);
      if (told === undefined) continue;
      if (told.model !== undefined && (this.model === undefined || line.start > this.model.at))
        this.model = { name: told.model, at: line.start };
      if (told.tokens !== undefined) this.tokens = sum(this.tokens ?? NO_TOKENS, told.tokens);
      if (told.costUsd !== undefined) this.costUsd = (this.costUsd ?? 0) + told.costUsd;
    }
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.tokens = undefined;
    this.costUsd = undefined;
    this.model = undefined;
  }

  /** @returns {PiUsage} What the lines given so far tell. */
  usage(): PiUsage {
    return { model: this.model?.name ?? null, tokens: this.tokens ?? null, costUsd: this.costUsd ?? null };
  }
}

const sum = (first: TokenTally, second: TokenTally): TokenTally => ({
  input: first.input + second.input,
  output: first.output + second.output,
  cacheRead: first.cacheRead + second.cacheRead,
  cacheWrite: first.cacheWrite + second.cacheWrite,
});
