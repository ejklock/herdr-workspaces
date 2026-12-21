// The kit's objects the pane keeps for its life: the text field's retained state, the viewers' focus targets and the window's
// context. This is the one place that makes them; the program reaches them only through the ports in `../ports.ts`.
import type { AsyncContext, FocusHandle } from "gpui-kit";
import { EditorState } from "gpui-base";
import type { FieldEvent, FieldOptions, FieldPort, FocusPort, PaneHandles, SurfacePort } from "../ports.ts";

/** The pane's text field: the kit's editor state, made for each file and replaced by the next one. */
export class EditorField implements FieldPort {
  #state: EditorState | undefined;
  #listener: ((event: FieldEvent) => void) | undefined;

  /**
   * The field's state, for the view to draw.
   *
   * @returns {EditorState | undefined} The state of the open file's field, or nothing while there is none.
   */
  state(): EditorState | undefined {
    return this.#state;
  }

  open(options: FieldOptions): void {
    this.#state?.release();
    const state = EditorState.new({
      language: options.language,
      value: options.value,
      readonly: options.readonly,
      folding: true,
      line_numbers: true,
      font_family: options.fontFamily,
      font_size: options.fontSize,
      syntax: { ...options.syntax },
    });
    state.on("change", () => this.#listener?.({ type: "changed", text: state.value() }));
    state.on("focus", () => this.#listener?.({ type: "focused" }));
    this.#state = state;
  }

  release(): void {
    this.#state?.release();
    this.#state = undefined;
  }

  value(): string {
    return this.#state?.value() ?? "";
  }

  setValue(text: string): void {
    this.#state?.set_value(text);
  }

  listen(handler: (event: FieldEvent) => void): () => void {
    this.#listener = handler;
    return () => {
      if (this.#listener === handler) this.#listener = undefined;
    };
  }
}

/** The focus targets of the diagrams' viewers, by name. A target is made when a command asks, never while a view draws. */
export class FocusRegistry implements FocusPort {
  readonly #made = new Map<string, FocusHandle>();
  readonly #cx: AsyncContext;

  constructor(cx: AsyncContext) {
    this.#cx = cx;
  }

  /**
   * The focus target of a viewer, for the view to track.
   *
   * @param {string} key - The viewer's name.
   * @returns {FocusHandle | undefined} The target, or nothing before a command made it.
   */
  get(key: string): FocusHandle | undefined {
    return this.#made.get(key);
  }

  ensure(key: string): void {
    this.#target(key);
  }

  focus(key: string): void {
    this.#target(key).focus();
  }

  #target(key: string): FocusHandle {
    const known = this.#made.get(key);
    if (known) return known;
    const made = this.#cx.focus_handle();
    this.#made.set(key, made);
    return made;
  }
}

/** What the pane asks of the window it is drawn in, through the context the host gave the view when it started. */
class Surface implements SurfacePort {
  readonly #cx: AsyncContext;

  constructor(cx: AsyncContext) {
    this.#cx = cx;
  }

  bindSave(): void {
    try {
      this.#cx.bind_keys([{ keystroke: "cmd-s", action: "editor-save", context: "EditorPane" }]);
    } catch {
      /* another copy bound it */
    }
  }

  copy(text: string): void {
    this.#cx.write_to_clipboard(text);
  }

  typography(): { readonly sans: string; readonly mono: string } {
    const { sans, mono } = this.#cx.theme().typography;
    return { sans, mono };
  }
}

/** What the pane keeps for its life: the text field and the focus targets the view draws from, and the ports the commands use. */
export type EditorPaneHandles = PaneHandles & {
  readonly field: EditorField;
  readonly focus: FocusRegistry;
};

/**
 * Makes the handles of one pane.
 *
 * @param {AsyncContext} cx - The root context the host gave the view's `init`.
 * @returns {EditorPaneHandles} The handles of the view.
 */
export function makeEditorHandles(cx: AsyncContext): EditorPaneHandles {
  return { field: new EditorField(), focus: new FocusRegistry(cx), surface: new Surface(cx) };
}
