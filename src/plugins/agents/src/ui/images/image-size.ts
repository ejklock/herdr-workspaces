// A picture's size from the first bytes of its file, for the formats a chat shows: PNG, GIF, JPEG and WebP. It reads
// headers only, so the caller needs a few kilobytes of the picture, never the whole of it.

/** A picture's width and height in pixels, both whole and above zero. */
export type ImageSize = { width: number; height: number };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_HEADER_BYTES = 24;
const GIF_HEADER_BYTES = 10;
const WEBP_HEADER_BYTES = 30;
const JPEG_FRAME_BYTES = 9;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_GROUP = 4;

/** Whether the bytes, from `at`, are the ASCII text. */
function hasText(bytes: Uint8Array, at: number, text: string): boolean {
  return (
    text.length + at <= bytes.length && [...text].every((letter, index) => bytes[at + index] === letter.charCodeAt(0))
  );
}

const hasBytes = (bytes: Uint8Array, at: number, expected: readonly number[]): boolean =>
  expected.every((value, index) => bytes[at + index] === value);

const bigEndian32 = (bytes: Uint8Array, at: number): number =>
  (bytes[at] ?? 0) * 0x1000000 + (((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));
const bigEndian16 = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const littleEndian16 = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const littleEndian24 = (bytes: Uint8Array, at: number): number =>
  littleEndian16(bytes, at) | ((bytes[at + 2] ?? 0) << 16);
const littleEndian32 = (bytes: Uint8Array, at: number): number =>
  littleEndian24(bytes, at) + (bytes[at + 3] ?? 0) * 0x1000000;

/** The size when both sides are above zero; a header that says a side is empty describes no picture. */
const sized = (width: number, height: number): ImageSize | undefined =>
  width > 0 && height > 0 ? { width, height } : undefined;

function pngSize(bytes: Uint8Array): ImageSize | undefined {
  if (bytes.length < PNG_HEADER_BYTES || !hasBytes(bytes, 0, PNG_SIGNATURE) || !hasText(bytes, 12, "IHDR"))
    return undefined;
  return sized(bigEndian32(bytes, 16), bigEndian32(bytes, 20));
}

function gifSize(bytes: Uint8Array): ImageSize | undefined {
  if (bytes.length < GIF_HEADER_BYTES || !(hasText(bytes, 0, "GIF87a") || hasText(bytes, 0, "GIF89a")))
    return undefined;
  return sized(littleEndian16(bytes, 6), littleEndian16(bytes, 8));
}

/** Whether a JPEG marker starts a frame header: the start-of-frame markers, not the tables that share their range. */
const isFrameMarker = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** Whether a JPEG marker stands alone, with no length after it. */
const isLonelyMarker = (marker: number): boolean => marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);

/** Where a walk through a JPEG's segments goes next: on to the segment at `at`, or it ended with the size it found, if any. */
type JpegStep = { kind: "next"; at: number } | { kind: "ended"; size: ImageSize | undefined };

const JPEG_ENDED: JpegStep = { kind: "ended", size: undefined };

/** The size a frame header at `at` states; undefined when the bytes end inside it. */
const jpegFrameSize = (bytes: Uint8Array, at: number): ImageSize | undefined =>
  at + JPEG_FRAME_BYTES <= bytes.length ? sized(bigEndian16(bytes, at + 7), bigEndian16(bytes, at + 5)) : undefined;

/** The step after the segment whose marker starts at `at`: the image data (or the end) before a frame header ends the walk. */
function jpegStep(bytes: Uint8Array, at: number): JpegStep {
  if (bytes[at] !== 0xff) return JPEG_ENDED;
  const marker = bytes[at + 1] ?? 0;
  if (marker === 0xff) return { kind: "next", at: at + 1 };
  if (isFrameMarker(marker)) return { kind: "ended", size: jpegFrameSize(bytes, at) };
  if (marker === 0xda || marker === 0xd9) return JPEG_ENDED;
  return { kind: "next", at: at + 2 + (isLonelyMarker(marker) ? 0 : bigEndian16(bytes, at + 2)) };
}

/** Walks a JPEG's segments to its first frame header; undefined when the bytes end before it or the image data starts first. */
function jpegSize(bytes: Uint8Array): ImageSize | undefined {
  if (!hasBytes(bytes, 0, [0xff, 0xd8])) return undefined;
  let step: JpegStep = { kind: "next", at: 2 };
  while (step.kind === "next" && step.at + 1 < bytes.length) step = jpegStep(bytes, step.at);
  return step.kind === "ended" ? step.size : undefined;
}

const WEBP_SIDE_MASK = 0x3fff;
const WEBP_LOSSLESS_SIDE_BITS = 14;

const webpLossySize = (bytes: Uint8Array): ImageSize | undefined =>
  hasText(bytes, 12, "VP8 ") && bytes.length >= WEBP_HEADER_BYTES && hasBytes(bytes, 23, [0x9d, 0x01, 0x2a])
    ? sized(littleEndian16(bytes, 26) & WEBP_SIDE_MASK, littleEndian16(bytes, 28) & WEBP_SIDE_MASK)
    : undefined;

function webpLosslessSize(bytes: Uint8Array): ImageSize | undefined {
  if (!hasText(bytes, 12, "VP8L") || bytes.length < 25 || bytes[20] !== 0x2f) return undefined;
  const sides = littleEndian32(bytes, 21);
  return sized((sides & WEBP_SIDE_MASK) + 1, ((sides >>> WEBP_LOSSLESS_SIDE_BITS) & WEBP_SIDE_MASK) + 1);
}

const webpExtendedSize = (bytes: Uint8Array): ImageSize | undefined =>
  hasText(bytes, 12, "VP8X") && bytes.length >= WEBP_HEADER_BYTES
    ? sized(littleEndian24(bytes, 24) + 1, littleEndian24(bytes, 27) + 1)
    : undefined;

function webpSize(bytes: Uint8Array): ImageSize | undefined {
  if (!hasText(bytes, 0, "RIFF") || !hasText(bytes, 8, "WEBP")) return undefined;
  return webpLossySize(bytes) ?? webpLosslessSize(bytes) ?? webpExtendedSize(bytes);
}

/**
 * A picture's size from its header.
 *
 * @param {Uint8Array} bytes - The first bytes of a PNG, GIF, JPEG or WebP file; a JPEG's frame header can come after
 *   metadata of some kilobytes, so give it more than a few hundred bytes.
 * @returns {ImageSize | undefined} Width and height in pixels; undefined for any other format, for bytes that end
 *   before the header does and for a header that states an empty side.
 */
export function imageSize(bytes: Uint8Array): ImageSize | undefined {
  return pngSize(bytes) ?? gifSize(bytes) ?? jpegSize(bytes) ?? webpSize(bytes);
}

/** The width and height a picture is drawn in, in pixels. */
export type Box = { width: number; height: number };

/** The box of a picture whose size is not known. */
const UNKNOWN_BOX: Box = { width: 240, height: 160 };
const THUMB_MAX_WIDTH = 320;
const THUMB_MAX_HEIGHT = 200;

/** The size scaled by `scale`, each side at least one pixel. */
const scaled = (size: ImageSize, scale: number): Box => ({
  width: Math.max(1, Math.round(size.width * scale)),
  height: Math.max(1, Math.round(size.height * scale)),
});

/**
 * The thumbnail's box: the picture's own size when it fits, else scaled down to fit, aspect kept.
 *
 * @param {ImageSize | undefined} size - The picture's size; undefined when it is not known.
 * @returns {Box} At most 320 wide and 200 tall; 240 x 160 when the size is not known.
 */
export function thumbnailBox(size: ImageSize | undefined): Box {
  return size === undefined
    ? UNKNOWN_BOX
    : scaled(size, Math.min(1, THUMB_MAX_WIDTH / size.width, THUMB_MAX_HEIGHT / size.height));
}

/**
 * The box of a picture opened in place: as wide as the room allows, at most its own width, aspect kept.
 *
 * @param {ImageSize | undefined} size - The picture's size; undefined when it is not known.
 * @param {number} maxWidth - The widest the room allows, in pixels.
 * @returns {Box} At most `maxWidth` wide; 240 x 160 (less when the room is narrower) when the size is not known.
 */
export function openBox(size: ImageSize | undefined, maxWidth: number): Box {
  const known = size ?? UNKNOWN_BOX;
  return scaled(known, Math.min(1, maxWidth / known.width));
}

/**
 * The room a picture opened in place has: the column's width less what surrounds the picture.
 *
 * @param {number} column - The width the conversation's column was measured at, in pixels.
 * @param {number} inset - The width taken by what sits beside the picture: padding and indent.
 * @returns {number} The room in pixels; at least one.
 */
export function openRoom(column: number, inset: number): number {
  return Math.max(1, column - inset);
}

/**
 * Base64 text as the bytes it spells.
 *
 * @param {string} text - Base64 text with the standard alphabet; characters outside it count as zero bits.
 * @returns {Uint8Array} The bytes of every whole group of four characters; a last group cut short is left out, and
 *   the `=` that pads a last group shortens it.
 */
export function bytesOfBase64(text: string): Uint8Array {
  const groups = Math.floor(text.length / BASE64_GROUP);
  const bytes = new Uint8Array(groups * 3);
  let size = 0;
  for (let group = 0; group < groups; group += 1) {
    const at = group * BASE64_GROUP;
    let bits = 0;
    let letters = 0;
    for (let index = 0; index < BASE64_GROUP; index += 1) {
      const letter = text.charAt(at + index);
      if (letter !== "=") letters += 1;
      bits = (bits << 6) | Math.max(0, BASE64_ALPHABET.indexOf(letter));
    }
    const whole = Math.max(0, letters - 1);
    for (let index = 0; index < whole; index += 1) {
      bytes[size] = (bits >> (16 - index * 8)) & 0xff;
      size += 1;
    }
  }
  return bytes.subarray(0, size);
}
