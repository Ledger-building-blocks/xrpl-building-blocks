/* Round 57: double-dipping. Real pattern copied: one expense claimed from two funders (a staple of grant-fraud cases),
   and one gift counted twice. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as pgp from "../blocks/proof-gated-payout.js";
import * as pe from "../blocks/proof-escrow.js";
import * as card from "../blocks/donor-card.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address, issuer = W(), partner = W(), funderA = W(), funderB = W();
const nftIdOf = (iss, seq) => { const scr = (7001 ^ ((Math.imul(384160001, seq) + 2459) >>> 0)) >>> 0; return ("0008" + "0000" + xrpl.decodeAccountID(iss).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "") + scr.toString(16).padStart(8, "0") + seq.toString(16).padStart(8, "0")).toUpperCase(); };
const proofId = nftIdOf(issuer, 5), inv = await pgp.invoiceIdFor(proofId);
const proof = { NFTokenID: proofId, Issuer: issuer, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ id: "D1", pa: partner, v: 5000 })) };

/* 1. one proof, paid by two funders */
const paidByA = { tx_json: { TransactionType: "Payment", Account: funderA, Destination: partner, Amount: "5000000000", InvoiceID: inv }, meta: { TransactionResult: "tesSUCCESS" } };
const ledger = (hist) => ({ async request(q) { if (q.command === "account_nfts") return { result: { account_nfts: q.account === issuer ? [proof] : [] } };
  if (q.command === "account_tx") return { result: { transactions: hist[q.account] || [] } }; throw new Error("unexpected " + q.command); } });
const blobFrom = payer => xrpl.encode({ TransactionType: "Payment", Account: payer, Destination: partner, Amount: "5000000000", InvoiceID: inv, Sequence: 1, Fee: "12", LastLedgerSequence: 99999, SigningPubKey: "" });
await attack("double-dip", "Funder A already paid the partner for delivery D1; funder B is now asked to pay for the same proof", async () =>
  (await pgp.verifyPayout(ledger({ [partner]: [paidByA], [funderA]: [paidByA] }), { blob: blobFrom(funderB), proofNftId: proofId }, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: issuer, confirm: async () => true })).ok);
await control("First payment for the proof goes through", async () => (await pgp.verifyPayout(ledger({}), { blob: blobFrom(funderA), proofNftId: proofId }, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: issuer, confirm: async () => true })).ok);

/* 2. one delivery, two escrows */
const org = W(), RE = 946684800, pod = { NFTokenID: "AA".repeat(32), Issuer: org, NFTokenTaxon: pe.PROOF_TAXON, URI: xrpl.convertStringToHex(JSON.stringify({ t: "pod", id: "D9", pa: partner, v: 5000, ph: "ab".repeat(16), ah: "0f0f0f0f0f0f0f0f", s: 0 })) };
const peMemo = o => [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify({ t: "pe", ...o })) } }];
const escrowLedger = (escrows) => ({ async request(q) {
  if (q.command === "ledger_entry") { const e = escrows.find(x => x.seq === q.escrow.seq); if (!e) throw new Error("entryNotFound"); return { result: { node: { Account: org, Destination: partner, Amount: "1000000000", PreviousTxnID: "C" + e.seq, index: "E" + e.seq } } }; }
  if (q.command === "tx") { const e = escrows.find(x => "C" + x.seq === q.transaction); return { result: { tx_json: { TransactionType: "EscrowCreate", Account: org, Destination: partner, Sequence: e.seq, Memos: peMemo({ d: e.d, pi: org, mv: 5000 }) } } }; }
  if (q.command === "account_nfts") return { result: { account_nfts: q.account === org ? [pod] : [] } };
  if (q.command === "account_objects") return { result: { account_objects: escrows.map(e => ({ LedgerEntryType: "Escrow", Account: org, Destination: partner, PreviousTxnID: "C" + e.seq, index: "E" + e.seq })) } };
  if (q.command === "account_tx") return { result: { transactions: escrows.map(e => ({ tx_json: { TransactionType: "EscrowCreate", Account: org, Destination: partner, Sequence: e.seq, Memos: peMemo({ d: e.d, pi: org, mv: 5000 }) }, meta: { TransactionResult: "tesSUCCESS" } })) } };
  throw new Error("unexpected " + q.command); } });
await attack("double-dip", "Two escrows both name delivery D9; the checker approves the second one too", async () =>
  (await pe.checkEscrowDelivery(escrowLedger([{ seq: 1, d: "D9" }, { seq: 2, d: "D9" }]), { requirePhoto: false, owner: org, sequence: 2, confirm: async () => true })).ok);
await control("One escrow for delivery D9 checks out", async () => (await pe.checkEscrowDelivery(escrowLedger([{ seq: 1, d: "D9" }, { seq: 2, d: "D10" }]), { requirePhoto: false, owner: org, sequence: 1, confirm: async () => true })).ok);

/* 3. one gift, two donors */
await attack("double-count", "The same 300 XRP ledger gift is credited to two donors (both reach the voting minimum)", async () => {
  const reg = card.createCardRegistry(); for (const id of ["a", "b"]) card.registerCard(reg, id, { address: W(), nftId: "N" + id });
  card.addGift(reg, "a", { usd: 300, atMs: Date.now() - 1, method: "ledger", ref: "AB".repeat(32) }); card.addGift(reg, "b", { usd: 300, atMs: Date.now() - 1, method: "ledger", ref: "AB".repeat(32) }); return true; });
await attack("double-count", "A ledger gift recorded with no reference to its transaction (duplicates can't be caught)", async () => {
  const reg = card.createCardRegistry(); card.registerCard(reg, "c", { address: W(), nftId: "Nc" }); card.addGift(reg, "c", { usd: 300, atMs: Date.now() - 1, method: "ledger" }); return true; });
await control("Two different gifts to two donors are both recorded", async () => {
  const reg = card.createCardRegistry(); for (const id of ["a", "b"]) card.registerCard(reg, id, { address: W(), nftId: "N" + id });
  card.addGift(reg, "a", { usd: 300, atMs: Date.now() - 1, method: "ledger", ref: "AB".repeat(32) }); card.addGift(reg, "b", { usd: 300, atMs: Date.now() - 1, method: "card", ref: "ch_77" }); return true; });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-57 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
