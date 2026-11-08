#!/usr/bin/env bash
# Build and deploy the landing page to the Hangzhou ECS (k3s), served at https://zhuanzuya.zhiyuwujie.top.
#
#   CN_HOST=root@121.43.114.65 CN_KEY=~/.ssh/suki_cn deploy/deploy-site.sh
#
# Docker Hub is blocked from mainland China, so the amd64 image is built here and
# streamed into the node's containerd over SSH.
set -euo pipefail
cd "$(dirname "$0")/.."
HOST=${CN_HOST:-root@121.43.114.65}
KEY=${CN_KEY:-$HOME/.ssh/suki_cn}
SSH=(ssh -i "$KEY" -o BatchMode=yes "$HOST")

[ -z "$(git status --porcelain -- site deploy/k8s/site.yaml)" ] || { echo "commit first: the image is tagged with HEAD" >&2; exit 1; }
TAG=$(git rev-parse --short HEAD)-amd64
IMAGE=docker.io/library/zhuanzuya-site:$TAG

if ! "${SSH[@]}" "k3s ctr images ls -q | grep -qx '$IMAGE'"; then
  docker buildx build --platform linux/amd64 --provenance=false --sbom=false -t "zhuanzuya-site:$TAG" --load site
  docker save "zhuanzuya-site:$TAG" | gzip -1 | "${SSH[@]}" 'gunzip | k3s ctr images import - >/dev/null'
fi
echo "image $IMAGE"

sed -E "s#^([[:space:]]*image:[[:space:]]*)SITE_IMAGE[[:space:]]*\$#\1${IMAGE}#" deploy/k8s/site.yaml | tr -d '\r' \
  | "${SSH[@]}" 'set -e; K="k3s kubectl"; $K apply -f - ; $K -n zhuanzuya rollout status deploy/site --timeout=120s; $K -n zhuanzuya get pods'
echo done
