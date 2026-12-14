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

## Setup

1. Install [Hermes Talk](https://github.com/TheSmokeDev/hermes-talk) on the Hermes host and configure **native OpenAI Realtime**. Test the dashboard Talk tab first. The client uses unbound calls and does not attach an existing chat.
2. Launch the app. Choose **Remote** and enter an SSH alias or `user@host`. Leave port and identity empty to honor your SSH preferences. OpenSSH must already recognize the host key and authenticate without a password prompt. Verify the host fingerprint independently before trusting a new host. Windows requires the OpenSSH client. The remote POSIX system needs Python 3.9+ and `hermes` in PATH or ~/.local/bin.
3. Alternatively, choose **Local** and enter the port and session token of your own loopback Hermes dashboard. If configured on the backend, also enter the separate Talk token. Leave credential fields blank to reuse the saved pair for that endpoint.
4. Choose **Test connection**, then **Listening** to edit the phrases and microphone. Save settings to start listening. Grant microphone permission when prompted. Keep the system microphone selected for the first call.
5. Say “Hello Druid”, “OK Druid”, “Hello Lugh” or “OK Lugh” (pronounced Lou). Wait for the tone, then speak. Choose **End conversation** to disconnect, or let the silence timeout expire. Closing settings leaves the application running.

**Access.** Remote mode uses an isolated `hermes serve` process and a private SSH standard I/O channel. The bundled Python adapter runs on the remote host. No public dashboard port is required. No manual token is needed for standard SSH configurations. The initial connection can take several seconds. The client never reads Hermes Desktop session credentials.

**Troubleshooting.** For SSH errors test `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes YOUR_ALIAS hostname`. On macOS, check System Settings → Privacy & Security → Microphone. On Windows, check Privacy & security → Microphone → Let desktop apps access your microphone. If the device changes, select System default and save again. A connected status checks Hermes configuration only. A complete call also needs access to OpenAI Realtime and working WebRTC networking.

## Development

- `bash scripts/wake-test.sh` exercises seven locally synthesized samples on macOS.
- `npm test` runs the built frontend in Chrome with a synthetic mic and mocked IPC. Set `HERMES_TEST_HOST` only for intentional live tests. These create real voice sessions with the host's provider and may incur costs.
- From src-tauri, `HERMES_TEST_HOST=alias cargo test access::tests::live -- --ignored` tests the SSH bridge and session mint.
- `npm run tauri build -- --no-bundle` builds locally without publishing.
