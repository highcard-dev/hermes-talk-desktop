# Privacy

Until you save the initial configuration, the app does not open a microphone. Once armed, a native worker feeds short, bounded buffers to a local English keyword detector. There is no ambient speech transcription, recording or audio upload. The app checks GitHub Releases at startup and daily. GitHub receives ordinary network request metadata. There is no usage analytics client.

Activation releases the wake microphone, discards buffered input and asks Hermes Talk for an unbound native voice session. When connected, fresh microphone samples go to OpenAI Realtime via WebRTC. The app ignores caption events. It does not write transcripts or audio files. Tool names, arguments and results pass through Hermes. The app never asks the dashboard to attach to an existing conversation.

Provider retention, server logs, delegated jobs, memory tools and third-party integrations are governed by their own policies. These can retain data from calls. This application cannot promise zero retention outside the desktop client. No call should be considered private from other people in the room.

Endpoint preferences and phrases live in the per-user app config directory. Optional credentials live in Keychain or Windows Credential Manager under dev.highcard.hermes-talk-desktop. Private SSH keys stay under OpenSSH control. Quit to stop the listener. To remove preferences, disable launch at login, quit, remove the app config directory and delete any corresponding credential entries.
