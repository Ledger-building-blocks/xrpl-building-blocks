/* Round 36: Wintermute/Profanity 2022: keys made with weak randomness were recomputed and drained. Nothing secret
   (keys, shares, nonces, recipient codes, pallet codes) may come from Math.random, whose output can be predicted. */
import fs from "fs";
const files = [...fs.readdirSync("blocks").map(f => "blocks/" + f), ...["../delivery-test.html", "../example-protocol.html", "../example.html", "../ledger-watch.html", "test/testnet-runner.html"].filter(f => fs.existsSync(f))];
let bad = 0;
for (const f of files) {
  const code = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");   // comments don't count
  const hits = (code.match(/Math\.random\s*\(/g) || []).length;
  if (hits) { bad++; console.log(`✗ GOT THROUGH  ${f}: Math.random used ${hits}×`); }
}
console.log(`\nround-36: ${files.length} files checked, ${bad} use predictable randomness`);
if (bad) process.exitCode = 1;
