---
type: Research
title: How t3code shows images and how agents store them
description: How t3code draws chat images, how Claude Code, Pi and OpenCode store them, and what gpui-kit can draw.
status: Draft
timestamp: 2026-12-16T23:48:41Z
---

# 0003. How t3code shows images and how agents store them

## Question

How does t3code show images in its chat, how do Claude Code, Pi and OpenCode store images in their transcripts, and can a Herdr mod draw them with gpui-kit? Motivated by issue 0038's Decision that the chat shows images as t3code does (owner, 2026-12-16).

## Method

Read t3code's sources (https://github.com/pingdotgg/t3code, MIT, shallow clone at `b0ecff4f0bed69c81f1872d438a07abaccbad2cb`), Pi's docs (badlogic/pi-mono, `packages/coding-agent/docs/`), the structure (never the bytes) of local Claude Code transcripts, and the gpui-kit and herdr typings this repository copies, on 2026-12-16. Paths in t3code are relative to its repository.

## Findings

| Finding | Evidence | Confidence |
|---|---|---|
| Images show inline as thumbnails: agent-text images capped at 30rem wide and high, rounded, 1px faint border, sized to their own ratio (16:9 box while unknown) | `apps/web/src/components/chat/ChatMarkdownMedia.tsx:37-47, 108-138, 220-224` | high |
| The person's images: one image 192px high; several in a two-column collage (`w-80`, rows of 6rem or 12rem) | `apps/web/src/components/chat/TimelineUserMessageRow.tsx:893-906, 966-974` | high |
| Tool-output images show in the expanded tool row, 16rem high, or a 10rem strip for several | `apps/web/src/components/chat/TimelineWorkEntryRow.tsx:383-405, 879-886` | high |
| A click opens a dialog (92vw × ~86vh) with the name and "(i/n)", previous/next by buttons and arrow keys, Escape or a click outside closes, zoom up to 8× (click 2×, `+`/`-` 1.5×, `0` fits) | `chat/ExpandedImageDialog.tsx:225-245, 264-303, 343-347, 409-416`; `chat/ZoomableImage.tsx:23, 170-223` | high |
| Loading frame with "Loading image"; failure shows "Image unavailable · name · reason" | `ChatMarkdownMedia.tsx:175-193, 315-337`; `ExpandedImageDialog.tsx:430-431` | high |
| Limits: raster only (no SVG from agents), at most 8 images per tool output, 10 MiB each | `packages/shared/src/toolOutput.ts:399-437` | high |
| Width and height read from PNG, GIF, WebP and JPEG headers | `packages/shared/src/imageDimensions.ts` | high |
| Claude Code stores images as base64 content blocks `{type: "image", source: {type: "base64", media_type, data}}` in user messages and inside `tool_result` content | local transcripts' structure; t3code reads the same shape, `toolOutput.ts:405-421` | high |
| Pi stores `ImageContent {type: "image", data, mimeType}` in user and tool-result messages | pi-mono `packages/coding-agent/docs/message-types.md:27-37, 168`; `docs/session-format.md:185` | high |
| OpenCode carries images as `file` parts (`mime`, a `file://` or `data:` URL); the key on disk is not settled (`url` on send, `uri` on read in t3code) | `packages/provider-opencode/src/server/OpenCodeRuntime.ts:466-481`; `toolItems.ts:23-33` | medium |
| gpui-kit draws a full-color image only from a file path relative to the application root (`image(path)`); no bytes or data-URL variant, no object-fit, no zoom | gpui-kit.d.ts:20330-20337 | high (typings) |
| A mod can decode base64 (`Buffer.from(data, "base64")`) and write bytes (`fs/promises.writeFile(path, Uint8Array)`) | gpui-kit.d.ts:22229-22234, 22297-22303 | medium (typings, not run) |
| A larger view can open as a dialog: `openOverlay({kind: "dialog", modal, mod, props, width, height})`, closed by Escape or `closeOverlay` | herdr.d.ts:411-448 | high (typings) |

## Implications

- The chat decodes each image block, writes it once to a cache inside the app home named by a hash of its bytes, and draws `image()` with the path relative to the app home, as the editor draws `svg("mods/editor-files/chevron-down.svg")` (plugins/editor/src/files/main.ts:19). That relative paths resolve against the app home for mods, and that a written file draws, is proved first in the images slice.
- Sizes follow t3code converted to px; the box is sized from the header's width and height, since gpui-kit has no object-fit.
- The enlarged view is a `chat-view` dialog overlay with previous/next and Escape; zoom is built by scaling the image's box inside a scroll view, and comes after the rest if it costs.
- Porting t3code code keeps its MIT notice beside it.

## Open Questions

- Whether `image()` reads a file written after the mod started, from a folder outside `mods/`.
- Whether gpui downsizes large bitmaps on its own.
- OpenCode's stored key for a file part's address (settled when our OpenCode plugin writes its own JSONL, S3).
- Whether Claude Code ever stores a pasted image as a path instead of bytes.

# References

[1] [pingdotgg/t3code](https://github.com/pingdotgg/t3code). Available at: https://github.com/pingdotgg/t3code. Accessed on: 2026-12-16.
[2] [badlogic/pi-mono, coding-agent docs](https://github.com/badlogic/pi-mono/tree/main/packages/coding-agent/docs). Available at: https://github.com/badlogic/pi-mono. Accessed on: 2026-12-16.
