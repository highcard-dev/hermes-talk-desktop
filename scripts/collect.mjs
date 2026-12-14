import fs from "node:fs";
const [target, key] = process.argv.slice(2);
const root = "src-tauri/target/" + target + "/release/bundle/";
const name =
  "Hermes-Talk-Desktop_" + process.env.GITHUB_REF_NAME.slice(1) + "_" + key;
fs.mkdirSync("release", { recursive: true });
function copy(dir, ext) {
  const names = fs.readdirSync(root + dir).filter((n) => n.endsWith(ext));
  if (names.length !== 1) throw Error("Missing or ambiguous " + ext);
  fs.copyFileSync(root + dir + "/" + names[0], "release/" + name + ext);
}
if (key.startsWith("windows")) {
  copy("nsis", ".exe");
  copy("nsis", ".exe.sig");
} else {
  copy("dmg", ".dmg");
  copy("macos", ".app.tar.gz");
  copy("macos", ".app.tar.gz.sig");
}
