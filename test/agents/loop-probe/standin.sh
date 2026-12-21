#!/bin/bash
# A stand-in for an agent, for the loop proof: it reports its status to Herdr over OSC 7501 (`state=<state>:app=claude-code`,
# ended by ESC and a backslash, octal 033 and 134), first "idle", then each word it reads from its terminal, so
# `hc send <terminal> -- working` changes the reported state.
printf '\033]7501;state=idle:app=claude-code\033\134'
while read -r state; do
  printf '\033]7501;state=%s:app=claude-code\033\134' "$state"
done
