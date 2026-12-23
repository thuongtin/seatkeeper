#!/bin/sh
# Seatkeeper launch shim. Finds the account pinned to this bot or folder, then becomes the real
# Claude Code: same process id, arguments, signals and open files. If anything here fails, Claude
# Code starts exactly as it would without the shim, and a note says why the pin was not applied.
#
# It may be linked from another folder on PATH, so follow links to find the files kept beside it.
self=$0
while [ -L "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname -- "$self")/$link ;;
  esac
done
self_dir=$(CDPATH= cd -- "$(dirname -- "$self")" && pwd -P)

real=
old_ifs=$IFS
IFS=:
for dir in $PATH; do
  [ -x "$dir/claude" ] && [ ! -d "$dir/claude" ] || continue
  [ "$dir/claude" -ef "$self_dir/claude" ] && continue
  real=$dir/claude
  break
done
IFS=$old_ifs
[ -n "$real" ] || real=$HOME/.local/bin/claude
[ -x "$real" ] || { echo "seatkeeper: Claude Code was not found on PATH" >&2; exit 127; }

# Runs decide.mjs with one program. A program that hangs is ended, so it cannot hold up the launch.
ask() {
  ELECTRON_RUN_AS_NODE=1 "$@" </dev/null 2>/dev/null &
  child=$!
  (
    trap 'kill "$nap" 2>/dev/null; exit 0' TERM
    sleep "${SEATKEEPER_LIMIT:-6}" &
    nap=$!
    wait "$nap"
    kill -9 "$child"
  ) >/dev/null 2>&1 &
  guard=$!
  wait "$child"
  kill "$guard" 2>/dev/null
}

# Orca can replace the program that worked yesterday, so each one is judged by its answer.
answer=
try() {
  [ -x "$1" ] && [ ! -d "$1" ] || return 1
  program=$1
  shift
  answer=$(ask "$program" "$self_dir/decide.mjs" "$@" 2>/dev/null)
  case $answer in
    seatkeeper:*) return 0 ;;
  esac
  answer=
  return 1
}
while IFS= read -r candidate <&3; do
  try "$candidate" "$@" && break
done 3<<EOF
$(cat "$self_dir/runtimes" 2>/dev/null)
$(command -v node 2>/dev/null)
EOF

# A note is named after this process, which becomes Claude Code. It holds a fixed word, never a token.
note() {
  (
    umask 077
    mkdir -p "$self_dir/../launches" && printf '%s\n' "$1" > "$self_dir/../launches/$$"
  ) 2>/dev/null
}
settings=
case $answer in
  seatkeeper:pin:*)
    settings=${answer#seatkeeper:pin:}
    [ -r "$settings" ] || { settings=; note pin-file; } ;;
  seatkeeper:none) ;;
  seatkeeper:none:*) note "${answer#seatkeeper:none:}" ;;
  seatkeeper:failed:*) note "${answer#seatkeeper:failed:}" ;;
  *) note no-runtime ;;
esac
[ -n "$settings" ] || exec "$real" "$@"

# The file already contains any --settings given here, so drop the originals.
count=$#
skip=
literal=
while [ "$count" -gt 0 ]; do
  arg=$1
  shift
  count=$((count - 1))
  if [ -n "$literal" ]; then set -- "$@" "$arg"; continue; fi
  if [ -n "$skip" ]; then skip=; continue; fi
  case $arg in
    --) literal=1; set -- "$@" "$arg" ;;
    --settings) if [ "$count" -gt 0 ]; then skip=1; else set -- "$@" "$arg"; fi ;;
    --settings=*) ;;
    *) set -- "$@" "$arg" ;;
  esac
done
exec "$real" --settings "$settings" "$@"
