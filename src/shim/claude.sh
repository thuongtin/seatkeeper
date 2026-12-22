#!/bin/sh
# Seatkeeper launch shim. Finds the account pinned to this bot or folder, then becomes the real
# Claude Code: same process id, arguments, signals and open files. If anything here fails, Claude
# Code starts exactly as it would without the shim.
self_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)

real=
old_ifs=$IFS
IFS=:
for dir in $PATH; do
  [ -x "$dir/claude" ] && [ ! -d "$dir/claude" ] || continue
  [ "$(CDPATH= cd -- "$dir" 2>/dev/null && pwd -P)" = "$self_dir" ] && continue
  real=$dir/claude
  break
done
IFS=$old_ifs
[ -n "$real" ] || real=$HOME/.local/bin/claude
[ -x "$real" ] || { echo "seatkeeper: Claude Code was not found on PATH" >&2; exit 127; }

runtime=$(cat "$self_dir/runtime" 2>/dev/null)
settings=
if [ -x "$runtime" ]; then
  settings=$(ELECTRON_RUN_AS_NODE=1 "$runtime" "$self_dir/resolve.mjs" "$@" </dev/null 2>/dev/null) || settings=
fi
[ -n "$settings" ] && [ -r "$settings" ] || exec "$real" "$@"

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
