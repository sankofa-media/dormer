#!/usr/bin/env bash
# Deploy the review comments store next to the site: node:24-alpine plus deploy/review/server.mjs,
# a PVC, and an /api/review ingress on the Dormer host. Creates the access key once.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=$PWD
stand=${SANKOFA_ROOT:-$HOME/projects/sankofa}
source "$stand/hack/stand/env.sh"
host=${DORMER_HOST:-dormer.sankofa.black}
crane=${CRANE:-$HOME/go/bin/crane}
work=$(mktemp -d "${TMPDIR:-/tmp}/dormer-review.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/layer/app"
cp deploy/review/server.mjs "$work/layer/app/"
(cd "$work/layer" && find . -type d -exec chmod 755 {} + && find . -type f -exec chmod 644 {} + && TZ=UTC find . -exec touch -h -t 202601010000 {} + \
  && find . -mindepth 1 | LC_ALL=C sort | COPYFILE_DISABLE=1 tar --uid 0 --gid 0 --uname root --gname root --no-recursion -cf "$work/app.tar" -T -)
"$crane" append --platform linux/amd64 -b node:24-alpine -f "$work/app.tar" -t sankofa/dormer-review:dev -o "$work/review.tar" >/dev/null
image=$(cd "$stand" && hack/stand/push.sh dormer-review "$work/review.tar" | tail -1)
[[ $image =~ ^localhost:5000/sankofa/dormer-review@sha256:[a-f0-9]{64}$ ]] || { echo 'push failed' >&2; exit 1; }
km -n dormer get secret dormer-review >/dev/null 2>&1 || km -n dormer create secret generic dormer-review --from-literal=key="$(openssl rand -hex 16)"
sed -e "s#REVIEW_IMAGE#$image#g" -e "s#DORMER_HOST#$host#g" deploy/review.yaml | km apply -f -
km -n dormer rollout status deploy/dormer-review --timeout=180s
echo "Review store deployed: https://$host/api/review"
