---
type: Research
title: Heeler chat visual style mapped to gpui-kit
description: How Heeler's chat screen looks, element by element, and how each token maps to Herdr theme colors and gpui-kit.
status: Draft
timestamp: 2026-12-16T22:54:23Z
---

# 0002. Heeler chat visual style mapped to gpui-kit

## Question

What does Heeler's chat screen look like, element by element, and which of its tokens can a Herdr mod draw with gpui-kit? Motivated by issue 0038's Decision that the chat must look as polished as Heeler's (2026-12-16).

## Method

Read Heeler's SwiftUI sources at commit `925458db3c58437d948bb1629c059c9dbfb63c97` (branch `main`, 2026-12-17), shallow clone, and searched the gpui-kit and herdr typings this repository copies (`plugins/editor/types/gpui-kit.d.ts`, `herdr.d.ts`), on 2026-12-16. Values were read from source, not measured on screen. Paths below are relative to Heeler's repository.

## Findings

| Finding | Evidence | Confidence |
|---|---|---|
| Background is the system background; content capped at 960 pt wide, centered, 16 pt side padding | `Sources/Heeler/Chat/Timeline/ChatRowView.swift:9-10`; `Settings/ThemeColors.swift:21-24` | high |
| The person's message: trailing grey bubble, padding 14 × 10, radius 18, at least 48 pt free on its leading side | `ChatRowView.swift:196-212` | high |
| The agent's text: flush left, no bubble, Markdown; H1 title2 bold, H2 title3 bold, H3+ body bold; 24 pt above and 12 below a heading | `Chat/Timeline/ChatMarkdownView.swift:21-48`; `HeelerChatCore/Timeline/ChatMarkdown.swift:1067-1073` | high |
| Code block: `raised` fill (background plus 6 % foreground), padding 10, radius 10, footnote monospaced, no syntax colors; inline code on a tertiary fill | `ChatMarkdownView.swift:229-243`; `ChatMarkdown.swift:1054-1061` | high |
| Tool call: one line, min height 36, 18 pt icon column, 6 pt gap, subheadline title in secondary ink, a chevron that turns 90° when open; output indented 24, padding 8, caption monospaced, scroll max 240; trailing badge (spinner, checkmark, "Waiting" hand in orange, "Exit N" in error ink) | `ChatRowView.swift:812-930, 1060-1072, 1122-1137, 1170-1240` | high |
| Thinking: folded "Thinking" row with a brain icon | `ChatRowView.swift:522-560` | high |
| A turn opens with "Working for 0:12" / "Worked for …" and a hairline separator | `ChatRowView.swift:573-630` | high |
| Status palette: Catppuccin Mocha (dark) and Latte (light): working yellow, blocked red, done green, idle muted; status dot 7 pt, working orb 10 pt | `Console/AgentStatusPalette.swift:9-56`; `Console/AgentDetailStatusChrome.swift:100-137` | high |
| Composer: a floating card, radius 24, inset 12 × 8, stroke secondary at 16 %, round 32 pt buttons | `Console/AgentComposerView.swift:228-251, 703-808` | high |
| Empty state: a footnote sentence and a secondary capsule button "Terminal" | `Console/AgentChatSurfaceView.swift:852, 891-896` | high |
| Bundled assets: IBM Plex Mono (OFL-1.1) and the Lucide "bot" icon (ISC); icons otherwise are SF Symbols, which are Apple's and not files | `Resources/Notices/inventory.json:67-74, 106-114` | high |
| gpui-kit draws every element: `bg`, `rounded`, `border*`, `shadow_*`, `text_*`, `font_family`, `overflow_y_scroll`, `on_click`, text inputs, `svg(path)` masks, `frames` for a spinner, `TextView.markdown` | gpui-kit.d.ts:1368-1484, 18119, 18491-18521, 20329-20340, 20797, 1256 | medium (typings read, not run) |
| A mod reads the theme's named colors (`background`, `raised`, `border`, `foreground`, `muted`, `dim`, `accent`, `working`, `blocked`, `done`, `idle`, …) through `theme()`, the same names in light and dark | herdr.d.ts:341-346; `plugins/editor/src/list/view-kit.ts:4-5` | high |

## Implications

- The chat maps Heeler's system colors onto Herdr theme names: background → `background`; the person's bubble, code blocks and table headers → `raised`; inline code → `hover` (inference); hairlines → `border`; text → `foreground`, `muted`, `dim`; links and chips → `accent`; status → `working`, `blocked`, `done`, `idle`. It follows any Herdr theme, light or dark, instead of hard-coding Catppuccin.
- Sizes as Heeler's: side padding 16, max width 960, bubble 14 × 10 radius 18, tool row 36 with 18 + 6 icon column and 24 indent, output box padding 8 max 240, code box padding 10 radius 10, composer radius 24, status dot 7. Fonts in px since gpui-kit has no Dynamic Type: body about 14, tool titles 13, code and output in `typography.mono` at 12 (inference from iOS defaults 17/15/12 scaled to a desktop).
- SF Symbols are replaced by SVG line icons shipped in `plugins/chat` (Lucide, ISC, with its notice), one per Heeler symbol: terminal, pencil, file-plus, file-text, search, globe, chevron-right, check, x-circle, hand, clock, triangle-alert, brain, bot.
- No syntax colors in code blocks, as Heeler.

## Open Questions

- Whether `svg(path)` resolves relative to the mod's folder.
- Whether `TextView.markdown` renders tables and task lists.
- The px sizes that look right on a desktop next to Herdr's own panes: checked on screen in S1a and S1b.

# References

[1] [ZingerLittleBee/Heeler](https://github.com/ZingerLittleBee/Heeler). Available at: https://github.com/ZingerLittleBee/Heeler. Accessed on: 2026-12-16.
