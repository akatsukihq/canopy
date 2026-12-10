#!/usr/bin/env bash
# Build one package in place and write what Piston's `ppman install` would leave behind:
# pkg-info.json (Makefile step), .env (package.js "Caching environment"), .ppman-installed.
#
# Supports `--build` (compile/extract only) and `--finalize` (metadata/.env only) so editing
# `run`, `environment`, `prompt-shim.cjs`, `sync.rb`, or `metadata.json` never invalidates the
# expensive compilation layer.
set -euo pipefail
mode=all
case "${1:-}" in
  --build|--finalize) mode=${1#--}; shift ;;
esac
lang=$1 ver=$2
dir=/piston/packages/$lang/$ver
cd "$dir"
if [[ $mode == all || $mode == build ]]; then
  chmod +x ./build.sh
  ./build.sh
fi
if [[ $mode == all || $mode == finalize ]]; then
  jq '.build_platform="docker-debian"' metadata.json > pkg-info.json
  env -i bash -c "cd '$dir'; source environment; env" \
    | grep -vE '^(PWD|OLDPWD|_|SHLVL)=' > .env
  date +%s%3N | tr -d '\n' > .ppman-installed
fi
