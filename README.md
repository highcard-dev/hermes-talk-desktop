# Hermes Talk Desktop

Hands-free [Hermes Talk](https://github.com/TheSmokeDev/hermes-talk) for macOS and Windows. A menu bar or system tray companion with local wake detection. Independent community project.

**Preview in development.** Use a trusted machine and SSH account. Anyone within microphone range can start a call and ask Hermes to use its tools.

## Build from source

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), stable Rust, Node 24, Python 3 and Bash. On Windows use Git Bash and the MSVC Rust toolchain.

```sh
npm ci
bash scripts/model.sh
npm run build
npm test
cd src-tauri
cargo test --locked
cargo run --locked
```

The build downloads the pinned English [sherpa-onnx keyword model](https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models) and checks its SHA-256. No download is needed for wake detection at runtime.
