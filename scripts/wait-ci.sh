#!/usr/bin/env bash
set -euo pipefail
BRANCH="${1:-$(git rev-parse --abbrev-ref HEAD)}"
HEAD_SHA="$(git rev-parse "${2:-HEAD}")"
WORKFLOW="${3:-ci.yml}"

RUN_ID=""
for _ in $(seq 1 25); do
  RUN_ID=$(gh run list --workflow "$WORKFLOW" --branch "$BRANCH" --limit 5 --json databaseId,headSha \
    --jq ".[] | select(.headSha == \"$HEAD_SHA\") | .databaseId" 2>/dev/null | head -n 1 || true)
  [ -n "$RUN_ID" ] && break
  sleep 3
done
if [ -z "$RUN_ID" ]; then
  echo "ERROR: Could not find workflow run ($WORKFLOW) for $BRANCH @ $HEAD_SHA" >&2
  exit 1
fi
echo "Tracking $WORKFLOW run $RUN_ID for $BRANCH @ ${HEAD_SHA:0:7}..."

while true; do
  OUT=$(gh run view "$RUN_ID" --json status,conclusion,url,jobs 2>/dev/null || true)
  if [ -z "$OUT" ]; then
    sleep 8
    continue
  fi
  STATUS=$(printf '%s' "$OUT" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("status",""))')
  if [ "$STATUS" = "completed" ]; then
    CONCL=$(printf '%s' "$OUT" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("conclusion",""))')
    URL=$(printf '%s' "$OUT" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("url",""))')
    echo "Run $RUN_ID completed: $CONCL ($URL)"
    printf '%s' "$OUT" | python3 -c '
import sys, json
d = json.load(sys.stdin)
for j in d.get("jobs", []):
    c = j.get("conclusion") or j.get("status")
    name = j["name"]
    jid = j["databaseId"]
    print(f"  [{c}] {name} (id={jid})")
'
    if [ "$CONCL" != "success" ]; then
      echo "=== FAILED JOB LOGS (filtered) ==="
      FAILED_JOBS=$(printf '%s' "$OUT" | python3 -c '
import sys, json
d = json.load(sys.stdin)
for j in d.get("jobs", []):
    if j.get("conclusion") == "failure":
        print(str(j["databaseId"]) + "\t" + j["name"])
')
      while IFS=$'\t' read -r JID JNAME; do
        [ -z "$JID" ] && continue
        echo "--- FAIL: $JNAME (job $JID) ---"
        gh api "repos/duckboy911/cc-switch-pure/actions/jobs/$JID/logs" 2>/dev/null \
          | sed -E 's/\x1b\[[0-9;]*[mK]//g; s/^[0-9TZ:.-]+ //' \
          | grep -E "error(\[E[0-9]+\])?:|Diff in|TS[0-9]+:|FAIL |AssertionError|panicked|cannot find|unresolved import|no method named|mismatched types|not found in|##\[error\]|ERR_PNPM|Cannot find|test result: FAILED|---- .* stdout ----" \
          | head -n 160 || true
      done <<< "$FAILED_JOBS"
      exit 1
    fi
    exit 0
  fi
  sleep 12
done
