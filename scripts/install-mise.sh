#!/usr/bin/env bash
# Shared by the devcontainer image and setup.sh on machines without mise.
set -euo pipefail

if command -v mise >/dev/null; then
  exit 0
fi

version=2026.12.1
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform=linux-x64; sha=54d8ad3a649752eebefb30d4e9bc6febc9f158fc6f472ff51a38e6a777c3a610 ;;
  Linux-aarch64|Linux-arm64) platform=linux-arm64; sha=a82a02048e4802535fa703a2d197885f64a840c97bb5592ca81a1a020a9e864f ;;
  Darwin-x86_64) platform=macos-x64; sha=4f78396de8ec510ea63bddda771071fe33a09d126363256930ab7c7c1f4c634c ;;
  Darwin-arm64) platform=macos-arm64; sha=02d17fa1533dab5ecc6d81f61542c25a5a48185d7ac1f8d82e8a9be2334b8f05 ;;
  *) echo "Unsupported platform $(uname -sm)" >&2; exit 1 ;;
esac

mkdir -p "$HOME/.local/bin"
binary="$(mktemp "$HOME/.local/bin/mise.XXXXXX")"
trap 'rm -f "$binary"' EXIT
curl -fsSL "https://github.com/jdx/mise/releases/download/v$version/mise-v$version-$platform" -o "$binary"
if command -v sha256sum >/dev/null; then
  printf '%s  %s\n' "$sha" "$binary" | sha256sum -c -
else
  printf '%s  %s\n' "$sha" "$binary" | shasum -a 256 -c -
fi
chmod 755 "$binary"
mv "$binary" "$HOME/.local/bin/mise"
