#!/bin/sh
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
disk=/Volumes/ssd01
if [ "$(df -P "$disk" 2>/dev/null | awk 'END {print $NF}')" != "$disk" ] || [ ! -w "$disk" ]; then
  echo '需要已挂载且可写的 /Volumes/ssd01，本次没有在系统盘创建缓存。' >&2
  exit 1
fi
mkdir -p "$disk/tmp/codex"
work=$(mktemp -d "$disk/tmp/codex/star-region.XXXXXX")
trap 'rm -rf "$work"' EXIT
export TMPDIR="$work" UV_CACHE_DIR="$work/uv" UV_PYTHON_INSTALL_DIR="$work/python" XDG_CACHE_HOME="$work/cache" MPLCONFIGDIR="$work/mpl" PYTHONPYCACHEPREFIX="$work/pycache"
if [ -n "${REGION_PYTHON:-}" ]; then "$REGION_PYTHON" "$root/scripts/plan-region.py" "$@"
else uv run --python 3.12 --script "$root/scripts/plan-region.py" "$@"
fi
