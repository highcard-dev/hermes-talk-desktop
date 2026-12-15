#!/usr/bin/env bash
# Explicit live call using synthetic speech. No physical input or output devices.
set -euo pipefail
: "${HERMES_TEST_HOST:?Set HERMES_TEST_HOST to a trusted SSH alias}"
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export HERMES_TEST_AUDIO="$work/request.wav"
phrase='Please say hello and nothing else.'
if [[ -n "${HERMES_TEST_HANGUP:-}" ]]; then phrase='Please hang up this call now.'; fi
say -v Samantha -r 150 -o "$HERMES_TEST_AUDIO" --data-format=LEI16@16000 "$phrase"
npm run build
cd src-tauri
cargo run --locked --features smoke
