#!/usr/bin/env bash
set -euo pipefail
BRANCH="${1:-$(git rev-parse --abbrev-ref HEAD)}"
HEAD_SHA="${2:-$(git rev-parse HEAD)}"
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
  STATUS=$(echo "$OUT" | jq -r .status)
  if [ "$STATUS" = "completed" ]; then
    CONCL=$(echo "$OUT" | jq -r .conclusion)
    URL=$(echo "$OUT" | jq -r .url)
    echo "Run $RUN_ID completed: $CONCL ($URL)"
    echo "$OUT" | jq -r '.jobs[] | "  [\(.conclusion // .status)] \(.name) (id=\(.databaseId))"'
    if [ "$CONCL" != "success" ]; then
      echo "=== FAILED JOB LOGS (filtered) ==="
      for JID in $(echo "$OUT" | jq -r '.jobs[] | select(.conclusion == "failure") | .databaseId'); do
        JNAME=$(echo "$OUT" | jq -r ".jobs[] | select(.databaseId == $JID) | .name")
        echo "--- FAIL: $JNAME (job $JID) ---"
        gh api "repos/duckboy911/cc-switch-pure/actions/jobs/$JID/logs" 2>/dev/null \
          | sed -E 's/^[0-9TZ:.-]+ //' \
          | grep -E "error(\[E[0-9]+\])?:|-->|Diff in|TS[0-9]+:|FAIL |AssertionError|panicked|cannot find|unresolved import|no method named|mismatched types|not found in|##\[error\]" \
          | head -n 120 || true
      done
      exit 1
    fi
    exit 0
  fi
  sleep 12
done
