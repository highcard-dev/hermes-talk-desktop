# Contributing

Follow the README build instructions. Run npm run build, npm test and scripts/model.sh before Rust checks. From src-tauri run cargo fmt --check, cargo clippy --locked --all-targets -- -D warnings and cargo test --locked. Keep credentials, recordings and user-specific hosts out of tests and logs.

For releases, update the version in package.json, package-lock.json, src-tauri/tauri.conf.json, Cargo.toml and Cargo.lock together. Review docs/release.md. Tag a verified commit vX.Y.Z. Tags containing a hyphen create prereleases. The stable updater reads latest.json from the latest regular GitHub release. Maintain the matching private key in TAURI_SIGNING_PRIVATE_KEY and back it up separately. Never replace the public updater key without an upgrade plan. The optional Apple signing secrets are documented in the release workflow.
