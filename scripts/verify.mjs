import { readFileSync } from "node:fs";
import { verify, createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
function decode(armored) {
  return Buffer.from(armored, "base64").toString("utf8").split("\n");
}
export function valid(bytes, signature, pubkey) {
  const key = Buffer.from(decode(pubkey)[1], "base64");
  const [, sig, comment, global] = decode(signature);
  const envelope = Buffer.from(sig, "base64");
  if (
    envelope.subarray(0, 2).toString() !== "ED" ||
    !key.subarray(2, 10).equals(envelope.subarray(2, 10)) ||
    !comment.startsWith("trusted comment: ")
  )
    return false;
  const publicKey = {
    key: Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      key.subarray(10),
    ]),
    format: "der",
    type: "spki",
  };
  const hash = createHash("blake2b512").update(bytes).digest();
  return (
    verify(null, hash, publicKey, envelope.subarray(10)) &&
    verify(
      null,
      Buffer.concat([envelope.subarray(10), Buffer.from(comment.slice(17))]),
      publicKey,
      Buffer.from(global, "base64"),
    )
  );
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const pubkey = JSON.parse(readFileSync("src-tauri/tauri.conf.json")).plugins
    .updater.pubkey;
  for (const file of process.argv.slice(2)) {
    const data = readFileSync(file),
      sig = readFileSync(file + ".sig", "utf8");
    if (!valid(data, sig, pubkey)) throw Error("Invalid signature");
    data[0] ^= 1;
    if (valid(data, sig, pubkey)) throw Error("Accepted tampered artifact");
    console.log("Verified signature and rejected modified bytes for", file);
  }
}
