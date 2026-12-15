# Hermes Talk Desktop

Hands-free [Hermes Talk](https://github.com/TheSmokeDev/hermes-talk) for macOS and Windows. A menu bar or system tray companion with local wake detection. Independent community project.

[Download from GitHub Releases](https://github.com/highcard-dev/hermes-talk-desktop/releases) · [Privacy](PRIVACY.md) · [Security](SECURITY.md)

| System | Download | Installation |
| --- | --- | --- |
| Windows x64 | `windows-x86_64.exe` | Run the per-user installer. |
| Mac with Apple Silicon | `darwin-aarch64.dmg` | Drag the app into Applications. |
| Mac with Intel | `darwin-x86_64.dmg` | Drag the app into Applications. |

Use macOS 14+ or Windows 10/11 with WebView2. Preview builds lack OS publisher certificates and may trigger warnings. The updater verifies signed packages separately. It checks GitHub daily and waits for you to choose **Install** from the tray. It never interrupts an active call.

**Before listening.** Use a trusted machine and SSH account. Anyone within microphone range can start a call and ask Hermes to use its tools.

## Build from source

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), stable Rust, Node 24, Python 3, Chrome for tests and Bash. On Windows use Git Bash and the MSVC Rust toolchain.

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
5. Say “Hello Druid”, “OK Druid”, “Hello Lugh” or “OK Lugh” (pronounced Lou). Wait for the rising ready chime, then speak. Say “please hang up”, choose **End conversation** to disconnect, or let the silence timeout expire. Closing settings leaves the application running.

**Access.** Remote mode uses an isolated `hermes serve` process and a private SSH standard I/O channel. The bundled Python adapter runs on the remote host. No public dashboard port is required. No manual token is needed for standard SSH configurations. The initial connection can take several seconds. The client never reads Hermes Desktop session credentials.

**Troubleshooting.** For SSH errors test `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes YOUR_ALIAS hostname`. On macOS, check System Settings → Privacy & Security → Microphone. On Windows, check Privacy & security → Microphone → Let desktop apps access your microphone. If the device changes, select System default and save again. A connected status checks Hermes configuration only. A complete call also needs access to OpenAI Realtime and working WebRTC networking.

**Recognition.** Short names have acoustic neighbors. “Hello Drew” or “Hello Lucas” may activate the assistant. Try a more distinctive phrase or lower sensitivity in noisy rooms. Headphones are recommended to prevent speaker feedback. This app does not verify who is speaking.

## Calls and memory

- **Voice** controls acknowledgement, connecting pulses, ready and disconnect tones. Choose a brief greeting, a personal greeting or silent pickup. Add short voice instructions here. They are stored in desktop settings and appended to the host instructions when a call opens.
- Say “please hang up” or “bitte auflegen” to request a farewell and disconnect. Use the tray menu for an immediate manual disconnect. Speech interpretation depends on the voice model.
- The client watches jobs started by this call, waits for a pause and announces results. Jobs can keep a call open past the normal silence timeout. Closing a call does not cancel server work. An approval notice requests review in Hermes and never authorizes work automatically.
- **General** can keep the authenticated connection warm. This contacts the server at startup and once a minute while listening. WebRTC and call audio start only on activation.
- **Memory** shows cache age and the latest background retrieval time. The [optional server companion](server/README.md) enables automatic Hindsight prefetch, direct recall and the working context switch. With fallback enabled, calls still connect while memory warms or is unavailable. The app can deliver context later in the same call. Standard Talk continues to load its own configured identity files.

## Development

- `bash scripts/wake-test.sh` exercises seven locally synthesized samples on macOS.
- `npm test` runs the built frontend in Chrome with a synthetic mic and mocked IPC. Set `HERMES_TEST_HOST` only for intentional live tests. These create real voice sessions with the host's provider and may incur costs.
- From src-tauri, `HERMES_TEST_HOST=alias cargo test access::tests::live -- --ignored` tests the SSH bridge and session mint.
- `npm run tauri build -- --no-bundle` builds locally without publishing.
- On Mac, `HERMES_TEST_HOST=alias bash scripts/live-mac.sh` exercises the native webview against a real SSH host. This build injects synthetic input in place of the microphone, mutes playback, blocks tool requests and checks incoming WebRTC audio energy. Set HERMES_TEST_HANGUP=1 to test spoken disconnect instead.
- `node scripts/verify.mjs path/to/installer.exe` verifies the adjacent updater signature and tests rejection of a modified copy in memory.
