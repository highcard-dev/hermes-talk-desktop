// Extract the fixed-width float log scores from this pinned SentencePiece unigram model.
import fs from "node:fs";
const model = fs.readFileSync(process.argv[2]);
let pos = 0;
const scores = [];
while (model[pos] === 10) {
  const end = pos + 2 + model[pos + 1];
  if (model[pos + 2] !== 10 || model[pos + 4 + model[pos + 3]] !== 21)
    throw Error("Unexpected piece schema");
  scores.push(model.readFloatLE(pos + 5 + model[pos + 3]));
  pos = end;
}
fs.writeFileSync(process.argv[3], scores.join("\n"));
