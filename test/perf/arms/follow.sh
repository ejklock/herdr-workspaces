#!/bin/sh
# Reads Claude Code transcripts on the machine they live on, with POSIX sh and awk only (no jq, no bashisms).
# Herdr sends this file's text as `sh -c "<text>" follow <command> <args>`, so it is never written to disk, and every
# value reaches it as an argument that is checked before anything is read.
#
#   follow ROOT SECONDS BUDGET (PATH WHERE)...
#       Prints the whole new lines of the transcripts, filtered by the reference rules (elide-reference.mjs). WHERE is
#       an offset where a line starts (the call then waits up to SECONDS for a file to grow and prints nothing when none
#       does), `tail:W` (the last W bytes, from a line start) or `before:E:W` (the W bytes before the line start E).
#       The last two answer at once. BUDGET bounds the text printed for one file.
#         L <index> <start> <end> <text>             a delivered line, tab separated; end is the byte after its newline
#         F <index> <next> <size> <more> <first>     where to continue, the size seen, whether BUDGET stopped the file
#                                                    (1 or 0), and where its first whole line starts (empty: none)
#         S <index> <size>                           the file is shorter than the offset asked
#   usage ROOT PATH OFFSET [KEY...]
#       Prints one JSON line with the usage totals of the transcript from OFFSET on, each message counted once, the
#       offset after its last whole line, and the last 64 message keys; KEY... are the keys a previous call printed.
#
# ROOT is the folder the transcripts hang from (Claude Code's projects folder). A PATH is ROOT/<folder>/<session>.jsonl
# or ROOT/<folder>/<session>/subagents/agent-<id>.jsonl, with the session id in UUID form; after resolving symlinks it
# must still lie under ROOT. Exit 2: an argument was refused, nothing was read. Exit 3: a file is missing or outside ROOT.
LC_ALL=C
export LC_ALL
set -eu

DROP_TYPES="api-request,api-request-blob,api-request-route,api-request-shape,atis-latch,last-prompt,queue-operation,tools-used"
DROP_ATTACHMENTS="agent_listing_delta,date,deferred_tools_delta,environment,model,prompt_snapshot,remote_session_change,session_context,skill_listing"
OVERSIZED=65536
TICK=0.2
STEPS_PER_SECOND=5

refuse() {
  printf 'follow: %s\n' "$1" >&2
  exit 2
}

missing() {
  printf 'follow: %s\n' "$1" >&2
  exit 3
}

is_number() {
  case $1 in '' | *[!0-9]*) return 1 ;; esac
  [ "${#1}" -le 15 ]
}

is_plain_text() {
  case $1 in '' | *[[:cntrl:]]*) return 1 ;; esac
  return 0
}

is_uuid() {
  case $1 in
    [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) return 0 ;;
  esac
  return 1
}

is_name() {
  case $1 in '' | *[!A-Za-z0-9_-]*) return 1 ;; esac
  [ "${#1}" -le 64 ]
}

# A transcript path: under ROOT, in one of the two layouts, and still under ROOT once symlinks are resolved.
check_path() {
  case $2 in "$1"/*) ;; *) refuse "path is not under the root: $2" ;; esac
  is_plain_text "$2" || refuse "path holds a control character"
  rel=${2#"$1"/}
  folder=${rel%%/*}
  rest=${rel#*/}
  [ "$folder" != "$rel" ] || refuse "path has no folder: $2"
  case $folder in .* | *[!A-Za-z0-9_.-]*) refuse "folder name refused: $folder" ;; esac
  case $rest in
    */*)
      session=${rest%%/*}
      leaf=${rest#*/}
      is_uuid "$session" || refuse "session id is not a UUID: $session"
      case $leaf in subagents/agent-*.jsonl) ;; *) refuse "path is neither a transcript nor a sub-agent's: $2" ;; esac
      agent=${leaf#subagents/agent-}
      is_name "${agent%.jsonl}" || refuse "agent id refused: $agent"
      ;;
    *.jsonl) is_uuid "${rest%.jsonl}" || refuse "session id is not a UUID: ${rest%.jsonl}" ;;
    *) refuse "path is not a transcript: $2" ;;
  esac
  real=$(readlink -f -- "$2" 2>/dev/null) || missing "no such file: $2"
  case $real in "$3"/*) ;; *) missing "path leaves the root: $2" ;; esac
  [ -f "$real" ] || missing "not a regular file: $2"
}

check_root() {
  case $1 in /*) ;; *) refuse "root is not absolute: $1" ;; esac
  is_plain_text "$1" || refuse "root holds a control character"
  root_real=$(cd -P -- "$1" 2>/dev/null && pwd -P) || missing "no such root: $1"
}

file_size() {
  size=$(wc -c <"$1")
  size=$((size + 0))
}

# Walks a line's strings with awk's own split (strings sit at the even places once escapes are masked) and counts the
# brackets between them. The same rules as elide-reference.mjs.
AWK_SCAN='
function scan(line, start,    m, n, i, p, o, c, t, seg, len, nxt, k, d, at, head, bytes, pad, m5, dstart, dlen) {
  nsp = 0; ltype = ""; atype = ""; message_id = ""; request_id = ""; has_usage = 0
  usage_input = ""; usage_output = ""; usage_creation = ""; usage_read = ""
  m = line
  gsub(/\\./, "\001\001", m)
  n = split(m, parts, "\"")
  if (n % 2 == 0) return 0
  depth = 0; rootkey = ""; key2 = ""; p = 0; i = 1
  have_type = 0; have_kind = 0
  while (i <= n) {
    seg = parts[i]
    if (i % 2 == 1) {
      t = seg
      o = gsub(/[[{]/, "", t)
      c = gsub(/[]}]/, "", t)
      depth += o - c
      p += length(seg) + 1
      i++
      continue
    }
    len = length(seg)
    nxt = parts[i + 1]
    if (mode == "follow" && seg == "type" && substr(parts[i - 1], length(parts[i - 1]), 1) == "{" && i + 17 <= n \
        && nxt == ":" && parts[i + 2] == "image" && parts[i + 3] == "," && parts[i + 4] == "source" && parts[i + 5] == ":{" \
        && parts[i + 6] == "type" && parts[i + 7] == ":" && parts[i + 8] == "base64" && parts[i + 9] == "," \
        && parts[i + 10] == "media_type" && parts[i + 11] == ":" && parts[i + 13] == "," && parts[i + 14] == "data" \
        && parts[i + 15] == ":" && substr(parts[i + 17], 1, 2) == "}}" \
        && parts[i + 12] ~ "^[A-Za-z0-9.+/-]+$" && parts[i + 16] ~ "^[A-Za-z0-9+/=]*$") {
      dstart = p
      for (k = 0; k <= 15; k++) dstart += length(parts[i + k]) + 1
      dlen = length(parts[i + 16])
      pad = 0
      if (dlen >= 2 && substr(parts[i + 16], dlen - 1, 2) == "==") pad = 2
      else if (dlen >= 1 && substr(parts[i + 16], dlen, 1) == "=") pad = 1
      bytes = int(dlen * 3 / 4) - pad
      if (bytes < 0) bytes = 0
      nsp++
      sfrom[nsp] = p - 2; sto[nsp] = dstart + dlen + 3; skind[nsp] = "I"
      sa[nsp] = dstart; sb[nsp] = dlen; smedia[nsp] = parts[i + 12]; sbytes[nsp] = bytes
      depth--
      p = dstart + dlen + 3
      i += 17
      parts[i] = substr(parts[i], 3)
      continue
    }
    if (nxt ~ /^[ \t\r\n]*:/) {
      if (depth == 1) rootkey = seg
      if (depth == 2) key2 = seg
      value = (i + 2 < n && nxt ~ /^[ \t\r\n]*:[ \t\r\n]*$/) ? parts[i + 2] : ""
      is_string_value = (i + 2 < n && nxt ~ /^[ \t\r\n]*:[ \t\r\n]*$/)
      if (mode == "follow") {
        if (seg == "type" && is_string_value) {
          if (depth == 1 && !have_type) { ltype = value; have_type = 1 }
          else if (depth == 2 && rootkey == "attachment" && !have_kind) { atype = value; have_kind = 1 }
        }
      } else {
        if (depth == 1 && seg == "requestId" && is_string_value && request_id == "") request_id = value
        else if (depth == 2 && rootkey == "message" && seg == "id" && is_string_value && message_id == "") message_id = value
        else if (depth == 2 && rootkey == "message" && seg == "usage" && nxt ~ /^[ \t\r\n]*:[ \t\r\n]*\{/) has_usage = 1
        else if (depth == 3 && rootkey == "message" && key2 == "usage") number_field(seg, nxt)
      }
    } else if (mode == "follow" && len > limit) {
      nsp++
      sfrom[nsp] = p - 1; sto[nsp] = p + len + 1; skind[nsp] = "O"; sa[nsp] = p; sb[nsp] = len
    }
    p += len + 1
    i++
  }
  return 1
}

function number_field(name, after,    v, digits, follow_char) {
  v = after
  sub(/^[ \t\r\n]*:[ \t\r\n]*/, "", v)
  if (!match(v, /^[0-9]+/)) return
  digits = substr(v, 1, RLENGTH)
  follow_char = substr(v, RLENGTH + 1, 1)
  if (follow_char ~ /[.eE0-9]/) return
  if (name == "input_tokens" && usage_input == "") usage_input = digits + 0
  else if (name == "output_tokens" && usage_output == "") usage_output = digits + 0
  else if (name == "cache_creation_input_tokens" && usage_creation == "") usage_creation = digits + 0
  else if (name == "cache_read_input_tokens" && usage_read == "") usage_read = digits + 0
}
'

# In the two awk programs below the whole record is written `$ 0`: awk allows the space, and it keeps shellcheck from
# reading the field as a shell expansion inside the single quotes.
AWK_FOLLOW='
BEGIN {
  mode = "follow"; limit = oversized
  n = split(drop_types, list, ","); for (k = 1; k <= n; k++) drop_type[list[k]] = 1
  n = split(drop_attachments, list, ","); for (k = 1; k <= n; k++) drop_kind[list[k]] = 1
  pos = base; records = 0; looked = 0; delivered = 0; more = 0; has_first = 0; next_offset = base; have = 0
}
function handle(line, start, end,    ok, k, out, cur, ref) {
  records++
  next_offset = end
  if (align && records == 1) return
  looked++
  if (!has_first) { first = start; has_first = 1 }
  ok = scan(line, start)
  if (ok && ((ltype in drop_type) || (ltype == "attachment" && (atype in drop_kind)))) return
  out = line
  if (ok && nsp > 0) {
    out = ""; cur = 0
    for (k = 1; k <= nsp; k++) {
      out = out substr(line, cur + 1, sfrom[k] - cur)
      if (skind[k] == "I") ref = sprintf("{\"image\":{\"line\":%.0f,\"start\":%.0f,\"end\":%.0f,\"media_type\":\"%s\",\"bytes\":%d}}", start, start + sa[k], start + sa[k] + sb[k], smedia[k], sbytes[k])
      else ref = sprintf("{\"elided\":{\"line\":%.0f,\"start\":%.0f,\"end\":%.0f,\"bytes\":%d}}", start, start + sa[k], start + sa[k] + sb[k], sb[k])
      out = out ref
      cur = sto[k]
    }
    out = out substr(line, cur + 1)
  }
  printf "L\t%s\t%.0f\t%.0f\t%s\n", index_of_file, start, end, out
  delivered += length(out) + 1
  if (delivered >= budget) { more = 1; stop = 1 }
}
{
  if (have && !stop) handle(held, held_start, held_end)
  if (stop) exit
  held = $ 0; held_start = pos; held_end = pos + length($ 0) + 1; pos = held_end; have = 1
}
END {
  if (always || looked > 0) printf "F\t%s\t%.0f\t%.0f\t%d\t%s\n", index_of_file, next_offset, size, more, (has_first ? sprintf("%.0f", first) : "")
  exit (looked > 0 ? 0 : 1)
}
'

AWK_USAGE='
BEGIN {
  mode = "usage"; limit = 0
  n = split(keys, list, " "); for (k = 1; k <= n; k++) { seen[list[k]] = 1; order[++count] = list[k] }
  pos = base; next_offset = base; have = 0
}
function handle(line, end,    key) {
  next_offset = end
  if (index(line, "\"usage\"") == 0) return
  if (!scan(line, 0)) return
  if (!has_usage || message_id == "" || request_id == "") return
  if (message_id !~ /^[A-Za-z0-9_.-]+$/ || request_id !~ /^[A-Za-z0-9_.-]+$/ || length(message_id) > 128 || length(request_id) > 128) return
  key = message_id ":" request_id
  if (key in seen) return
  seen[key] = 1; order[++count] = key
  messages++
  total_input += usage_input + 0; total_output += usage_output + 0
  total_creation += usage_creation + 0; total_read += usage_read + 0
}
{
  if (have) handle(held, held_end)
  held = $ 0; held_end = pos + length($ 0) + 1; pos = held_end; have = 1
}
END {
  recent = ""
  for (k = (count > 64 ? count - 63 : 1); k <= count; k++) recent = recent (recent == "" ? "" : ",") "\"" order[k] "\""
  printf "{\"messages\":%d,\"input_tokens\":%.0f,\"output_tokens\":%.0f,\"cache_creation_input_tokens\":%.0f,\"cache_read_input_tokens\":%.0f,\"next\":%.0f,\"recent\":[%s]}\n", messages + 0, total_input + 0, total_output + 0, total_creation + 0, total_read + 0, next_offset, recent
}
'

# One look at one transcript: prints its records; the status is 0 when a whole line was looked at, else 1.
# $1 index, $2 path, $3 where (an offset, tail:W or before:E:W)
look() {
  file_size "$2"
  always=0
  align=0
  case $3 in
    tail:*)
      always=1
      to=$size
      width=${3#tail:}
      ;;
    before:*)
      always=1
      to=${3#before:}
      width=${to#*:}
      to=${to%%:*}
      [ "$to" -le "$size" ] || to=$size
      ;;
    *)
      if [ "$3" -gt "$size" ]; then
        printf 'S\t%s\t%s\n' "$1" "$size"
        return 0
      fi
      from=$3
      to=$size
      ;;
  esac
  if [ "$always" = 1 ]; then
    from=$((to > width ? to - width : 0))
    if [ "$from" -gt 0 ]; then
      from=$((from - 1))
      align=1
    fi
  fi
  length=$((to - from))
  if [ "$length" -le 0 ]; then
    [ "$always" = 0 ] || printf 'F\t%s\t%s\t%s\t0\t\n' "$1" "$from" "$size"
    return 1
  fi
  status=0
  { tail -c "+$((from + 1))" "$2" | head -c "$length"; printf X; } 2>/dev/null |
    awk -v index_of_file="$1" -v base="$from" -v align="$align" -v always="$always" -v size="$size" -v budget="$budget" \
      -v oversized="$OVERSIZED" -v drop_types="$DROP_TYPES" -v drop_attachments="$DROP_ATTACHMENTS" \
      "$AWK_SCAN $AWK_FOLLOW" || status=$?
  return "$status"
}

run_follow() {
  [ $# -ge 3 ] || refuse "usage: follow ROOT SECONDS BUDGET (PATH WHERE)..."
  root=$1
  seconds=$2
  budget=$3
  shift 3
  check_root "$root"
  is_number "$seconds" && [ "$seconds" -le 600 ] || refuse "seconds refused: $seconds"
  is_number "$budget" && [ "$budget" -ge 1 ] || refuse "budget refused: $budget"
  [ $(($# % 2)) -eq 0 ] && [ $# -ge 2 ] && [ $# -le 400 ] || refuse "wanted files come as PATH WHERE pairs"
  wait_for_growth=1
  specs=""
  index=0
  tab=$(printf '\t')
  while [ $# -gt 0 ]; do
    check_path "$root" "$1" "$root_real"
    case $2 in
      tail:*)
        is_number "${2#tail:}" || refuse "where refused: $2"
        wait_for_growth=0
        ;;
      before:*:*)
        end=${2#before:}
        width=${end#*:}
        end=${end%%:*}
        is_number "$end" || refuse "where refused: $2"
        is_number "$width" || refuse "where refused: $2"
        wait_for_growth=0
        ;;
      *) is_number "$2" || refuse "where refused: $2" ;;
    esac
    specs="$specs$index$tab$1$tab$2$tab-1
"
    index=$((index + 1))
    shift 2
  done
  advanced=0
  updated=""
  while IFS="$tab" read -r i path where examined; do
    [ -n "$i" ] || continue
    status=0
    look "$i" "$path" "$where" || status=$?
    [ "$status" -ne 0 ] || advanced=1
    updated="$updated$i$tab$path$tab$where$tab$size
"
  done <<EOF
$specs
EOF
  if [ "$advanced" = 1 ] || [ "$wait_for_growth" = 0 ]; then
    return 0
  fi
  steps=$((seconds * STEPS_PER_SECOND))
  while [ "$steps" -gt 0 ]; do
    steps=$((steps - 1))
    sleep "$TICK"
    specs=$updated
    updated=""
    while IFS="$tab" read -r i path where examined; do
      [ -n "$i" ] || continue
      file_size "$path"
      if [ "$size" != "$examined" ]; then
        status=0
        look "$i" "$path" "$where" || status=$?
        [ "$status" -ne 0 ] || advanced=1
      fi
      updated="$updated$i$tab$path$tab$where$tab$size
"
    done <<EOF
$specs
EOF
    [ "$advanced" = 0 ] || return 0
  done
}

run_usage() {
  [ $# -ge 3 ] || refuse "usage: usage ROOT PATH OFFSET [KEY]..."
  check_root "$1"
  check_path "$1" "$2" "$root_real"
  is_number "$3" || refuse "offset refused: $3"
  path=$2
  offset=$3
  shift 3
  [ $# -le 64 ] || refuse "at most 64 keys"
  keys=""
  for key in "$@"; do
    case $key in '' | *[!A-Za-z0-9_.:-]*) refuse "key refused" ;; esac
    [ "${#key}" -le 257 ] || refuse "key refused"
    keys="$keys $key"
  done
  file_size "$path"
  [ "$offset" -le "$size" ] || refuse "offset is past the end of the file"
  length=$((size - offset))
  { tail -c "+$((offset + 1))" "$path" | head -c "$length"; printf X; } 2>/dev/null |
    awk -v base="$offset" -v keys="$keys" "$AWK_SCAN $AWK_USAGE"
}

[ $# -ge 1 ] || refuse "usage: follow|usage ..."
command=$1
shift
case $command in
  follow) run_follow "$@" ;;
  usage) run_usage "$@" ;;
  *) refuse "unknown command: $command" ;;
esac
