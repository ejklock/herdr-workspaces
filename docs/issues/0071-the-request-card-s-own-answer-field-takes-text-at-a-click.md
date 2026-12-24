---
type: Issue
title: The request card's own-answer field takes text at a click
description: A click in the question card's own-answer field does not let the person type, since the card takes the keyboard back, and an option stays highlighted meanwhile.
status: closed
timestamp: 2026-12-24T11:50:14Z
---

## 0071. The request card's own-answer field takes text at a click

## The request card's own-answer field takes text at a click

A click in the field "Type your own answer" of a question's card does not let the person type, and the card keeps an option highlighted while the person means to answer in their own words.

### Scope

- In: the keyboard and the highlight of the request card's own-answer field.
- Out: a note to the agent and the link to chat about a request, which are not built.

### Decision

- 2026-12-24 (owner) choosing the free text selects its field, and no option stays selected while it is chosen.

### Acceptance

- A1: a click in the field, its number and ↓ from the last option each highlight the field alone and give it the keyboard, and what is typed then goes into it.
- A2: Enter in the field sends the words to the agent as its answer.
- A3: ↑ on the words' first line goes back to the last option, with the words kept.
- A4: the field keeps the keyboard and the highlight while the same question is read again.

### Plan

- S1: the own answer is the card's place after the last option, and holds the keyboard while the person is on it | files: src/plugins/agents/src/chat-view/, src/plugins/agents/src/ui/, src/plugins/agents/tests/, test/agents/ | after: none | proof: in real Herdr 0.1.21, a click in the field, `teal 2`, ↑, ↓ and `x` gave Claude Code the answer "teal 2x", where the version before chose option 2 at the typed `2`; `sh test/agents/run.sh herdr` answers its dark question by a click in the field
