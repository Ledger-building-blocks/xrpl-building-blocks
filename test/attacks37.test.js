/* Round 37: real XRPL incidents. Batch amendment bug (Feb 2026: a crafted batch with a newly created account as a
   required signer could move funds without keys), Coreum bridge (Aug 2026: transactions that carried no real value
   were counted as deposits, ~200,000 XRP drained), xrpl.js backdoor (Apr 2025: hijacked npm token published
   key-stealing versions). "BLOCKED" is good. */
import fs from "fs";
import * as xrpl from "xrpl";
import * as split from "../blocks/atomic-split.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (_) {} controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address, program = W(), donor = W(), reserve = W(), ops = W(), fresh = W();
const RL = { currency: "524C555344000000000000000000000000000000", issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De" };
const inner = (from, to, value, x = {}) => ({ RawTransaction: { TransactionType: "Payment", Account: from, Destination: to, Amount: { ...RL, value }, Flags: split.TF_INNER_BATCH, ...x } });
const rules = { minIn: 100, asset: { ...RL, value: "100" }, expected: [{ to: reserve, amount: 3 }, { to: ops, amount: 7 }] };
const honest = [inner(donor, program, "100"), inner(program, reserve, "3"), inner(program, ops, "7")];
await attack("batch", "A batch that also creates a NEW account and has it act (the Feb 2026 batch-signer bug pattern)", async () =>
  split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: [...honest, { RawTransaction: { TransactionType: "Payment", Account: donor, Destination: fresh, Amount: "20000000", Flags: split.TF_INNER_BATCH } }, { RawTransaction: { TransactionType: "SetRegularKey", Account: fresh, RegularKey: W(), Flags: split.TF_INNER_BATCH } }] }, program, rules).ok);
await attack("batch", "A batch with an extra transaction from some third account riding along with the gift", async () =>
  split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: [...honest, { RawTransaction: { TransactionType: "AccountSet", Account: W(), Flags: split.TF_INNER_BATCH } }] }, program, rules).ok);
await attack("deposits", "Live dashboard counts payments that failed, or 'RLUSD' from a fake issuer, as donations (Coreum pattern)", async () => {
  const src = fs.readFileSync("../example-protocol.html", "utf8"), m = src.match(/async function refreshLive\(\)\{[\s\S]*?\n\}/);
  return !m || !/tesSUCCESS/.test(m[0]) || !/issuer/.test(m[0]);
});
await attack("supply chain", "The xrpl library could be swapped for a different (backdoored) version on install", async () => {
  const pk = JSON.parse(fs.readFileSync("package.json", "utf8")), lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
  const e = lock.packages && lock.packages["node_modules/xrpl"];
  return !(pk.dependencies.xrpl === "5.4.0" && e && e.version === "5.4.0" && /^sha512-/.test(e.integrity || ""));
});
await control("Honest gift: donor → program wallet, then 3% and 7% out", async () => split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: honest }, program, rules).ok);
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-37 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
