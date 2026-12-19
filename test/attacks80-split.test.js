/* Round 80: an error is only a claim. A second, outside review pointed out that retry decisions leaned on the wording
   of error messages. Followed up, that turned into a way to pay twice with an honest server: the xrpl library reports
   "the latest ledger is past this transaction's LastLedgerSequence" WITHOUT looking the transaction up, and a payment
   can land in the very last ledger it was allowed in. Read as "never applied", it gets sent again.
   Now every submit asks the validated ledger about the exact transaction before it says what happened.
   "BLOCKED" is good. */
import fs from "node:fs";
import * as xrpl from "xrpl";
import * as split from "../blocks/atomic-split.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate();
const LIB = last => `The latest ledger sequence ${last + 1} is greater than the transaction's LastLedgerSequence (${last}).\nPreliminary result: tesSUCCESS`;

/* a pretend server: submitAndWait throws `says`; the validated ledger holds what really happened */
function server({ says, landed = null, ledger = 100, last = 99, lateBy = 0, half = false }) {
  let looks = 0; const sent = [];
  return { sent, autofill: async t => ({ ...t, Fee: "12", Sequence: 7, LastLedgerSequence: last }),
    submitAndWait: async blob => { sent.push(blob); throw new Error(typeof says === "function" ? says() : says); },
    request: async q => {
      if (q.command === "tx") { looks++; if (!landed || looks <= lateBy) { const e = new Error("txnNotFound"); e.data = { error: "txnNotFound" }; throw e; }
        return { result: { hash: q.transaction, validated: !half, meta: { TransactionResult: landed, AffectedNodes: [] } } }; }
      if (q.command === "ledger") return { result: { ledger_index: ledger, validated: true } };
      throw new Error("not mocked " + q.command); } };
}
/* ---- gift split: the fallback must never run on wording alone ---- */
const batchWorld = (says, landed, ledger = 100) => { const outer = W(), c = server({ says, landed, ledger }); c.autofill = async t => ({ ...t, Fee: "40", Sequence: 7, LastLedgerSequence: 99 });
  const inner = [W(), W()].map((w, i) => ({ RawTransaction: { TransactionType: "Payment", Account: outer.address, Destination: w.address, Amount: "10", Sequence: 8 + i, Fee: "0", SigningPubKey: "", Flags: 0x40000000 } }));
  return async () => { try { await split.submitBatch(c, outer, inner, [], {}); return {}; } catch (e) { return e; } }; };
await attack("fallback", "A batch error worded like a refusal (tefPAST_SEQ) while nothing is settled yet: marked safe to pay everyone again one by one", async () => (await batchWorld("tefPAST_SEQ", null, 90)()).fallbackSafe === true);
await attack("fallback", "The batch landed and failed as a whole on the ledger, but the error says \"expired\": the real result is ignored", async () => { const e = await batchWorld(LIB(99), "tecINTERNAL")(); return !/tecINTERNAL/.test(String(e.message)); });

/* ---- honest use ---- */
await control("A batch that can never apply is still marked safe to send as plain payments", async () => (await batchWorld(LIB(99), null)()).fallbackSafe === true);
await control("Every block that submits carries the same check, word for word", async () => {
  const texts = fs.readdirSync(new URL("../blocks/", import.meta.url)).filter(f => f.endsWith(".js")).map(f => fs.readFileSync(new URL("../blocks/" + f, import.meta.url), "utf8")).filter(s => s.includes("async function afterError("))
    .map(s => s.slice(s.indexOf("async function afterError("), s.indexOf("look it up before retrying)`; throw e;\n}", s.indexOf("async function afterError("))));
  return texts.length >= 1 && new Set(texts).size === 1 && !fs.readdirSync(new URL("../blocks/", import.meta.url)).some(f => f.endsWith(".js") && /LastLedgerSequence\/i\.test/.test(fs.readFileSync(new URL("../blocks/" + f, import.meta.url), "utf8"))); });

const through = results.filter(r => r !== "BLOCKED").length, broken = controls.filter(c => !c).length;
console.log(`\nRound 80 (gift split): ${results.length} attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exit(1);
