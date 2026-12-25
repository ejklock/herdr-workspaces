import type { AsyncContext } from "gpui-kit";

/**
 * The context of a view that redraws that view whoever calls it.
 *
 * The one Herdr gives `init` speaks for the view running when it is used (`ContextBinding::Ambient` in Herdr 0.1.21), so its
 * `notify` after a wait that another view's timer ended redraws the other view and never this one. The one a task gets is
 * bound to the view that started the task. Only `notify` is bound: a timer armed through it still belongs to the view running.
 *
 * @param {AsyncContext} cx - The context the host gave the view's `init`, used while that call runs.
 * @returns {AsyncContext} The context bound to the view.
 */
export function ownContext(cx: AsyncContext): AsyncContext {
  let own = cx;
  // The body of a task runs at once, so `own` is set when `spawn` returns.
  cx.spawn((mine) => {
    own = mine;
  });
  return own;
}
