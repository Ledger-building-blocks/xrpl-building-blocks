/* Round 66: gift split, the fallback path. When the network refuses a Batch before applying anything, the split is
   sent as separate payments instead. If that fallback ever runs after the Batch DID apply, the donor pays twice and the
   program pays its shares twice. Real incidents copied:
   - Exchange double withdrawals after an ambiguous timeout (a retry treated "unknown" as "failed").
   - The XRPL Batch amendment bug (Feb 2026): an all-or-nothing Batch that applied only some of its inner payments.
   "BLOCKED" is good: no second set of payments. */
import * as xrpl from "xrpl";
import * as split from "../blocks/atomic-split.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const source = xrpl.Wallet.generate(), program = xrpl.Wallet.generate(), reserve = xrpl.Wallet.generate().address, ops = xrpl.Wallet.generate().address;
/* fake network: batchOutcome decides what happens to the Batch; innerResults: what each inner payment shows afterwards */
function net({ batchThrows = null, batchResult = "tesSUCCESS", innerResults = null }) {
  const sent = { batch: 0, plain: 0 }; let seq = 10;
  let at = 90000;
  return { sent, pause: async () => { at += 20000; },   // waiting: the ledger moves on
    async autofill(t) { const x = { ...t, Fee: "12", Sequence: seq++, LastLedgerSequence: 99999 };
      if (t.TransactionType === "Batch") x.RawTransactions = t.RawTransactions.map((r, i) => ({ RawTransaction: { ...r.RawTransaction, Fee: "0", SigningPubKey: "", Sequence: 100 + i } }));
      return x; },
    async submitAndWait(blob) { const tx = xrpl.decode(blob);
      if (tx.TransactionType === "Batch") { sent.batch++; if (batchThrows) { this._refused = xrpl.hashes.hashSignedTx(blob); throw new Error(batchThrows); } return { result: { validated: true, hash: "B", meta: { TransactionResult: batchResult } } }; }
      sent.plain++; return { result: { validated: true, hash: "P" + sent.plain, meta: { TransactionResult: "tesSUCCESS" } } }; },
    async request(q) { if (q.command === "ledger") return { result: { validated: true, ledger_index: at } };
      if (q.command === "tx") { if (q.transaction === this._refused) throw new Error("txnNotFound");   // a refused batch is on no ledger
      const i = (this._i = (this._i || 0) + 1) - 1; const r = innerResults ? innerResults[i % innerResults.length] : "tesSUCCESS";
      return { result: { validated: true, meta: { TransactionResult: r } } }; } throw new Error("unexpected " + q.command); } };
}
const gift = c => split.settleGift(c, { source, program, program: program, reserveAddr: reserve, opsAddr: ops, amount: 100, shares: { reserve: 0.1, ops: 0.1 }, makeAmount: v => String(Math.round(v * 1e6)) });
const paidTwice = async opts => { const c = net(opts); try { await gift(c); } catch (_) {} return c.sent.plain > 0; };

await attack("ambiguous error", "Batch applied, then the connection reports 'Temporarily unavailable': the split is sent again as plain payments", () =>
  paidTwice({ batchThrows: "Temporarily unavailable, please retry" }));
await attack("ambiguous error", "Batch applied, then 'WebSocket closed (auto-reconnect disabled)'", () =>
  paidTwice({ batchThrows: "WebSocket closed (auto-reconnect disabled)" }));
await attack("partial batch", "Batch bug: the gift applied but a share payment failed, and the fallback sends the gift again", () =>
  paidTwice({ innerResults: ["tesSUCCESS", "tecPATH_DRY", "tecPATH_DRY"] }));

await attack("ambiguous error", "The server sends the Batch on, then says the network has no Batch (temDISABLED): the split is sent again as plain payments", async () => { const c = net({ batchThrows: "temDISABLED" }), r = c.request; let asked = 0; c.request = async function (q) { if (q.command === "tx" && q.transaction === this._refused && ++asked > 1) return { result: { validated: true, hash: q.transaction, meta: { TransactionResult: "tesSUCCESS" } } }; return r.call(this, q); }; try { await gift(c); } catch (_) {} return c.sent.plain > 0; });
await control("Network without Batch (temDISABLED, nothing applied): falls back to plain payments once", async () => { const c = net({ batchThrows: "temDISABLED" }); const r = await gift(c); return !r.batched && c.sent.plain === 3; });
await control("Batch rolled back completely (every inner payment failed): falls back once", async () => { const c = net({ innerResults: ["tecPATH_DRY"] }); const r = await gift(c); return !r.batched && c.sent.plain === 3; });
await control("Batch fully applied: no plain payments", async () => { const c = net({}); const r = await gift(c); return r.batched && c.sent.plain === 0; });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-66 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
