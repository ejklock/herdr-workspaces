// The keys of a binding as Herdr's own menu writes them. Pure: no Herdr, no kit.

/** The modifiers, in the order a shortcut names them. */
const MODIFIERS = ["control", "alt", "shift", "platform", "function"] as const;
type Modifier = (typeof MODIFIERS)[number];

const MAC_LABELS: Readonly<Record<Modifier, string>> = {
  control: "⌃",
  alt: "⌥",
  shift: "⇧",
  platform: "⌘",
  function: "Fn",
};
const OTHER_LABELS: Readonly<Record<Modifier, string>> = {
  control: "Ctrl",
  alt: "Alt",
  shift: "⇧",
  platform: "Super",
  function: "Fn",
};

/** The modifier each spelling of a binding holds; `secondary` is the platform's main one. */
const spellings = (mac: boolean): ReadonlyMap<string, Modifier> =>
  new Map<string, Modifier>([
    ["ctrl", "control"],
    ["alt", "alt"],
    ["shift", "shift"],
    ["fn", "function"],
    ["cmd", "platform"],
    ["super", "platform"],
    ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);

const NAMED_KEYS: ReadonlyMap<string, string> = new Map([
  ["escape", "Esc"],
  ["pageup", "Page Up"],
  ["pagedown", "Page Down"],
]);

/** One stroke, such as `ctrl-shift-o` or `cmd--`; a stroke with a modifier no spelling names is left as it is. */
function strokeLabel(stroke: string, mac: boolean): string {
  const labels = mac ? MAC_LABELS : OTHER_LABELS;
  const named = spellings(mac);
  const key = stroke.endsWith("-") ? "-" : stroke.slice(stroke.lastIndexOf("-") + 1);
  const before = stroke
    .slice(0, stroke.length - key.length)
    .split("-")
    .filter(Boolean);
  const held = new Set(before.map((part) => named.get(part.toLowerCase())));
  if (held.has(undefined)) return stroke;
  if (/^[A-Z]$/.test(key)) held.add("shift");
  const lower = key.toLowerCase();
  const alone = named.get(lower);
  const last =
    alone === undefined ? (NAMED_KEYS.get(lower) ?? lower.charAt(0).toUpperCase() + lower.slice(1)) : labels[alone];
  return [...MODIFIERS.filter((modifier) => held.has(modifier)).map((modifier) => labels[modifier]), last].join(
    mac ? "" : " ",
  );
}

/**
 * A binding's keys as a person reads them: "⇧⌘O" on macOS, "Ctrl ⇧ O" elsewhere.
 *
 * @param {string} keys - The binding's strokes as Herdr spells them, separated by spaces.
 * @param {boolean} mac - Whether the window is on macOS.
 * @returns {string} The label; several strokes are separated by commas.
 */
export const shortcutLabel = (keys: string, mac: boolean): string =>
  keys
    .split(/\s+/)
    .filter(Boolean)
    .map((stroke) => strokeLabel(stroke, mac))
    .join(", ");
