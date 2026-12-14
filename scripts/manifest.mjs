import fs from "node:fs";
const tag = process.env.GITHUB_REF_NAME,
  version = tag.slice(1);
const platforms = {};
for (const key of ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"]) {
  const binary =
    "Hermes-Talk-Desktop_" +
    version +
    "_" +
    key +
    (key.startsWith("windows") ? ".exe" : ".app.tar.gz");
  const signature = fs
    .readFileSync("release/" + binary + ".sig", "utf8")
    .trim();
  if (!signature || !fs.statSync("release/" + binary).size)
    throw Error("Missing package " + key);
  platforms[key] = {
    signature,
    url:
      "https://github.com/" +
      process.env.GITHUB_REPOSITORY +
      "/releases/download/" +
      tag +
      "/" +
      binary,
  };
}
fs.writeFileSync(
  "release/latest.json",
  JSON.stringify(
    { version, platforms, pub_date: new Date().toISOString() },
    null,
    2,
  ),
);
