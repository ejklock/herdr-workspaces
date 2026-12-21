#!/bin/bash
# Sourced inside the container by every probe: one report per run. Each check is a unit of the probe's script; the run
# writes $REPORT_FILE (default /out/report.md) with one line per check and ends with a line that counts them.
#   - passed: <check>
#   - failed: <check>: <message> [screenshot: <path>]
#   - skipped: <check>: waits on "<check>" (failed)
#   Checks: 4 passed, 1 failed, 1 skipped
#
# unit <name> [--needs <check>]... <command> [args]: runs the command (a function of the probe) as the check <name> in a
#   subshell with the probe's own shell options, so an `exit`, a failed command under `set -e` or a failed `wait_for` ends
#   that check alone. The check passes when the subshell exits 0 and fails otherwise, with the last line the check wrote to
#   stderr as its message. A check that names a `--needs` check which did not pass is not run: it is skipped. The variables,
#   functions and working folder the check set carry on to the checks after it, whether it passed or failed.
# setup <name> [--needs <check>]... <command> [args]: a check every later check needs. When it fails, each check the probe's
#   script still has to run is skipped, the report ends and the probe exits 1.
# fact <text>: inside a check, a fact that held: the check's report line is one passed line per fact, named by its text,
#   and the check's own name counts as passed for the checks that need it.
# unmet <text> <message>: inside a check, a fact that did not hold, which does not end the check: one failed line named by
#   the text. The check's own name then counts as failed for the checks that need it.
# report_start <mode>: first call of the probe, before any check; plans the checks from the unit and setup lines of the
#   probe's script that start at the left margin and whose name is literal text (a check run inside a loop or a condition
#   is not planned).
# report_end: last call of the probe; prints the count line and exits 1 when a check failed.
# check_installed_mods <app home> [needs...]: one `herdr-app check` check per mod folder installed in the app home.
# unmet_here <message>: `unmet` named by the running check itself.
# skipped_check <text> <check it waits on>: inside a check, a fact the check could not state because the check it waits on
#   failed: one skipped line.
# report_node_checks <file> <status>: inside a check that ran a node script, turns the lines the script printed into facts:
#   `ok   <text>` and `fact: <text>` held, `FAIL <text>` did not, `SKIP <text> :: <check it waits on>` was not stated. It
#   returns 1 when the script's status is not 0 and it printed no `FAIL` line.
# A probe that takes shots defines report_shot <file>, which a failed check calls to leave the window's last frame, and
# sets REPORT_SHOT_DIR, the folder those frames go to.

REPORT_FILE=${REPORT_FILE:-/out/report.md}
REPORT_ROOT=$(dirname "$REPORT_FILE")
declare -A _R_STATE=()
_R_PLAN=()
_R_PASSED=0
_R_FAILED=0
_R_SKIPPED=0
_R_UNIT_DIR=
_R_UNIT_NAME=
_R_FUNCS=
_R_DIR=$(mktemp -d "${TMPDIR:-/tmp}/report.XXXXXX")

# report_start <mode>: empties the report and plans the checks of the script that called it.
report_start() {
  local script=${BASH_SOURCE[1]} name
  mkdir -p "$REPORT_ROOT"
  printf '# %s\n' "$1" > "$REPORT_FILE"
  _R_PLAN=()
  while IFS= read -r name; do _R_PLAN+=("$name"); done < <(
    sed -n 's/^\(unit\|setup\)[[:space:]]\{1,\}"\([^"$]*\)".*/\2/p' "$script"
  )
}

# _report_text <text>: the text on one line, cut to 400 characters.
_report_text() {
  printf '%s' "$1" | tr '\n\t' '  ' | sed 's/  */ /g' | cut -c1-400
}

# _report_line <line>: adds one line to the report and shows it.
_report_line() {
  printf '%s\n' "$1" >> "$REPORT_FILE"
  printf 'report %s\n' "$1"
}

# _report_pass <name>
_report_pass() {
  _R_STATE[$1]=passed
  _R_PASSED=$((_R_PASSED + 1))
  _report_line "- passed: $(_report_text "$1")"
}

# _report_fail <name> <message> [<screenshot>]
_report_fail() {
  local line
  line="- failed: $(_report_text "$1"): $(_report_text "$2")"
  _R_STATE[$1]=failed
  _R_FAILED=$((_R_FAILED + 1))
  [ -z "${3:-}" ] || line="$line [screenshot: ${3#"$REPORT_ROOT"/}]"
  _report_line "$line"
}

# _report_skip <name> <check it waits on> <that check's state>
_report_skip() {
  _R_STATE[$1]=skipped
  _R_SKIPPED=$((_R_SKIPPED + 1))
  _report_line "- skipped: $(_report_text "$1"): waits on \"$(_report_text "$2")\" (${3:-did not run})"
}

# _report_unrun_from <failed check>: skips each planned check that has not been run.
_report_unrun_from() {
  local planned
  for planned in "${_R_PLAN[@]}"; do
    [ -n "${_R_STATE[$planned]:-}" ] || _report_skip "$planned" "$1" failed
  done
}

# report_end: the count line, last in the report and last in the output.
report_end() {
  local line="Checks: $_R_PASSED passed, $_R_FAILED failed, $_R_SKIPPED skipped"
  printf '%s\n' "$line" >> "$REPORT_FILE"
  rm -rf "$_R_DIR"
  printf '%s\n' "$line"
  [ "$_R_FAILED" -eq 0 ] || exit 1
  exit 0
}

# fact <text>: see the header.
fact() {
  echo "fact: $*"
  if [ -n "$_R_UNIT_DIR" ]; then printf 'passed\t%s\n' "$*" >> "$_R_UNIT_DIR/results"; else _report_pass "$*"; fi
}

# unmet <text> <message>: see the header.
unmet() {
  echo "unmet: $1: $2" >&2
  if [ -n "$_R_UNIT_DIR" ]; then printf 'failed\t%s\t%s\n' "$1" "$2" >> "$_R_UNIT_DIR/results"; else _report_fail "$1" "$2"; fi
}

# unmet_here <message>: see the header.
unmet_here() {
  unmet "$_R_UNIT_NAME" "$1"
}

# skipped_check <text> <check it waits on>: see the header.
skipped_check() {
  echo "skipped: $1: waits on $2" >&2
  if [ -n "$_R_UNIT_DIR" ]; then printf 'skipped\t%s\t%s\n' "$1" "$2" >> "$_R_UNIT_DIR/results"; else _report_skip "$1" "$2" failed; fi
}

# report_node_checks <file> <status>: see the header.
report_node_checks() {
  local line rest failures=0
  while IFS= read -r line; do
    case $line in
      'ok   '*) fact "${line#ok   }" ;;
      'fact: '*) fact "${line#fact: }" ;;
      'FAIL '*)
        failures=$((failures + 1))
        unmet "${line#FAIL }" "the run found otherwise; the log above has the details"
        ;;
      'SKIP '*)
        rest=${line#SKIP }
        skipped_check "${rest%% :: *}" "${rest##* :: }"
        ;;
    esac
  done < "$1"
  [ "$2" -eq 0 ] || [ "$failures" -gt 0 ] || { echo "the script exited $2 and printed no failed check; the log above has the details" >&2; return 1; }
  return 0
}

# _report_dump <exit status> <unit folder>: the exit trap of a check's subshell. Writes what the check changed that the
# checks after it can read: its status, its variables, its functions and its working folder.
_report_dump() {
  local _u_status=$1 _u_dir=$2 _u_name _u_declaration _u_flags
  set +e
  trap - ERR
  printf '%s\n' "$_u_status" > "$_u_dir/status"
  {
    for _u_name in $(compgen -v); do
      case $_u_name in
        _R_* | _u_* | BASH* | COMP_* | EPOCH* | FUNCNAME | GROUPS | HISTCMD | LINENO | PIPESTATUS | PPID | RANDOM | SECONDS | SHELLOPTS | SRANDOM | UID | EUID | _ | IFS | OPTIND | OPTARG | OLDPWD | REPLY | DIRSTACK | MAPFILE) continue ;;
      esac
      _u_declaration=$(declare -p "$_u_name" 2> /dev/null) || continue
      _u_flags=${_u_declaration#declare }
      _u_flags=${_u_flags%% *}
      [[ $_u_flags == *r* ]] || printf '%s\n' "$_u_declaration"
    done
    for _u_name in $(compgen -A function); do
      case " $_R_FUNCS " in *" $_u_name "*) ;; *) declare -f "$_u_name" ;; esac
    done
    printf 'cd -- %q 2> /dev/null || true\n' "$PWD"
  } > "$_u_dir/state.part"
  mv "$_u_dir/state.part" "$_u_dir/state"
}

# _report_where <line> <command>: where a command failed under set -e, kept once.
_report_where() {
  [ -s "$_R_UNIT_DIR/where" ] || printf 'line %s: %s\n' "$1" "$2" > "$_R_UNIT_DIR/where"
}

# _report_body <unit folder> <command...>: what the subshell of a check runs.
_report_body() {
  _R_UNIT_DIR=$1
  shift
  trap '_report_dump "$?" "$_R_UNIT_DIR"' EXIT
  case $- in *e*)
    set -E
    trap '_report_where "$LINENO" "$BASH_COMMAND"' ERR
    ;;
  esac
  "$@"
}

# _report_slug <text>: the text as a file name.
_report_slug() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9' '-' | sed 's/--*/-/g; s/^-//; s/-$//' | cut -c1-60
}

# _report_failure_shot <check>: the file name of the frame report_shot left for a failed check, empty when the probe takes none.
_report_failure_shot() {
  local file
  [ -n "${REPORT_SHOT_DIR:-}" ] && [ "$(type -t report_shot)" = function ] || return 0
  file=$REPORT_SHOT_DIR/failed-$(_report_slug "$1").png
  report_shot "$file" > /dev/null 2>&1 || true
  [ -s "$file" ] && printf '%s' "$file"
  return 0
}

# unit: see the header.
unit() {
  local _u_name=$1 _u_needs=() _u_dep _u_state _u_dir _u_restore=0 _u_status _u_message _u_where _u_shot='' _u_result _u_text _u_why
  local _u_unmet=0 _u_listed=0
  shift
  while [ "${1:-}" = --needs ]; do
    _u_needs+=("$2")
    shift 2
  done
  for _u_dep in "${_u_needs[@]}"; do
    _u_state=${_R_STATE[$_u_dep]:-}
    if [ "$_u_state" != passed ]; then
      _report_skip "$_u_name" "$_u_dep" "${_u_state:-did not run}"
      return 0
    fi
  done
  echo "=== $_u_name"
  _R_UNIT_NAME=$_u_name
  _u_dir=$(mktemp -d "$_R_DIR/unit.XXXXXX")
  _R_FUNCS=$(compgen -A function | tr '\n' ' ')
  case $- in *e*) _u_restore=1 ;; esac
  set +e
  (
    [ "$_u_restore" -eq 0 ] || set -e
    _report_body "$_u_dir" "$@"
  ) 2> "$_u_dir/err"
  [ "$_u_restore" -eq 0 ] || set -e
  cat "$_u_dir/err" >&2
  _u_status=$(cat "$_u_dir/status" 2> /dev/null || echo 1)
  if [ -s "$_u_dir/state" ]; then
    sed 's/^declare /declare -g /' "$_u_dir/state" > "$_u_dir/state.global"
    # shellcheck disable=SC1091 # written by _report_dump
    . "$_u_dir/state.global" || true
  fi
  if [ -s "$_u_dir/results" ]; then
    _u_listed=1
    while IFS=$'\t' read -r _u_result _u_text _u_why; do
      if [ "$_u_result" = passed ]; then
        _report_pass "$_u_text"
      elif [ "$_u_result" = skipped ]; then
        _u_unmet=1
        _report_skip "$_u_text" "$_u_why" failed
      else
        _u_unmet=1
        _u_shot=$(_report_failure_shot "$_u_text")
        _report_fail "$_u_text" "$_u_why" "$_u_shot"
      fi
    done < "$_u_dir/results"
  fi
  if [ "$_u_status" -eq 0 ]; then
    if [ "$_u_unmet" -eq 1 ]; then _R_STATE[$_u_name]=failed
    elif [ "$_u_listed" -eq 1 ]; then _R_STATE[$_u_name]=passed
    else _report_pass "$_u_name"; fi
  else
    _u_message=$(grep -v '^[[:space:]]*$' "$_u_dir/err" | tail -1) || true
    _u_where=$(cat "$_u_dir/where" 2> /dev/null || true)
    [ -n "$_u_message" ] || _u_message="exited $_u_status"
    [ -z "$_u_where" ] || _u_message="$_u_message ($_u_where)"
    _u_shot=$(_report_failure_shot "$_u_name")
    _report_fail "$_u_name" "$_u_message" "$_u_shot"
  fi
  rm -rf "$_u_dir"
  return 0
}

# setup: see the header.
setup() {
  local _u_name=$1
  unit "$@"
  if [ "${_R_STATE[$_u_name]:-}" != passed ]; then
    _report_unrun_from "$_u_name"
    report_end
  fi
}

# _mod_loads <mod folder>: `herdr-app check` on one installed mod.
_mod_loads() {
  local out
  out=$("${H:?}" check "$1" 2>&1) || {
    echo "herdr-app check failed on $1: $(printf '%s' "$out" | grep -v '^WARN' | grep -v '^$' | tr '\n' ' ' | cut -c1-300)" >&2
    return 1
  }
}

# check_installed_mods: see the header.
check_installed_mods() {
  local home=$1 dir needs=() need
  shift
  for need in "$@"; do needs+=(--needs "$need"); done
  for dir in "$home"/mods/*/; do
    [ -d "$dir" ] || continue
    unit "herdr-app check passes on the mod $(basename "$dir")" "${needs[@]}" _mod_loads "${dir%/}"
  done
}
