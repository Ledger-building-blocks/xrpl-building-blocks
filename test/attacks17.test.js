/* Round 17: an organization that writes "confirmed by an outsider" into its own proof, and board members paying
   themselves through the approved-recipient list. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as gate from "../blocks/proof-gated-payout.js";
import { makeTreasury, approve } from "./_gate-helpers.js";

const W = () => xrpl.Wallet.generate();
const results = [], controls = [];
async function attack(area, name, fn) {
  let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("      why: " + e.message.slice(0, 180)); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}
async function control(name, fn) { let ok = false, why = ""; try { ok = !!(await fn()); } catch (e) { why = " (" + e.message + ")"; } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}${ok ? "" : why}`); }

/* 1. the proof says it was confirmed; nobody checked */
const org = W(), partner = W().address;
const nftLedger = nfts => ({ async request(r) { if (r.command === "account_nfts") return { result: { account_nfts: nfts } }; if (r.command === "account_tx") return { result: { transactions: [] } }; return { result: {} }; } });
const proof = (id, rec) => ({ NFTokenID: id, Issuer: org.address, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify(rec)) });
const presigned = async id => { const p = W(); return { blob: p.sign({ TransactionType: "Payment", Account: p.address, Destination: partner, Amount: "1000000", InvoiceID: await gate.invoiceIdFor(id), Sequence: 1, Fee: "12", LastLedgerSequence: 99999 }).tx_blob, proofNftId: id }; };
await attack("proof payout", "Organization writes 'confirmed by recipient' (s:0) into its own proof; no recipient ever confirmed, yet the payout passes", async () => {
  const id = "A".repeat(64);
  return (await gate.verifyPayout(nftLedger([proof(id, { id: "D-1", v: 100, pa: partner, s: 0, k: ["rec"] })]), await presigned(id), { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: org.address })).ok;
});

/* 2. paying yourself */
const T0 = makeTreasury({ balances: { XRP: 1_000_000 } }), member = T0.B[2], custodian = T0.rec[0];
const T = { ...T0, opts: x => T0.opts({ ...x, spending: { balances: { XRP: 1e6 }, spent30d: {}, recipients: new Set([partner, member, custodian, T0.g.address]) } }) };
const check = async (tx) => { const a = await approve(T, tx); const r = await gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0 }));
  if (process.env.WHY && !r.ok) console.log("      why: " + r.reasons.join(" | ").slice(0, 200)); return r.ok; };
await attack("self-dealing", "A board member's own account gets onto the recipient list and the board pays him", () => check({ TransactionType: "Payment", Account: T.tr, Destination: member, Amount: "10000000000" }));
await attack("self-dealing", "A recovery custodian is paid out of the treasury it guards", () => check({ TransactionType: "Payment", Account: T.tr, Destination: custodian, Amount: "10000000000" }));
await attack("self-dealing", "Treasury money sent to the gatekeeper's own address", () => check({ TransactionType: "Payment", Account: T.tr, Destination: T.g.address, Amount: "1000000" }));

/* honest */
await control("Proof whose outside confirmation the payer's facilitator re-checks itself → paid", async () => {
  const id = "B".repeat(64);
  return (await gate.verifyPayout(nftLedger([proof(id, { id: "D-2", v: 100, pa: partner, s: 0, k: ["rec"], code: "c1" })]), await presigned(id), { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: org.address, confirm: async rec => rec.code === "c1" })).ok;
});
await control("Normal payout to a partner", () => check({ TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: "10000000000" }));

const through = results.filter(v => v !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\n${results.length} round-17 attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exitCode = 1;
