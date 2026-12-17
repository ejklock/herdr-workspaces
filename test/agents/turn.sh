#!/bin/bash
# Inside the container: one agent runs the prompt headless on its fake model server, then the turn is checked on the
# server's request log and in the agent's transcript, which is saved.
# usage: turn.sh <claude|pi|opencode>
set -euo pipefail
# shellcheck source=agent-env.sh
. /agents/agent-env.sh
agent=$1
# A turn on the fake server takes seconds; past this the agent is stuck, not slow.
LIMIT=180
serve "$agent"
configure "$agent"
cd "$WORK"
case $agent in
  claude) timeout "$LIMIT" claude -p "$PROMPT" ;;
  pi) timeout "$LIMIT" pi -p --offline --no-context-files "$PROMPT" ;;
  # One argument per word: opencode run quotes an argument that holds a space when it joins them into the message.
  opencode) read -ra words <<< "$PROMPT"; timeout "$LIMIT" opencode run "${words[@]}" ;;
esac
server_got_tool_result "$agent"
save_transcript "$agent"
