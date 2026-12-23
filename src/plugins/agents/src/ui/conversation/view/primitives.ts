// The drawing primitives the whole conversation takes: the spacing scale, the smallest type size and the mod's icons.
// It holds no state and draws nothing on its own.
import { svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import type { Palette } from "@herdr-ade/look";

/** The spacing scale every gap and padding takes from. */
export const SPACE = { hair: 2, tight: 4, small: 8, medium: 12, large: 16, section: 24 } as const;

/** The smallest metadata's type size. */
export const SMALL_TEXT = 11;
const ICON = 14;

/** One of the mod's icons, in a palette color, at a size that never shrinks. */
export const icon = (env: { palette: Palette }, name: string, color = "muted", size = ICON): Element =>
  svg(`mods/chat-view/${name}.svg`).size(size).flex_shrink_0().text_color(env.palette.get(color));
