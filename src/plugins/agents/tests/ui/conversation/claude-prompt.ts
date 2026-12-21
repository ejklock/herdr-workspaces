// A model of Claude Code's prompt behind `hc`, for the bench: the box it draws between two rules, Ctrl+V that attaches the
// clipboard's image and puts its numbered token in the box, Ctrl+E and Ctrl+U that cut the line, Ctrl+Y that pastes the
// cut back, and `hc send`, which Herdr holds while text a person typed in the box is unsent (the Docker probe of an image
// pasted with Ctrl+V showed no hold after it: `hc send` answered at once). The model answers a held send with a refusal
// at once, standing for the wait that Herdr ends only some seconds after the last key.
type Answer = { code: number; stdout: string; stderr: string };

const OK: Answer = { code: 0, stdout: "", stderr: "" };
const REFUSED: Answer = { code: 1, stdout: "", stderr: "hc send was held: the prompt has typed text that is unsent" };
const RULE = "─".repeat(60);

/** The prompt of one terminal; its `answers` is what the bench's `program.answers` is set to. */
export class ClaudePrompt {
  /** The text the box holds. */
  text = "";
  /** The messages Claude Code was sent, each as the whole box at the Enter. */
  readonly submitted: string[] = [];
  /** The images Claude Code attached. */
  images = 0;
  private cut = "";
  private held = false;

  /** A person types the text into the terminal's own prompt. */
  type(text: string): void {
    this.text += text;
    this.held = true;
  }

  /** What `hc` answers for a call about this terminal; undefined for a call the prompt does not model. */
  readonly answers = (args: string[]): Answer | undefined => {
    if (args[0] === "read") return { ...OK, stdout: this.screen() };
    if (args[0] === "keys") return this.keys(args.slice(2));
    if (args[0] === "send") return this.send(args.at(-1) ?? "");
    return undefined;
  };

  private keys(keys: readonly string[]): Answer {
    for (const key of keys) {
      if (key === "ctrl+u") {
        this.cut = this.text;
        this.text = "";
        this.held = false;
      }
      if (key === "ctrl+y") this.text += this.cut;
      if (key === "ctrl+v") {
        this.images += 1;
        this.text += `[Image #${this.images}] `;
      }
    }
    return OK;
  }

  private send(message: string): Answer {
    if (this.held) return REFUSED;
    this.text += message;
    this.submitted.push(this.text);
    this.text = "";
    return OK;
  }

  /** The screen as Claude Code draws it: the box between two rules, the footer under it. */
  private screen(): string {
    const [first = "", ...rest] = this.text.split("\n");
    const rows = [`❯\u00a0${first}`, ...rest.map((row) => `  ${row}`)];
    return ["", "  Claude Code", "", RULE, ...rows, RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)", ""].join("\n");
  }
}
