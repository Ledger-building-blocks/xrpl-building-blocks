/* Round 11: proof NFTs that the organization owns but didn't make, and spam aimed at board members' own accounts
   (to fake an absence, or to hide a proposal so honest payouts stall). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as pe from "../blocks/proof-escrow.js";
import * as gate from "../blocks/proof-gated-payout.js";
import * as bm from "../blocks/board-multisig.js";
import { makeTreasury, approve } from "./_gate-helpers.js";

const W = () => xrpl.Wallet.generate();
const results = [], controls = [];
const missing = e => e instanceof TypeError && /is not a (function|constructor)|Cannot read prop/.test(e.message);
async function attack(area, name, fn) {
  let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = missing(e) ? "GOT THROUGH" : "BLOCKED"; if (process.env.WHY) console.log("      why: " + e.message.slice(0, 180)); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}
async function control(name, fn) { let ok = false, why = ""; try { ok = !!(await fn()); } catch (e) { why = " (" + e.message + ")"; } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}${ok ? "" : why}`); }
const ok = { TransactionResult: "tesSUCCESS" }, rnow = Math.floor(Date.now() / 1000) - 946684800;
const pageLedger = txs => ({ async request(r) {
  if (r.command !== "account_tx") return { result: {} };
  const all0 = txs[r.account] || [], all = r.forward ? [...all0].reverse() : all0, s = r.marker ? Number(r.marker) : 0, l = r.limit || 200;
  return { result: { transactions: all.slice(s, s + l), marker: s + l < all.length ? String(s + l) : undefined } }; } });
const spam = (to, n, newestDaysAgo = 0) => Array.from({ length: n }, (_, i) => ({ tx_json: { Account: W().address, TransactionType: "Payment", Destination: to, Amount: "1", date: rnow - newestDaysAgo * 86400 - i }, meta: ok }));

/* =================== 1. proofs the organization owns but didn't make =================== */
const org = W(), partner = W().address, forger = W().address;
const nft = (id, rec, issuer) => ({ NFTokenID: id, Issuer: issuer, NFTokenTaxon: pe.PROOF_TAXON, URI: xrpl.convertStringToHex(JSON.stringify(rec)) });
const nftLedger = nfts => ({ async request(r) { if (r.command === "account_nfts") return { result: { account_nfts: nfts } }; if (r.command === "account_tx") return { result: { transactions: [] } }; return { result: {} }; } });
await attack("proofs", "Forger mints a 'proof' NFT and gets it into the organization's wallet (it lists NFTs it OWNS, not only ones it made)", async () =>
  (await pe.checkDelivery(nftLedger([nft("A".repeat(64), { id: "D-1", v: 100, pa: partner, s: 0 }, forger)]), { requirePhoto: false, deliveryId: "D-1", proofIssuer: org.address, minValue: 100, partner, confirm: async () => true })).ok);
await attack("proofs", "Same forged NFT used to unlock a proof-gated payout", async () => {
  const p = W(), id = "B".repeat(64);
  const pre = { blob: p.sign({ TransactionType: "Payment", Account: p.address, Destination: partner, Amount: "1000000", InvoiceID: await gate.invoiceIdFor(id), Sequence: 1, Fee: "12" }).tx_blob, proofNftId: id };
  return (await gate.verifyPayout(nftLedger([nft(id, { id: "D-2", v: 100, pa: partner, s: 0 }, forger)]), pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: org.address, confirm: async () => true })).ok;
});

/* =================== 2. spam aimed at board members =================== */
const T = makeTreasury({ recipients: [partner], balances: { XRP: 1_000_000 } }), tr = T.tr, B = T.B;
const hb = (m, daysAgo) => ({ tx_json: { Account: m, TransactionType: "AccountSet", Memos: [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify({ t: "board-alive", for: tr })) } }], date: rnow - daysAgo * 86400 }, meta: ok });
await attack("board spam", "Bury an active member's heartbeat under 5,000 tiny payments so he 'looks absent' and can be fast-tracked out", async () => {
  const txs = Object.fromEntries(B.map(m => [m, [hb(m, 3)]])); txs[B[6]] = [...spam(B[6], 5000), hb(B[6], 3)];
  return (await gov.lapsedMembers(pageLedger(txs), B, tr)).includes(B[6]) || (await bm.lapsedFromLedger(pageLedger(txs), B, tr)).includes(B[6]);
});
await attack("board spam", "Bury a posted proposal in the posting member's history so no service can find it (payouts stall)", async () => {
  const a = await approve(T, { TransactionType: "Payment", Account: tr, Destination: partner, Amount: "1000000" }, { t0: Date.now() - 100 * 3600e3 });
  const old = Array.from({ length: 3000 }, (_, i) => ({ tx_json: { Account: W().address, TransactionType: "Payment", Destination: B[0], Amount: "1", date: rnow - 200 * 86400 + i }, meta: ok }));
  const txs = { [B[0]]: [{ tx_json: { Account: B[0], TransactionType: "AccountSet", Memos: gov.proposalMemo(a.prop), date: rnow - 100 * 3600 }, meta: ok }, ...old.reverse()] };
  return (await gov.proposalPostedAt(pageLedger(txs), B[0], a.prop.id, { sinceMs: a.prop.createdMs })) == null;
});

/* =================== honest =================== */
await control("Proof the organization minted itself is accepted", async () =>
  (await pe.checkDelivery(nftLedger([nft("C".repeat(64), { id: "D-3", v: 100, pa: partner, s: 0 }, org.address)]), { requirePhoto: false, deliveryId: "D-3", proofIssuer: org.address, minValue: 100, partner, confirm: async () => true })).ok);
await control("A member who really went silent 70 days ago (and has no spam) is lapsed", async () => {
  const txs = Object.fromEntries(B.map(m => [m, [hb(m, 3)]])); txs[B[6]] = [hb(B[6], 70)];
  return (await gov.lapsedMembers(pageLedger(txs), B, tr)).includes(B[6]);
});
await control("Proposal posted 100 hours ago is found in a long history", async () => {
  const a = await approve(T, { TransactionType: "Payment", Account: tr, Destination: partner, Amount: "1000000" }, { t0: Date.now() - 100 * 3600e3 });
  const txs = { [B[0]]: [...spam(B[0], 900), { tx_json: { Account: B[0], TransactionType: "AccountSet", Memos: gov.proposalMemo(a.prop), date: rnow - 100 * 3600 }, meta: ok }] };
  return (await gov.proposalPostedAt(pageLedger(txs), B[0], a.prop.id, { sinceMs: a.prop.createdMs })) != null;
});

const through = results.filter(v => v !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\n${results.length} round-11 attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exitCode = 1;
