/* Round 79, gift split: an answer that isn't from a validated ledger is not final. The batch may still land, so it
   must never be marked safe to send the same payments again one by one (that would pay twice). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as split from "../blocks/atomic-split.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate();
const fast = async fn => { const realT = globalThis.setTimeout; globalThis.setTimeout = (f, ms) => realT(f, Math.min(ms || 0, 1)); try { return await fn(); } finally { globalThis.setTimeout = realT; } };

await attack("not final", "A gift-split batch is answered from a ledger that isn't validated: marked safe to send the payments again one by one", async () => {
  const outer = W(), c = { autofill: async t => ({ ...t, Fee: "40", Sequence: 7, LastLedgerSequence: 99 }), request: async () => ({ result: {} }), submitAndWait: async () => ({ result: { hash: "H", validated: false, meta: { TransactionResult: "tecINTERNAL" } } }) };
  const inner = [W(), W()].map((w, i) => ({ TransactionType: "Payment", Account: outer.address, Destination: w.address, Amount: "10", Sequence: 8 + i, Fee: "0", SigningPubKey: "", Flags: 0x40000000 }));
  let e; try { await split.submitBatch(c, outer, inner.map(t => ({ RawTransaction: t })), [], {}); } catch (x) { e = x; }
  return !e || e.fallbackSafe === true; });

/* ---------- honest use ---------- */
await control("A batch a validated ledger turned down for good is still marked safe to send as plain payments", async () => {
  const outer = W(), c = { autofill: async t => ({ ...t, Fee: "40", Sequence: 7, LastLedgerSequence: 99 }), request: async () => ({ result: {} }), submitAndWait: async () => ({ result: { hash: "H", validated: true, meta: { TransactionResult: "tecINTERNAL" } } }) };
  const inner = [W(), W()].map((w, i) => ({ TransactionType: "Payment", Account: outer.address, Destination: w.address, Amount: "10", Sequence: 8 + i, Fee: "0", SigningPubKey: "", Flags: 0x40000000 }));
  let e; try { await split.submitBatch(c, outer, inner.map(t => ({ RawTransaction: t })), [], {}); } catch (x) { e = x; } return !!e && e.fallbackSafe === true && !e.unknownOutcome; });

const through = results.filter(r => r !== "BLOCKED").length, broken = controls.filter(c => !c).length;
console.log(`\nRound 79 (gift split): ${results.length} attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exit(1);
