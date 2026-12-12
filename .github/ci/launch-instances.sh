#!/bin/bash
# How many activity instances ONE launch built, and which process they are in.
#
# The counter this replaces counted every "ruu : onCreate start" line in whatever the log happened to
# hold. On four heads now that read 2 for a launch that built one: the window still held the previous
# relaunch's instance (a CLEAR_TOP start issued before the force-stop, pid A), the force-stop destroyed
# it, and the settled cold start built one instance in pid B. Two lines, two processes, one instance
# per launch - and the assertion's own message already claimed "in one pid" while nothing checked it.
#
# So the count is scoped to a launch, and the launch is a fact in the log rather than an assumption:
# the last ActivityTaskManager START for this component, then the pid of the first instance built after
# it, then the instances in that pid after it. Anything it cannot establish is a refusal, never a 0:
#   no START line            -> "no launch in this log"
#   no instance after it     -> "the launch built no instance"
#   a second START after it  -> "ambiguous: another launch started inside the window"
# A prior process's instance is not counted, and a real double create in the target pid is.
#
# Usage: launch_instances <logfile> <component>
#   prints "<pid> <count>"; exits 1 with a reason on stderr when the evidence is missing or ambiguous.
launch_instances() {
  local f=$1 comp=$2
  [ -f "$f" ] || { echo "no log at $f" >&2; return 1; }
  # The launch records, in log order.
  local starts
  starts=$(grep -nF "ActivityTaskManager: START" "$f" | grep -F "cmp=$comp" || true)
  [ -n "$starts" ] || { echo "no launch of $comp in this log" >&2; return 1; }
  local last_start_ln
  last_start_ln=$(printf '%s\n' "$starts" | tail -1 | cut -d: -f1)
  # Instances built after that launch started: "MM-DD HH:MM:SS.mmm  PID  TID I ruu : onCreate start".
  local after
  after=$(awk -v n="$last_start_ln" 'NR > n' "$f" | grep -E ' [IWEF] ruu +: onCreate start$' || true)
  [ -n "$after" ] || { echo "the launch of $comp at line $last_start_ln built no instance" >&2; return 1; }
  local pid
  pid=$(printf '%s\n' "$after" | head -1 | awk '{print $3}')
  case "$pid" in ''|*[!0-9]*) echo "could not read a pid from the first instance line" >&2; return 1 ;; esac
  # Ambiguous means the log cannot attribute instances to this launch. Two ways that happens:
  # instances in more than one process after the launch (two processes cannot be one launch), or an
  # instance in the SAME process before it (a second launch into a live process, where the earlier
  # line could belong to either).
  local pids
  pids=$(printf '%s\n' "$after" | awk '{print $3}' | sort -u | grep -c .)
  [ "$pids" = "1" ] || { echo "ambiguous: instances in $pids processes after one launch" >&2; return 1; }
  local before
  before=$(awk -v n="$last_start_ln" 'NR < n' "$f" | grep -E ' [IWEF] ruu +: onCreate start$' | awk '{print $3}' | sort -u || true)
  if printf '%s\n' "$before" | grep -qx "$pid"; then
    echo "ambiguous: pid $pid built an instance before this launch too, so the count is not attributable to it" >&2
    return 1
  fi
  local n
  n=$(printf '%s\n' "$after" | awk -v p="$pid" '$3 == p' | grep -c . )
  echo "$pid $n"
}
