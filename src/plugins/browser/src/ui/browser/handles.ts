// The address bar and the page area's keyboard focus as the program sees them: what they tell the program, and what the program
// asks of them. Pure: the kit's retained text state sits behind it, in `view/handles.ts`, so the program and its tests never
// load the kit's field.

/** What the address bar tells the program: Enter was pressed with this text in it, or the bar gained or lost the keyboard. */
export type AddressEvents = {
  readonly submitted: (text: string) => void;
  readonly focused: (focused: boolean) => void;
};

/** The address bar: its text set and the keyboard given by commands, its events heard through a source. */
export type AddressPort = {
  /** Replaces the bar's text; nothing happens when the bar already holds it. */
  readonly set: (text: string) => void;
  /** Gives the bar the keyboard. */
  readonly focus: () => void;
  /**
   * Starts sending the bar's events to `events`.
   *
   * @returns {() => void} What stops them.
   */
  readonly listen: (events: AddressEvents) => () => void;
};

/** The page area, which takes the keyboard for the page. */
export type ViewportPort = {
  readonly focus: () => void;
};

/** What the view keeps for its life, as the program uses it. */
export type HandlePorts = {
  /** The page area's focus target; none when the host is only checking the mod. */
  readonly viewport: ViewportPort | undefined;
  /** The address bar; none when the host is only checking the mod. */
  readonly address: AddressPort | undefined;
  /** Frees the retained objects. */
  readonly release: () => void;
};

/** The messages a program wants for what its address bar does. */
export type AddressMessages<Msg> = {
  readonly submitted: (text: string) => Msg;
  readonly focused: (focused: boolean) => Msg;
};

/** A source subscription of the loop: started when its key is wanted, it sends messages until the function it returns is called. */
export type HandlesSource<Msg> = {
  readonly key: string;
  readonly kind: "source";
  readonly start: (send: (msg: Msg) => void) => () => void;
};

/**
 * A source that sends one message for each event of the address bar, in the order they happen, and that frees the view's
 * retained objects when it stops with the view.
 *
 * @param {string} key - The key of the subscription.
 * @param {() => HandlePorts | undefined} handles - The view's handles, once the view made them.
 * @param {AddressMessages<Msg>} messages - The message each event becomes.
 * @returns {HandlesSource<Msg>} The subscription to want for as long as the view lives.
 */
export function handlesSource<Msg>(
  key: string,
  handles: () => HandlePorts | undefined,
  messages: AddressMessages<Msg>,
): HandlesSource<Msg> {
  return {
    key,
    kind: "source",
    start: (send) => {
      const stopListening = handles()?.address?.listen({
        submitted: (text) => send(messages.submitted(text)),
        focused: (focused) => send(messages.focused(focused)),
      });
      return () => {
        try {
          stopListening?.();
        } finally {
          handles()?.release();
        }
      };
    },
  };
}
