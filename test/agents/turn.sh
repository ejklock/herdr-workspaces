#!/bin/bash
# Inside the container: one agent runs the prompt headless on its fake model server, then the turn is checked on the
# server's request log and in the agent's transcript, which is saved. Each step is a check of the run's report.
# usage: turn.sh <claude|pi|opencode>
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -euo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
agent=$1
# A turn on the fake server takes seconds; past this the agent is stuck, not slow.
LIMIT=180

fixtures() {
  serve "$agent"
  configure "$agent"
}

run_turn() {
  cd "$WORK"
  case $agent in
    claude) timeout "$LIMIT" claude -p "$PROMPT" ;;
    pi) timeout "$LIMIT" pi -p --offline --no-context-files "$PROMPT" ;;
    # One argument per word: opencode run quotes an argument that holds a space when it joins them into the message.
    opencode) read -ra words <<< "$PROMPT"; timeout "$LIMIT" opencode run "${words[@]}" ;;
  esac
}

tool_result_reached_server() {
  server_got_tool_result "$agent" || { echo "the fake model server was never sent the tool's output back" >&2; return 1; }
}

report_start "$agent"
setup "the fake model server starts and the agent's provider config is in place" fixtures
unit "the agent runs the prompt headless to its end" run_turn
unit "the fake model server is sent the tool's output back" --needs "the agent runs the prompt headless to its end" tool_result_reached_server
unit "the saved transcript holds the prompt, the tool call, the tool result and the final text" --needs "the agent runs the prompt headless to its end" save_transcript "$agent"
# Claude Code then runs the edit prompt as a turn of its own: a Write that makes a file, a Read of it, an Edit of it and a
# command that waits, then prints the file and its folder; the turn's transcript is saved apart. The harness fails when
# the Edit left no patch.
edit_turn_leaves_a_patch() {
  local edit_prompt
  edit_prompt=$(node -p 'require("/agents/replies.json").edit.prompt')
  timeout "$LIMIT" claude -p "$edit_prompt"
  cp "$(newest "$HOME/.claude/projects" '*.jsonl')" /out/transcripts/claude-edit.jsonl
  grep -q '"structuredPatch":\[{' /out/transcripts/claude-edit.jsonl || { echo "the edit turn's transcript holds no structuredPatch" >&2; return 1; }
  echo "transcript: /out/transcripts/claude-edit.jsonl ($(wc -c < /out/transcripts/claude-edit.jsonl) bytes, the Edit's patch present)"
}
if [ "$agent" = claude ]; then
  unit "Claude Code's edit turn leaves a patch in its transcript" --needs "the agent runs the prompt headless to its end" edit_turn_leaves_a_patch
fi
report_end
