#!/bin/zsh
# Start the yard: double-click this file in Finder, or run ./start.command in a terminal.
# It installs the packages the first time, starts the app on this Mac only (127.0.0.1) and opens
# your browser. Close the window (or press Ctrl+C) to stop it.

cd "$(dirname "$0")" || exit 1
URL="http://127.0.0.1:5173/"
WANT="$(cat .nvmrc 2>/dev/null || echo 26)"

say_and_wait() { echo; echo "$1"; echo; if [ -t 0 ]; then read -r "?Press Return to close. "; fi; exit 1; }

# Tested on macOS on Apple silicon only. Anything else gets a warning, not a refusal.
if [ "$(uname -s)" != "Darwin" ] || [ "$(uname -m)" != "arm64" ]; then
  echo "Note: this project is tested on macOS on Apple silicon. This machine is $(uname -s) $(uname -m)."
  echo "      It will probably run, but nothing here has been checked on it."
  echo
fi

# Homebrew's versioned Node is not on the PATH by itself
for dir in "/opt/homebrew/opt/node@${WANT}/bin" /opt/homebrew/bin; do
  [ -d "$dir" ] && case ":$PATH:" in *":$dir:"*) ;; *) PATH="$dir:$PATH" ;; esac
done
export PATH

# Homebrew's plain "node" is Node ${WANT} at the time of writing; once it moves on, the same version is "node@${WANT}"
HOW="    brew install node          (if that gives a newer version: brew install node@${WANT})"

command -v node >/dev/null 2>&1 || say_and_wait "Node.js is not installed. Install it with Homebrew, then start again:

$HOW"

# Node: tested with the version in .nvmrc. Anything from MIN (the "engines" range in package.json, which is
# what Vite needs) upward is let through with a warning; only older ones are refused.
MIN_MAJOR=22; MIN_MINOR=12
VERSION="$(node -p 'process.versions.node' 2>/dev/null)"
MAJOR="${VERSION%%.*}"; REST="${VERSION#*.}"; MINOR="${REST%%.*}"
case "${MAJOR:-x}${MINOR:-x}" in *[!0-9]*) say_and_wait "Could not tell which version of Node.js this is (node -v says: $(node -v 2>&1)). Install Node ${WANT}, then start again:

$HOW" ;; esac
if [ "$MAJOR" -lt "$MIN_MAJOR" ] || { [ "$MAJOR" -eq "$MIN_MAJOR" ] && [ "$MINOR" -lt "$MIN_MINOR" ]; }; then
  say_and_wait "This project needs Node ${MIN_MAJOR}.${MIN_MINOR} or newer (it is tested with Node ${WANT}); this Mac has Node ${VERSION}. Install a newer one, then start again:

$HOW"
elif [ "$MAJOR" != "$WANT" ]; then
  echo "Note: this project is tested with Node ${WANT} only; this Mac has Node ${VERSION}."
  echo "      Node ${MIN_MAJOR}.${MIN_MINOR} or newer is expected to work, but nothing here has been checked on it."
  echo
fi

# ./start.command --check   only looks at this machine and Node, and starts nothing
if [ "$1" = "--check" ]; then echo "Node ${VERSION}: all right to start."; exit 0; fi

# already running? then just open it
if curl -fsS --max-time 2 "${URL}__yard/layouts" >/dev/null 2>&1; then
  echo "The yard is already running. Opening ${URL}"
  open "$URL"
  exit 0
fi
if curl -sS --max-time 2 -o /dev/null "$URL" 2>/dev/null; then
  say_and_wait "Something else is already using ${URL} Stop that program, then start again."
fi

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "Getting the packages (first start only, about a minute)…"
  npm install || say_and_wait "The packages could not be installed. Check the messages above."
fi

# open the browser as soon as the app answers
( for i in {1..120}; do
    if curl -fsS --max-time 1 "${URL}__yard/layouts" >/dev/null 2>&1; then open "$URL"; exit 0; fi
    sleep 0.5
  done ) &

echo "Starting the yard at ${URL}  (close this window or press Ctrl+C to stop)"
exec npm run dev
