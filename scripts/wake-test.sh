#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../src-tauri"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PHRASES=$'Hello Druid\nOK Druid\nHello Lugh\nOK Lugh'
export WAKE_WAV="$work/test.wav"
for phrase in 'Hello druid' 'Okay druid' 'Hello Lou' 'Okay Lou' 'Hello world' 'Okay Google' 'Hello there'; do
  echo "Testing $phrase"
  say -v Samantha -r 145 -o "$WAKE_WAV" --data-format=LEI16@16000 "$phrase"
  case "$phrase" in
    'Hello world'|'Okay Google'|'Hello there') export NEGATIVE=yes ;;
    *) unset NEGATIVE ;;
  esac
  cargo test --locked detect_wave -- --ignored
done
