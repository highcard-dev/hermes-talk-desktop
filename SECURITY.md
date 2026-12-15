# Security

Use a dedicated, least-privileged Hermes account and only trusted hosts. Wake phrases are not authentication. Nearby speech, recordings and speakers can activate a call. Restrict tool access on the server. Pause listening before sensitive conversations.

The app requires verified SSH host keys and noninteractive authentication. It does not forward the SSH agent. A temporary isolated backend receives a random token in a private runtime directory. The SSH adapter accepts only Talk session, status, tool, memory and run requests. The end_call function disconnects locally. Memory recall uses the optional server extension. The local dashboard connection only accepts loopback HTTP. Never expose a dashboard to the public internet for this app.

Report vulnerabilities privately through GitHub vulnerability reporting on this repository. Exclude credentials, call transcripts and personal configuration.
