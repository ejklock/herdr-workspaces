#!/bin/bash
# Runs the harness's report library (report.sh) on small probes in a scratch folder, with no Docker, and checks the report
# each one writes: one line per check, a failed check that does not end the probe, a dependent check skipped by name, a
# setup that fails and skips what is left, facts as checks, and the count line last.
# usage: bash test/agents/report-test.sh
# shellcheck disable=SC2016 # each probe's body is a script that expands its variables when it runs, not here
set -u
DIR=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/report-test.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
FAILED=0

# probe <name> <body>: writes a probe that sources the library and runs the body between report_start and report_end.
probe() {
  {
    printf '#!/bin/bash\n%s\n' "${PROBE_OPTIONS:-set -euo pipefail}"
    printf 'REPORT_FILE=%s/%s.md\n. %s/report.sh\nreport_start probe\n' "$WORK" "$1" "$DIR"
    printf '%s\nreport_end\n' "$2"
  } > "$WORK/$1.sh"
  bash "$WORK/$1.sh" > "$WORK/$1.out" 2> "$WORK/$1.err"
  echo "$?" > "$WORK/$1.status"
}

# expect <label> <file> <text>: the file holds the line exactly.
expect() {
  if ! grep -qxF -- "$3" "$2"; then
    FAILED=$((FAILED + 1))
    echo "FAIL: $1: $2 has no line: $3" >&2
    sed 's/^/  | /' "$2" >&2
  fi
}

# expect_prefix <label> <file> <text>: the file holds a line that starts with the text.
expect_prefix() {
  if ! awk -v prefix="$3" 'index($0, prefix) == 1 { found = 1 } END { exit !found }' "$2"; then
    FAILED=$((FAILED + 1))
    echo "FAIL: $1: $2 has no line that starts with: $3" >&2
    sed 's/^/  | /' "$2" >&2
  fi
}

# expect_last <label> <file> <text>: the file's last line is the text.
expect_last() {
  if [ "$(tail -n 1 "$2")" != "$3" ]; then
    FAILED=$((FAILED + 1))
    echo "FAIL: $1: $2 ends with: $(tail -n 1 "$2")" >&2
  fi
}

# expect_status <label> <probe> <status>
expect_status() {
  if [ "$(cat "$WORK/$2.status")" != "$3" ]; then
    FAILED=$((FAILED + 1))
    echo "FAIL: $1: $2 exited $(cat "$WORK/$2.status"), not $3" >&2
  fi
}

# Two independent failures and a check that waits on the first: both failures are reported with their messages, the
# dependent is skipped naming the failed check, and the checks around them pass.
probe planted '
a_fails() { echo "boom in a" >&2; exit 1; }
b_fails() { echo "starting b"; false; }
a_passes() { :; }
unit "the first independent check" a_fails
unit "the second independent check" b_fails
unit "a check that waits on the first" --needs "the first independent check" a_passes
unit "a check that waits on nothing" a_passes
'
expect planted-1 "$WORK/planted.md" '- failed: the first independent check: boom in a'
expect planted-2 "$WORK/planted.md" '- skipped: a check that waits on the first: waits on "the first independent check" (failed)'
expect planted-3 "$WORK/planted.md" '- passed: a check that waits on nothing'
expect planted-4 "$WORK/planted.md" 'Checks: 1 passed, 2 failed, 1 skipped'
expect_last planted-5 "$WORK/planted.md" 'Checks: 1 passed, 2 failed, 1 skipped'
expect_last planted-6 "$WORK/planted.out" 'Checks: 1 passed, 2 failed, 1 skipped'
expect_status planted-7 planted 1
if ! grep -q '^- failed: the second independent check: exited 1 (line [0-9]*: false)$' "$WORK/planted.md"; then
  FAILED=$((FAILED + 1)); echo "FAIL: planted-8: a command that fails under set -e is named in the check's line" >&2; cat "$WORK/planted.md" >&2
fi

# A skipped check skips the checks that wait on it.
probe chain '
fails() { exit 1; }
nothing() { :; }
unit "the root" fails
unit "the middle" --needs "the root" nothing
unit "the leaf" --needs "the middle" nothing
'
expect chain-1 "$WORK/chain.md" '- skipped: the middle: waits on "the root" (failed)'
expect chain-2 "$WORK/chain.md" '- skipped: the leaf: waits on "the middle" (skipped)'

# What a check sets, a function it defines and the folder it moves to carry on to the next check, failed or not.
probe carry '
sets() { VALUE=from-the-check; declare -A TABLE=([k]=v); later() { echo later-called; }; mkdir -p "$PWD/sub"; cd sub; exit 0; }
reads() { [ "$VALUE" = from-the-check ] && [ "${TABLE[k]}" = v ] && [ "$(later)" = later-called ] && [ "$(basename "$PWD")" = sub ]; }
fails_after_setting() { LEFT=kept; exit 1; }
reads_left() { [ "$LEFT" = kept ]; }
unit "a check that sets state" sets
unit "a check that reads it" reads
unit "a check that sets state and fails" fails_after_setting
unit "a check that reads what the failed one set" reads_left
'
cd "$WORK" || exit 1
expect carry-1 "$WORK/carry.md" '- passed: a check that reads it'
expect carry-2 "$WORK/carry.md" '- passed: a check that reads what the failed one set'
cd "$DIR" || exit 1

# A setup that fails ends the probe: the checks the script still has to run are skipped and the status is 1.
probe setup_fails '
never_ready() { echo "the app did not start" >&2; return 1; }
nothing() { :; }
setup "the app starts" never_ready
unit "the first check after it" nothing
unit "the second check after it" nothing
echo "not reached" > "'"$WORK"'/reached"
'
expect_prefix setup-1 "$WORK/setup_fails.md" '- failed: the app starts: the app did not start'
expect setup-2 "$WORK/setup_fails.md" '- skipped: the first check after it: waits on "the app starts" (failed)'
expect setup-3 "$WORK/setup_fails.md" '- skipped: the second check after it: waits on "the app starts" (failed)'
expect_last setup-4 "$WORK/setup_fails.md" 'Checks: 0 passed, 1 failed, 2 skipped'
expect_status setup-5 setup_fails 1
[ ! -e "$WORK/reached" ] || { FAILED=$((FAILED + 1)); echo "FAIL: setup-6: the probe went on after its setup failed" >&2; }

# Facts a check states are checks of their own; a check that fails after one still reports it.
probe facts '
two_facts() { fact "the first fact held"; fact "the second fact held"; }
one_fact_then_fails() { fact "a fact before the failure"; echo "then it broke" >&2; exit 1; }
nothing() { :; }
unit "a check that states two facts" two_facts
unit "a check that waits on a fact" --needs "the second fact held" nothing
unit "a check that fails after a fact" one_fact_then_fails
'
expect facts-1 "$WORK/facts.md" '- passed: the first fact held'
expect facts-2 "$WORK/facts.md" '- passed: the second fact held'
expect facts-3 "$WORK/facts.md" '- passed: a check that waits on a fact'
expect facts-4 "$WORK/facts.md" '- passed: a fact before the failure'
expect facts-5 "$WORK/facts.md" '- failed: a check that fails after a fact: then it broke'
expect_last facts-6 "$WORK/facts.md" 'Checks: 4 passed, 1 failed, 0 skipped'

# A fact that did not hold is a failed check of its own that leaves the check running; the check counts as failed for the
# checks that wait on it.
probe unmet '
mixed() { fact "the first fact held"; unmet "the second fact" "it was 3, not 4"; fact "the third fact held"; }
nothing() { :; }
unit "a check with a fact that did not hold" mixed
unit "a check that waits on it" --needs "a check with a fact that did not hold" nothing
'
expect unmet-1 "$WORK/unmet.md" '- passed: the first fact held'
expect unmet-2 "$WORK/unmet.md" '- failed: the second fact: it was 3, not 4'
expect unmet-3 "$WORK/unmet.md" '- passed: the third fact held'
expect unmet-4 "$WORK/unmet.md" '- skipped: a check that waits on it: waits on "a check with a fact that did not hold" (failed)'
expect_last unmet-5 "$WORK/unmet.md" 'Checks: 2 passed, 1 failed, 1 skipped'

# The lines a node script prints become checks: what held passes, what did not fails, what a failed need left unstated is
# skipped, and a script that exits 1 with no failed line is itself a failed check.
probe node_lines '
printed() {
  printf '"'"'ok   the first thing held\nFAIL the second thing\nfact: a third thing  [file:3]\nSKIP a fourth thing :: the second thing\n'"'"' > "'"$WORK"'/node.out"
  report_node_checks "'"$WORK"'/node.out" 1
}
crashed() {
  printf '"'"'ok   it started\n'"'"' > "'"$WORK"'/node-crash.out"
  report_node_checks "'"$WORK"'/node-crash.out" 1
}
unit "a check that ran a node script" printed
unit "a check whose node script crashed" crashed
'
expect node-1 "$WORK/node_lines.md" '- passed: the first thing held'
expect node-2 "$WORK/node_lines.md" '- failed: the second thing: the run found otherwise; the log above has the details'
expect node-3 "$WORK/node_lines.md" '- passed: a third thing [file:3]'
expect node-4 "$WORK/node_lines.md" '- skipped: a fourth thing: waits on "the second thing" (failed)'
expect_prefix node-5 "$WORK/node_lines.md" '- failed: a check whose node script crashed: the script exited 1 and printed no failed check'
expect_last node-6 "$WORK/node_lines.md" 'Checks: 3 passed, 2 failed, 1 skipped'

# A probe that does not run under set -e keeps its own failures: a failing command is not a failed check by itself.
PROBE_OPTIONS='set -uo pipefail' probe no_errexit '
tolerant() { false; echo "went on"; }
explicit() { echo "FAIL: it did not hold" >&2; exit 1; }
unit "a check with a command that fails" tolerant
unit "a check that ends itself" explicit
'
expect no-errexit-1 "$WORK/no_errexit.md" '- passed: a check with a command that fails'
expect no-errexit-2 "$WORK/no_errexit.md" '- failed: a check that ends itself: FAIL: it did not hold'

# One check per installed mod: the app's own check runs on each folder under the app home's mods.
mkdir -p "$WORK/home/mods/good" "$WORK/home/mods/broken"
cat > "$WORK/app" <<'APP'
#!/bin/sh
[ "$1" = check ] || exit 2
case $2 in */broken) echo "WARN noise"; echo "expecting ';'"; echo "check failed: $2"; exit 1 ;; *) echo "check passed: $2" ;; esac
APP
chmod +x "$WORK/app"
probe mods '
H="'"$WORK"'/app"
check_installed_mods "'"$WORK"'/home"
'
expect mods-1 "$WORK/mods.md" '- passed: herdr-app check passes on the mod good'
if ! grep -q "^- failed: herdr-app check passes on the mod broken: .*expecting ';'" "$WORK/mods.md"; then
  FAILED=$((FAILED + 1)); echo "FAIL: mods-2: the broken mod's check line carries the app's message" >&2; cat "$WORK/mods.md" >&2
fi

if [ "$FAILED" -ne 0 ]; then echo "report-test: $FAILED failed" >&2; exit 1; fi
echo "report-test: every report as expected"
