#!/usr/bin/env bash
# Pushes the chart that installs without Cozystack as an OCI chart:
#
#   push-charts.sh <tree made by stage.sh> <oci://registry/path> [helm push flags...]
#
# It prints a reference with a digest, for signing.
set -euo pipefail

tree=${1:?say which tree}
target=${2:?say where to push}
shift 2
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

helm package "$tree/packages/apps/dormer" --destination "$tmp" >/dev/null
digest=$(helm push "$tmp"/dormer-*.tgz "$target" "$@" 2>&1 | sed -n 's/^Digest: //p')
[ -n "$digest" ] || { echo "the chart was not pushed" >&2; exit 1; }
echo "${target#oci://}/dormer@$digest"
