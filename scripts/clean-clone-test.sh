#!/bin/bash
# Proves the repo works from nothing: clone what is committed into a temporary folder, install,
# and run the whole test suite twice in a row.   npm run test:clean-clone
# (Uncommitted changes are not in the clone. Commit first.)
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/yard-world-clean.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
echo "== clean clone of $(git -C "$REPO" rev-parse --short HEAD) =="
git clone --quiet "$REPO" "$WORK/yard-world"
cd "$WORK/yard-world"
echo "== npm ci =="
npm ci --no-audit --no-fund
echo "== browsers =="
npx playwright install webkit chromium
for run in 1 2; do
  echo "== npm test, run $run of 2 =="
  npm test
  mkdir -p "$REPO/test-results/clean-clone"
  cp test-results/performance.md "$REPO/test-results/clean-clone/performance-run$run.md" 2>/dev/null || true
done
echo "== passed twice from a clean clone =="
