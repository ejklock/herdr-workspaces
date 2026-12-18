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
