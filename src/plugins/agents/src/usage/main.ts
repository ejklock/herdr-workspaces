// A block that draws nothing and is always shown, so its timer runs while the window does: about every two seconds it
// reads which terminals a consumer wants the usage of, and the publisher keeps one watch of each, which computes the
// terminal's usage on this side and publishes it, with the others', under one shared key every mod can read.
import { View, div } from "gpui-kit";
import type { AsyncContext, Element } from "gpui-kit";
import { appHome, exec, hc, readTextFile, setShared, shared, writeTextFile } from "herdr";
import { usageWatcherOf } from "#adapters/registry.ts";
import { createHelperRunners } from "#helper/runner.ts";
import { UsagePublisher } from "#reader/read.ts";

/** How often the want key is read again, which starts the watch of a newly wanted terminal and ends that of one no longer wanted. */
const WANT_EVERY_MS = 2000;

export default class UsageReader extends View {
  private publisher: UsagePublisher | undefined;

  override init(_props: unknown, cx: AsyncContext): void {
    const clock = { now: () => Date.now(), sleep: (milliseconds: number) => cx.sleep(milliseconds) };
    const runners = createHelperRunners({ exec, hc, appHome, readTextFile });
    const host = { appHome, readTextFile, writeTextFile };
    const startWatch = usageWatcherOf({ runners, clock, hc, exec, host });
    const publisher = new UsagePublisher({ shared, setShared, startWatch });
    this.publisher = publisher;
    cx.timer.every(WANT_EVERY_MS, () => publisher.refresh());
  }

  render(): Element {
    return div().id("usage-reader").size_full();
  }

  /**
   * Ends every watch. Herdr may not call this for a tab-bar block; the watches then end at their next sleep, which
   * throws once the block's build is closed or reloaded.
   */
  override close(): void {
    this.publisher?.close();
  }
}
