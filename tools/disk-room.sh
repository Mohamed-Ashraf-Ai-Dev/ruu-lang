#!/bin/sh
# HOW MUCH ROOM IS LEFT, ASKED BEFORE A RUN RATHER THAN AT 97%.
#
# On 2 January 2027 a machine reached 97% of a 30 GB cap while six CI runs were in flight. Clearing
# space removed the primary clone, and because every worktree's gitdir entry lives inside it,
# thirteen worktrees became "fatal: not a git repository" in one command - taking with them a commit
# that existed only locally. A lane that discovers the cap mid-flight deletes whatever is nearest,
# and the nearest thing is the one everything else points at.
#
# So this prints the number before the work starts, and the worktrees sorted oldest first, because
# pruning those is what makes room. It reads; it never writes and never deletes. Pruning is a
# decision, so the decision is printed as the command to run.
#
#   tools/disk-room.sh                      # free MB, worktree count and sizes, verdict
#   tools/disk-room.sh --need-mb 4000       # refuse below 4 GB free
#   tools/disk-room.sh --max-worktrees 6    # refuse above 6 worktrees
#
# Exit 0 when there is room, 1 when there is not (naming which test failed), 2 on a bad invocation.
# The primary clone is never proposed for removal: it is the repository every worktree points into.
set -eu

need_mb=2000
max_worktrees=12
list_n=10

usage() {
  sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --need-mb) need_mb=$2; shift 2 ;;
    --max-worktrees) max_worktrees=$2; shift 2 ;;
    --list) list_n=$2; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "disk-room: unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

case "$need_mb$max_worktrees$list_n" in
  *[!0-9]*) echo "disk-room: --need-mb, --max-worktrees and --list take a number" >&2; exit 2 ;;
esac

root=$(git rev-parse --show-toplevel 2>/dev/null) || {
  echo "disk-room: not inside a git work tree" >&2; exit 2
}

# The filesystem the repository is on, in MB. -P keeps a long device name on one line.
free_mb=$(df -Pm "$root" | awk 'NR==2 {print $4}')

# git worktree list --porcelain: blocks of "worktree <path>", blank line between. The FIRST one is
# the primary clone, which is the repository itself and never a candidate for removal.
primary=$(git worktree list --porcelain | awk '/^worktree / {print $2; exit}')

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT INT TERM
git worktree list --porcelain | awk '/^worktree / {print $2}' | while read -r p; do
  [ -d "$p" ] || continue
  mb=$(du -sm "$p" 2>/dev/null | awk '{print $1}')
  age_days=$(( ( $(date +%s) - $(stat -c %Y "$p" 2>/dev/null || date +%s) ) / 86400 ))
  printf '%s\t%s\t%s\n' "$age_days" "${mb:-0}" "$p" >> "$tmp"
done

count=$(wc -l < "$tmp" | tr -d ' ')
total_mb=$(awk -F'\t' '{s+=$2} END {print s+0}' "$tmp")

echo "disk-room: $(printf '%s' "$root")"
echo "disk-room: free ${free_mb} MB on this filesystem, need ${need_mb} MB"
echo "disk-room: ${count} worktree(s) including the primary, ${total_mb} MB in total, limit ${max_worktrees}"
echo "disk-room: oldest ${list_n} worktree(s), age in days, size in MB:"
sort -rn "$tmp" | head -n "$list_n" | while IFS='	' read -r age mb p; do
  mark=''
  [ "$p" = "$primary" ] && mark=' (primary clone - never removed)'
  printf '  %4s d  %6s MB  %s%s\n' "$age" "$mb" "$p" "$mark"
done

# The prune commands, oldest first, primary excluded. Printed rather than run: removing a worktree
# throws away whatever is in it, including a commit nobody pushed.
prune=$(sort -rn "$tmp" | while IFS='	' read -r age mb p; do
  [ "$p" = "$primary" ] && continue
  printf 'git worktree remove %s\n' "$p"
done | head -n "$list_n")
[ -n "$prune" ] && {
  echo "disk-room: to make room, oldest first (each line discards whatever that worktree holds):"
  printf '%s\n' "$prune" | sed 's/^/  /'
}

status=0
if [ "$free_mb" -lt "$need_mb" ]; then
  echo "disk-room: REFUSE - ${free_mb} MB free is below ${need_mb} MB" >&2
  status=1
fi
if [ "$count" -gt "$max_worktrees" ]; then
  echo "disk-room: REFUSE - ${count} worktrees is above ${max_worktrees}" >&2
  status=1
fi
[ "$status" -eq 0 ] && echo "disk-room: ok"
exit "$status"
