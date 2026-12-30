/* Round 75: fee spikes and stuck transactions. Real incidents copied:
   - Fee spikes during network congestion and spam waves (XRPL open-ledger fee escalation; Ethereum gas spikes where
     wallets paid hundreds of dollars for one transaction).
   - A server that inflates the fee it suggests (see round 69: one server is trusted to fill in the fee).
   - A connection that drops after sending: the app can't tell whether the payment went through, retries, and pays
     twice (exchange double withdrawals). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as pod from "../blocks/proof-of-delivery.js";
import * as vault from "../blocks/treasury-vault.js";
import * as dex from "../blocks/dex-convert.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const org = xrpl.Wallet.generate();
function net({ fee = "12", submitError = null }) { const sent = []; let at = 990; return { sent, pause: async () => { at += 20; },
  async request(q) { if (q.command === "ledger") return { result: { validated: true, ledger_index: at } }; throw new Error("txnNotFound"); },
  async autofill(t) { return { ...t, Fee: fee, Sequence: 5, LastLedgerSequence: 999 }; },
  async submitAndWait(blob) { sent.push(xrpl.decode(blob)); if (submitError) throw new Error(submitError); return { result: { validated: true, hash: "H", meta: { TransactionResult: "tesSUCCESS", nftoken_id: "00".repeat(32) } } }; } }; }
const rec = { t: "pod", id: "D-1", s: 1 };
const tok = { currency: "USD", issuer: xrpl.Wallet.generate().address, value: "10" };

await attack("fee spike", "The server fills in a fee of 1.9 XRP (normal is 0.00001) for a proof mint, and it's paid", async () => {
  const c = net({ fee: "1900000" }); await pod.mintProof(c, org, rec); return c.sent.length > 0; });
await attack("fee spike", "Same for a donor's XRP-to-stablecoin payment", async () => {
  const c = net({ fee: "1900000" }); await dex.payXrpReceiveToken(c, org, { destination: tok.issuer, amountOut: tok, maxXrp: 5, quotedXrp: 5 }); return c.sent.length > 0; });
await attack("unknown outcome", "The connection drops right after sending a proof mint: the error looks like a plain failure, with no hash to check", async () => {
  try { await pod.mintProof(net({ submitError: "WebSocket was closed" }), org, rec); return true; } catch (e) { return !(e.unknownOutcome && /^[0-9A-F]{64}$/.test(e.hash || "")); } });
await attack("unknown outcome", "Same for a treasury time-lock: the app retries and locks the money twice", async () => {
  try { await vault.lockRung(net({ submitError: "Request timed out" }), org, vault.planLadder(1200)[0], v => xrpl.xrpToDrops(String(v))); return true; }
  catch (e) { return !(e.unknownOutcome && e.hash); } });

await control("A normal fee goes through", async () => { const c = net({}); await pod.mintProof(c, org, rec); return c.sent.length === 1; });
await control("A definite refusal (temMALFORMED) is not marked as unknown", async () => {
  try { await pod.mintProof(net({ submitError: "Transaction failed, temMALFORMED" }), org, rec); return false; } catch (e) { return !e.unknownOutcome; } });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-75 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
process.exit(t || b ? 1 : 0);
