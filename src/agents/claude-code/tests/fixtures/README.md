# Claude Code transcript fixtures

- `harness-turn.jsonl` was written by Claude Code 2.1.351 (`"version":"2.1.351"` on its lines) in the Docker harness of
  `test/agents` (`sh test/agents/run.sh claude`), headless, against the fake model server: one prompt, one `Bash` tool
  call (`echo fake-tool-ok`), its result and a final text. It holds the container's working folder (`/work`) and no
  host path, user name or key (checked with `grep`). The file is exactly what Claude Code wrote, bookkeeping lines and all: the reader helper filters it on the way to the
  adapter, and the tests that run the helper say so.
- `harness-edit.jsonl` was written the same way, by the edit turn of a later run of the same command: a `Write` that
  creates `/work/notes.txt`, a `Read` of it, an `Edit` of one line in it and a `Bash` command that waits, then prints the
  file and its folder. Each result line holds Claude Code's `toolUseResult`: the Write's `type` `create`, the Read's
  `file.numLines`, the Edit's `structuredPatch`, and the Bash call's `stdout` and `stderr`, with no exit code.
- `harness-steer.jsonl` holds what Claude Code 2.1.351 wrote in the `herdr` mode of the same harness when a message was
  sent with Return into a held turn (a `Bash` call of `sleep 600`) and another was queued by the chat with Ctrl+Return and
  sent after the turn: the steered message's two queue operations (no `uuid`, so no place in the chain), the tool result
  that moved the held command to the background, the `queued_command` attachment that holds the steered text as its
  `prompt` and is the line the next reply hangs off, the reply, and the queued message's ordinary user line and reply.
  The harness copies these records to `steered-turn.jsonl` in its output folder. The `api-request`, `api-request-blob`
  and `api-request-route` lines are left out for their size; the held turn's first three lines (the prompt and the
  assistant's text and `Bash` call, which the harness did not copy) are written by hand with the ids the captured lines
  name.
- Every other file was written by hand, one per deciding case, in the line shapes the file above and the performance
  generator (`test/perf/generate.mjs`) show. They keep only the fields the adapter reads.
  - `linear.jsonl`: three question and answer turns in one chain.
  - `branches.jsonl`: an abandoned branch and the edited message that replaced it.
  - `compaction.jsonl`: a `compact_boundary` that continues from `logicalParentUuid`, and its summary message.
  - `hidden-lines.jsonl`: every kind of line that is not part of the conversation, between a question and its answer.
  - `parallel-tools.jsonl`: two tool calls of one assistant message, each result hanging off its own call.
  - `tool-results.jsonl`: results written as a string, as text blocks, as an error, with an image, and a call with none.
  - `images-and-elided.jsonl`: the references the helper writes for an image and for a string over 64 KiB.
  - `damaged.jsonl`: lines that are not JSON, not objects, without a uuid, with blocks of unknown or wrong shape.
- `harness-subagents.jsonl` was written by Claude Code 2.1.351 in the `subagents` mode of the same harness
  (`sh test/agents/run.sh subagents`, headless): one prompt whose answer starts three sub-agents with the `Agent` tool
  in one message, a quick one (`general-purpose`, "Count the lines") and a slow one (`Explore`, "Wait for a while"), both
  waited for, and one in the background ("Wait in the background", `run_in_background: true`); the results of the
  waited-for ones with their `toolUseResult` (`status` `completed`, `agentId`, `totalToolUseCount`, `totalDurationMs` and
  the final text in `content`), the background one's `async_launched` result, the parent's answer, the
  `task-notification` user line that says the background one ended (with its `<result>` and `<usage>`) and the parent's
  answer to it. The `api-request` lines are left out for their size and each attachment is cut to its `type`.
- `harness-subagent.jsonl` is the slow sub-agent's own transcript from the same run, written beside the parent's as
  `<session>/subagents/agent-<id>.jsonl`: every line marked `isSidechain` with the parent's `sessionId` and its
  `agentId`, the prompt the main agent gave it, its `Bash` call of `sleep 10`, the result and its final text. The same
  lines are left out and cut as in the parent's.
- `harness-handback.jsonl` was written by Claude Code 2.1.351 in the `handback` mode of the same harness
  (`sh test/agents/run.sh handback`, headless, script `test/agents/handback-proof.sh`, scenario in
  `test/agents/handback-capture/`): one prompt whose answer starts four background sub-agents with the `Agent` tool, the
  parent's lines only. The first ended with its notice (which names the call that started it), was then resumed through
  `SendMessage` (the parent loads the tool with `ToolSearch`, calls it with the agent id, and the tool result says it
  resumed the agent) and ended again: its second notice carries the same `<task-id>` and the `<tool-use-id>` of the
  `SendMessage` call. The second ended with an ordinary notice. The third had no notice when the run stopped. The fourth
  Agent call (a sub-agent type that does not exist) came back as an error result with no agent id. The harness writes the
  file as `parent.trimmed.jsonl`: the `api-request` lines are left out, each attachment is cut to its `type` and strings
  over 400 characters are cut; every id is kept. It holds the container's working folder (`/root/handback-work`) and no
  host path, user name or key (checked with `grep`).
- `harness-midcall.jsonl` was written by Claude Code 2.1.351 in the `midcall` mode of the same harness
  (`sh test/agents/run.sh midcall`, headless, script `test/agents/midcall-proof.sh`, scenario in the `midcall` entry of
  `test/agents/replies.json`): one prompt whose answer starts three background sub-agents with the `Agent` tool, then a
  slow `Bash` call (`sleep 12`), the parent's lines only. The first two sub-agents ended while that call ran, and Claude
  Code wrote each end as an attachment of type `queued_command` (`commandMode` and `origin.kind` `task-notification`,
  the notice as its `prompt`) right after the call's result, not as a user line; the queue operations before it carry the
  same notice. The parent then loaded `SendMessage` with `ToolSearch`, resumed the second one and ran a second slow
  call (`sleep 13`) during which it ended again: that notice names the `SendMessage` call's id and was written the same
  way. The third had no notice when the run stopped. The harness writes the file as `parent.trimmed.jsonl`: the
  `api-request` lines are left out, an attachment is cut to its `type` unless it is a queued command (kept whole but for
  its `renderedInHumanTurn` copy) and strings over 400 characters are cut; every id is kept. It holds the container's
  working folder (`/root/midcall-work`) and no host path, user name or key (checked with `grep`).
- `handback-notice.jsonl` is written by hand and was NOT captured. The pinned Claude Code offers the hand-back tool to
  no sub-agent offline (its gate is not reachable from the fake model server), so the harness cannot write the notice that
  follows a hand-back. The file holds one Agent call that ran in the background, its launch result with the agent id, the
  parent's answer and then a `<task-notification>` that names the agent id as its `<task-id>`, has no `<tool-use-id>` and
  says `completed`, as a session of 2026-12-20 showed (issue 0057, Evidence). Its lines take the shapes of
  `harness-handback.jsonl` and keep only the fields the adapter reads.
- `queue-hint.txt` and `queue-hint-cut.txt` are Claude Code 2.1.357 screens read with `hc read` while a message sent
  during the held turn waited in its queue, in a terminal set to 40 and to 28 columns (`stty cols`), on the same fake
  model server.
- `hint-example.txt`, `hint-suggestion.txt` and `open-on-sub-agent.txt` are Claude Code 2.1.357 screens read with
  `hc read` on the same fake model server: the example of a new session, the suggestion after a second turn (with
  `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=true`, a proxy answering the suggestion's request with "run the tests"), and the
  prompt after a sub-agent was chosen in the list under it.
- `request-*.txt` are Claude Code 2.1.351 screens read with `hc read` in the `requests` mode of the same harness
  (`sh test/agents/run.sh requests`, script `test/agents/requests-proof.sh`), one file per step of a case named in the
  file: the case (`questions`, `single`, `own`, `permission`, `denied`, `plan`), the step number and the key pressed
  before the read (`open` is the dialog as it first shows, `after` the screen once the answers went in). The fake model
  server asks the questions with `AskUserQuestion`, the permission and the denial with a `Bash` call under
  `--permission-mode default`, and the plan with `ExitPlanMode` under `--permission-mode plan`. Each holds only the
  container's working folder and the harness's own prompts (checked with `grep`).
- `get-usage-2.1.354-team.json` is the answer Claude Code 2.1.354 printed, on one line, to a `get_usage` control request
  with `skip_behaviors: true`, sent after `initialize` by the limits reader's own arguments and `--strict-mcp-config` on a
  machine signed in to a team subscription (one run the owner authorized, captured 2026-12-21). It is pretty-printed
  here; the test puts it back on one line. `rate_limits` is null although `rate_limits_available` is true, the same with
  the request sent at once or 3 s or 8 s after `initialize`. It holds a session of zeros and the subscription type, no
  account data.
