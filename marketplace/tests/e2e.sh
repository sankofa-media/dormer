#!/usr/bin/env bash
# Installs the chart into a namespace of its own and reads the site:
#
#   KUBECONFIG=... marketplace/tests/e2e.sh [helm flags, such as --set image=...]
#
# The namespace enforces the restricted Pod Security Standard. The site has to
# answer in both languages, find its media, and name the address it is asked
# for in everything that search engines and feed readers get.
set -euo pipefail

chart=$(cd "$(dirname "$0")/.." && pwd)/repos/dormer/packages/apps/dormer
ns=dormer-e2e-$RANDOM
work=$(mktemp -d)
forward=
finish() {
  [ -z "$forward" ] || kill "$forward" 2>/dev/null || true
  kubectl delete namespace "$ns" --ignore-not-found --wait=false >/dev/null
  rm -rf "$work"
}
trap finish EXIT
die() { echo "FAIL $*" >&2; exit 1; }
ok() { echo "ok   $*"; }

# open: forwards a free port to the Service and sets url.
open() {
  [ -z "$forward" ] || kill "$forward" 2>/dev/null || true
  : >"$work/forward"
  kubectl -n "$ns" port-forward service/dormer :80 >"$work/forward" 2>&1 &
  forward=$!
  for _ in $(seq 50); do
    port=$(sed -n 's/^Forwarding from 127.0.0.1:\([0-9]*\).*/\1/p' "$work/forward")
    [ -z "$port" ] || break
    sleep 0.2
  done
  [ -n "$port" ] || { cat "$work/forward" >&2; die "no port-forward"; }
  url=http://127.0.0.1:$port
}

# addresses <expected origin>: every document names it, and none the one of the image.
addresses() {
  local page
  for page in / /ru/ /projects/bull-in-the-heather/ /ru/projects/bull-in-the-heather/ /sitemap.xml /robots.txt /llms.txt /projects.atom /ru/projects.atom; do
    curl -fsS "$url$page" -o "$work/page" || die "$page does not answer"
    ! grep -q dormer.example.org "$work/page" || die "$page still has the address of the image"
    grep -qF "$1/" "$work/page" || die "$page does not name $1"
  done
  ok "nine documents name $1"
}

kubectl create namespace "$ns" >/dev/null
kubectl label namespace "$ns" pod-security.kubernetes.io/enforce=restricted >/dev/null
helm install dormer "$chart" -n "$ns" --wait --timeout 5m "$@" >/dev/null
ok "installed without a host"
open
addresses "$url"
curl -fsS "$url/projects/bull-in-the-heather/" -o "$work/story"
media=$(grep -oE '/media/[a-z0-9/_-]+\.(webp|png)' "$work/story" | sort -u)
[ -n "$media" ] || die "the story has no pictures"
for file in $media; do curl -fsS "$url$file" -o /dev/null || die "$file is missing"; done
ok "all $(wc -l <<<"$media") pictures in the story load"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$url/projects/none/")" = 404 ] || die "an unknown page is not a 404"
ok "an unknown page is a 404"

helm upgrade dormer "$chart" -n "$ns" --reuse-values --set host=dormer.example.net --wait --timeout 5m >/dev/null
kubectl -n "$ns" rollout status deployment/dormer --timeout=2m >/dev/null
open
addresses https://dormer.example.net
[ "$(kubectl -n "$ns" get ingress dormer -o jsonpath='{.spec.rules[0].host} {.spec.tls[0].hosts[0]}')" = "dormer.example.net dormer.example.net" ] || die "no Ingress for the host"
ok "the host has an Ingress"

helm uninstall dormer -n "$ns" --wait >/dev/null
left=$(kubectl -n "$ns" get deployment,service,configmap,ingress -o name | grep -v kube-root-ca.crt || true)
[ -z "$left" ] || die "left behind: $left"
ok "removed without a trace"
