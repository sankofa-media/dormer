#!/usr/bin/env bash
# Makes the tree that is published as the catalog artifact:
#
#   stage.sh <new directory>
#
# A release passes SITE_IMAGE, the image of the site with its digest. Without
# it the image in the chart stays.
set -euo pipefail

out=${1:?name a new directory}
market=$(cd "$(dirname "$0")/.." && pwd)
[ ! -e "$out" ] || { echo "stage.sh: $out exists; name a new directory" >&2; exit 2; }
mkdir -p "$(dirname "$out")"
cp -R "$market/repos/dormer" "$out"
if [ -n "${SITE_IMAGE:-}" ]; then
  python3 - "$out/packages/apps/dormer" "$SITE_IMAGE" <<'PY'
import pathlib
import re
import sys

chart, image = pathlib.Path(sys.argv[1]), sys.argv[2]
for name, pattern in (("values.yaml", r"(?m)^(image: ).*$"), ("values.schema.json", r'("default": ")ghcr\.io/[^"]*')):
    text, n = re.subn(pattern, lambda m: m.group(1) + image, (chart / name).read_text(encoding="utf-8"))
    if n != 1:
        sys.exit(f"{name}: found {n} images, expected one")
    (chart / name).write_text(text, encoding="utf-8")
PY
  # The catalog entry carries the schema.
  python3 "$market/tools/gen-appdefs.py" "$out/packages/system/dormer-rd" >/dev/null
fi
echo "$out"
