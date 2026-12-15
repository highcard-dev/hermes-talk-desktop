import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as read } from "node:fs";
const config = JSON.parse(read("src-tauri/tauri.conf.json"));
test("version matches Rust and npm", () => {
  assert.equal(config.version, JSON.parse(read("package.json")).version);
  assert.ok(
    read("src-tauri/Cargo.toml", "utf8").includes(
      'version = "' + config.version + '"',
    ),
  );
});
test("installer updates use pinned verification and HTTPS", () => {
  const updater = config.plugins.updater;
  assert.ok(config.bundle.createUpdaterArtifacts);
  assert.match(
    Buffer.from(updater.pubkey, "base64").toString(),
    /minisign public key/,
  );
  assert.equal(
    updater.endpoints[0],
    "https://github.com/highcard-dev/hermes-talk-desktop/releases/latest/download/latest.json",
  );
});
test("no startup window or remote scripts", () => {
  assert.equal(config.app.windows[0].visible, false);
  assert.equal(config.app.windows[0].skipTaskbar, true);
  assert.match(config.app.security.csp, /default-src 'self';/);
});
test("settings use a short SVG path without an inline data URL", () => {
  const html = read("dist/index.html", "utf8");
  assert.doesNotMatch(html, /data:image\/svg/i);
  assert.match(html, /<img[^>]*draggable="false"[^>]*src="\/icon.svg"/);
  assert.deepEqual(read("dist/icon.svg"), read("public/icon.svg"));
});
