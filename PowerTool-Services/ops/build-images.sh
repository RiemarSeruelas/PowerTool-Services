#!/usr/bin/env bash
set -Eeuo pipefail
cd -- "$(dirname -- "$0")/.."
PT_TAG="${1:-5.0.0-candidate.1}"
[[ "$PT_TAG" =~ ^[a-zA-Z0-9._-]+$ ]]
python3 ops/verify-release.py
# This builds only Power Tool images on the selected NON-PRODUCTION builder.
docker build --target api -t "power-tool5-api:$PT_TAG" .
docker build --target bridge -t "power-tool5-bridge:$PT_TAG" .
docker build --target worker -t "power-tool5-worker:$PT_TAG" .
docker image inspect "power-tool5-api:$PT_TAG" "power-tool5-bridge:$PT_TAG" "power-tool5-worker:$PT_TAG" --format '{{.RepoTags}} {{.Id}}'
