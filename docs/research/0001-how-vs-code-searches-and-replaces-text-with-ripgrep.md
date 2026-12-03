---
type: Research
title: How VS Code searches and replaces text with ripgrep
description: VS Code's ripgrep argument builder, JSON parser, replace engine and defaults, read at a pinned commit, with the size and gaps of a port.
status: Draft
timestamp: 2026-12-02T23:52:15Z
---

# 0001. How VS Code searches and replaces text with ripgrep

## Question

How does VS Code's Search view search and replace text, and what would a faithful port to an `editor-search` mod need (issue 0036)?

## Sources

All read at microsoft/vscode commit `fce321f440ed16a9ba65a67c36f4102cdeb5902e` (MIT, "Copyright (c) Microsoft Corporation"), primary source, gathered 2026-12-02 by a research subagent with `curl`:

- `src/vs/workbench/services/search/node/ripgrepTextSearchEngine.ts`: `getRgArgs` (L506-610), globs (L612-687), `unicodeEscapesToPCRE2` (L689-705), `fixRegexNewline` (L730-813), `fixNewline` (L815-817), brace expansion (L827-927), `RipgrepParser` (L307-480), `rgErrorMsgForDisplay` (L262-304).
- `src/vs/workbench/services/search/node/ripgrepSearchUtils.ts`: `anchorGlob` (L12-14), symlink loop guard (L31-54).
- `src/vs/workbench/services/search/common/search.ts`: `DEFAULT_MAX_SEARCH_RESULTS = 20000` (L37), preview truncation in `TextSearchMatch` (L333-397).
- `src/vs/workbench/services/search/common/replace.ts`: `ReplacePattern` (L11-284); `src/vs/base/common/search.ts`: preserve case (L8-48).
- `src/vs/workbench/contrib/search/browser/replaceService.ts`: replace preview (L140-199) and apply (L115-138, L201-240); `searchView.ts`: Replace All dialog (L859-979), preview options (L1709-1730).
- `src/vs/workbench/contrib/search/browser/search.common.contribution.ts`: defaults (L26-118).

## Findings

- rg arguments, in order: `--hidden --no-require-git`; `--case-sensitive` or `--ignore-case` (smart case is resolved before, never `--smart-case`); include and exclude globs as `-g` anchored with a leading `/`; `--no-ignore-parent` or `--no-ignore`; `--follow`; `--crlf` always; a regex gets `--engine auto` after `\uXXXX` becomes `\x{XXXX}`; whole word wraps the pattern in `\b` on word-character edges; a literal uses `--fixed-strings` after `--`; `--no-config`, `--no-ignore-global`, `--json`, then `--` and `.` with the folder as cwd.
- VS Code passes no `--max-count`: the parser counts submatches and kills rg at 20,000, reporting the limit hit.
- The `--json` parser handles only `match` and `context`, decodes `bytes` (base64) or `text`, and turns UTF-8 byte offsets into UTF-16 line and column ranges, multiline included.
- A preview keeps one line: 1/5 of `charsPerLine` before the match, `charsPerLine` after (1,000; 10,000 for a regex so `$1` resolves on the full line).
- Replace: a JS RegExp built from the query recomputes each replacement (`$0`, `$1`-`$99`, `\n`, `\t`, case operators `\u \l \U \L`, preserve case), with a fallback chain when JS and rg disagree. The preview is a diff of the file against the file with every edit applied; Replace All asks "Replace {0} occurrences across {1} files with '{2}'?" and saves each touched file.
- Defaults: `search.maxResults` 20000, `search.searchOnType` true with a 300 ms debounce, `useIgnoreFiles` true, global and parent ignore files false, `followSymlinks` true, `smartCase` false; `search.exclude` `node_modules`, `bower_components`, `*.code-search`; `files.exclude` `.git`, `.svn`, `.hg`, `.jj`, `.DS_Store`, `Thumbs.db`.

## Port size and gaps

- About 1,000 to 1,100 lines: argument builder and globs 350-400, parser and preview 250, `fixRegexNewline` 85, replace 375, error mapping 45.
- `fixRegexNewline` depends on the npm parser `vscode-regexpp` (license not verified); without it only top-level `\n` is rewritten (inference: `\n` inside a character class is then wrong on CRLF files).
- Inference: `--engine auto` needs a recent rg; check `rg --version` on each machine.
- Inference, from this repository's `exec` (herdr.d.ts:11-14: no streaming, output capped at 8 MiB, timeout up to 600 s): the parser cannot kill rg at the limit, so the port needs a cap passed to rg.

## Confidence

High for the cited code; the items marked inference are not verified.
