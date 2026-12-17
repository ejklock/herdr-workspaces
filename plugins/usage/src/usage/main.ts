// A block that draws nothing and is always shown, so its timer runs while the window does: about every two seconds
// it reads the usage snapshot of each terminal a consumer wants, on that terminal's machine, and publishes them
// under one shared key every mod can read.
import { View, div } from "gpui-kit";
import type { AsyncContext, Element } from "gpui-kit";
import { exec, setShared, shared } from "herdr";
import { UsagePublisher } from "../reader/read.ts";

/** How often each wanted terminal's snapshot is read again. */
const READ_EVERY_MS = 2000;

export default class UsageReader extends View {
  private readonly publisher = new UsagePublisher({ exec, shared, setShared });

  override init(_props: unknown, cx: AsyncContext): void {
    cx.timer.every(READ_EVERY_MS, () => void this.publisher.refresh());
  }

  render(): Element {
    return div().id("usage-reader").size_full();
  }
}
