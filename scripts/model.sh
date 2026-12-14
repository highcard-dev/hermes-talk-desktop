#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest=src-tauri/resources/model
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
name=sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01
curl -fsSL --retry 3 "https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/$name.tar.bz2" -o "$work/model"
python3 -c 'import hashlib,sys; assert hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest()=="f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a"' "$work/model"
tar -xjf "$work/model" -C "$work"
mkdir -p "$dest"
for part in encoder decoder joiner; do
  cp "$work/$name/$part"-*.int8.onnx "$dest/$part.onnx"
done
cp "$work/$name"/{README.md,tokens.txt} "$dest/"
node scripts/scores.mjs "$work/$name/bpe.model" "$dest/scores.txt"
