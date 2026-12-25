#!/bin/sh
# THE ONE DISPATCH PATH: the ref read first, the run read back after, and a run that was built from
# something other than the head you meant is cancelled rather than left to produce evidence.
#
# A workflow_dispatch names a BRANCH, not a commit. GitHub resolves that name when it accepts the
# request, so a dispatch sent in the same breath as a push can be built from the previous head - and
# the artifact it produces then describes a tree nobody was talking about. That happened on 25 Dec:
# a push was refused as non-fast-forward, the dispatch in the same command resolved the old ref, and
# the run would have been red for the one line the new commit adds. The run was caught by asking what
# it was built from, which is what this script does before and after.
#
#   GITHUB_TOKEN=... tools/dispatch-workflow.sh <workflow-file> --ref=<branch> --expect=<sha> \
#       --input=name=value [--input=name=value ...] [--repo=owner/name] [--wait=30] [--dry-run]
#
# The token is read from GITHUB_TOKEN or GH_TOKEN and never from an argument, because arguments end
# up in shell history and in `ps`.
set -eu

usage() {
  echo "usage: tools/dispatch-workflow.sh <workflow-file> --ref=<branch> --expect=<sha> --input=k=v [--input=k=v ...] [--repo=owner/name] [--wait=seconds] [--dry-run]" >&2
  exit 2
}

workflow=''
ref=''
expect=''
repo=''
wait_s=30
dry=0
inputs=''
for arg in "$@"; do
  case $arg in
    --ref=*) ref=${arg#--ref=} ;;
    --expect=*) expect=${arg#--expect=} ;;
    --repo=*) repo=${arg#--repo=} ;;
    --wait=*) wait_s=${arg#--wait=} ;;
    --input=*) inputs="$inputs${inputs:+
}${arg#--input=}" ;;
    --dry-run) dry=1 ;;
    -*) echo "dispatch-workflow: unknown option $arg" >&2; usage ;;
    *) if [ -n "$workflow" ]; then echo "dispatch-workflow: more than one workflow given" >&2; usage; fi; workflow=$arg ;;
  esac
done
[ -n "$workflow" ] || usage
[ -n "$ref" ] || usage
[ -n "$expect" ] || usage

# THE REF IS READ, NOT ASSUMED. git ls-remote uses the credential the push used, so this asks the same
# remote the same question, and it needs no API token to answer it.
remote_sha=$(git ls-remote origin "refs/heads/$ref" | awk '{print $1}')
if [ -z "$remote_sha" ]; then
  echo "dispatch-workflow: NOT DISPATCHED - the remote has no refs/heads/$ref" >&2
  exit 1
fi
if [ "$remote_sha" != "$expect" ]; then
  echo "dispatch-workflow: NOT DISPATCHED - refs/heads/$ref reads $remote_sha, but this dispatch is for $expect." >&2
  echo "dispatch-workflow: the push that was meant to land first did not, so a run here would be built from a tree nobody asked about." >&2
  exit 1
fi
echo "dispatch-workflow: refs/heads/$ref reads $remote_sha, which is the commit this dispatch is for"

if [ -z "$repo" ]; then
  repo=$(git config --get remote.origin.url | sed -e 's#^.*github.com[:/]##' -e 's#\.git$##')
fi
if [ -z "$repo" ]; then
  echo "dispatch-workflow: cannot work out owner/name from the remote; pass --repo" >&2
  exit 1
fi

# The inputs object is built with node, so a value containing quotes, spaces or a colon survives
# without a shell quoting rule of its own. A value with no '=' is refused rather than dropped.
body=$(printf '%s' "$inputs" | node -e '
  const raw = require("fs").readFileSync(0, "utf8");
  const out = { ref: process.argv[1], inputs: {} };
  for (const piece of raw.split("\n")) {
    if (!piece) continue;
    const i = piece.indexOf("=");
    if (i < 1) { console.error("dispatch-workflow: --input needs name=value, got " + JSON.stringify(piece)); process.exit(1); }
    out.inputs[piece.slice(0, i)] = piece.slice(i + 1);
  }
  process.stdout.write(JSON.stringify(out));
' "$ref")

if [ "$dry" = "1" ]; then
  echo "dispatch-workflow: dry run, would POST $workflow with $body"
  exit 0
fi

token=${GITHUB_TOKEN:-${GH_TOKEN:-}}
if [ -z "$token" ]; then
  echo "dispatch-workflow: NOT DISPATCHED - set GITHUB_TOKEN or GH_TOKEN" >&2
  exit 1
fi

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
code=$(curl -s -o /tmp/dispatch-workflow.out -w '%{http_code}' -X POST \
  -H "Authorization: token $token" -H 'Accept: application/vnd.github+json' \
  -d "$body" "https://api.github.com/repos/$repo/actions/workflows/$workflow/dispatches")
if [ "$code" != "204" ]; then
  echo "dispatch-workflow: NOT DISPATCHED - HTTP $code from the dispatch: $(cat /tmp/dispatch-workflow.out)" >&2
  exit 1
fi

# AND THE RUN IS READ BACK. The dispatch accepting a ref is not the same as the run being built from
# the commit that ref pointed at a second ago, so the run's own head_sha is compared, and a mismatch
# cancels the run instead of leaving it to produce an artifact about the wrong tree.
i=0
run=''
while [ "$i" -lt "$wait_s" ]; do
  sleep 2
  run=$(curl -s -H "Authorization: token $token" -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$repo/actions/runs?event=workflow_dispatch&branch=$ref&per_page=5" \
    | node -e '
      const runs = JSON.parse(require("fs").readFileSync(0, "utf8")).workflow_runs || [];
      const since = process.argv[1];
      const hit = runs.find((r) => r.created_at >= since);
      if (hit) process.stdout.write(JSON.stringify({ id: hit.id, sha: hit.head_sha, created: hit.created_at }));
    ' "$started")
  [ -n "$run" ] && break
  i=$((i + 2))
done
if [ -z "$run" ]; then
  echo "dispatch-workflow: DISPATCHED BUT NO RUN FOUND within ${wait_s}s for $ref; check the Actions tab by hand" >&2
  exit 1
fi
run_id=$(printf '%s' "$run" | node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(0,"utf8")).id))')
run_sha=$(printf '%s' "$run" | node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(0,"utf8")).sha))')
if [ "$run_sha" != "$expect" ]; then
  echo "dispatch-workflow: RUN $run_id WAS BUILT FROM $run_sha, not $expect - cancelling it." >&2
  curl -s -o /dev/null -X POST -H "Authorization: token $token" -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$repo/actions/runs/$run_id/cancel" || true
  exit 1
fi
echo "dispatch-workflow: run $run_id, head $run_sha, which is the commit this dispatch was for"
