/* Round 8: delivery partners gaming pallets, photos and payouts; a board that captures itself slowly; and new
   treasury variations (exchange deposit tags, future-dated proposals). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as pe from "../blocks/proof-escrow.js";
import * as pod from "../blocks/proof-of-delivery.js";
import * as gate from "../blocks/proof-gated-payout.js";
import * as pallet from "../blocks/pallet-codes.js";
import { makeTreasury, approve } from "./_gate-helpers.js";

const W = () => xrpl.Wallet.generate();
const results = [], controls = [];
const missing = e => e instanceof TypeError && /is not a (function|constructor)|Cannot read prop/.test(e.message);
async function attack(area, name, fn) {
  let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = missing(e) ? "GOT THROUGH" : "BLOCKED"; if (process.env.WHY) console.log("      why: " + e.message.slice(0, 180)); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}
async function control(name, fn) { let ok = false, why = ""; try { ok = !!(await fn()); } catch (e) { why = " (" + e.message + ")"; } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}${ok ? "" : why}`); }
const ok = { TransactionResult: "tesSUCCESS" };

/* =================== 1. pallets =================== */
// the supplier signs each pallet with its own key; the registry checks that signature
const supplier = W();
const palletPayload = p => JSON.stringify([p.code, p.contents, p.weightKg, p.purchaseOrder]);
const signPallet = (w, p) => ({ ...p, supplier: w.publicKey, signature: (() => { const { sign } = globalThis.__kp; return sign(xrpl.convertStringToHex(palletPayload(p)), w.privateKey); })() });
globalThis.__kp = await import("ripple-keypairs");
const verify = (payload, sig, pub) => { try { return globalThis.__kp.verify(xrpl.convertStringToHex(payload), sig, pub); } catch (_) { return false; } };
const T0 = Date.parse("2026-12-01T08:00:00Z");
await attack("pallets", "Delivery partner registers its own made-up pallets (no real supplier signature)", async () => {
  const r = pallet.createRegistry(); pallet.registerPallet(r, { code: "P-777", supplier: supplier.publicKey, contents: "water", weightKg: 900, purchaseOrder: "PO-1", signature: "00".repeat(64) }, { verify });
  return true;
});
await attack("pallets", "Scan pickup and drop-off at the same spot two minutes apart (no trip happened)", async () => {
  const r = pallet.createRegistry(); pallet.registerPallet(r, signPallet(supplier, { code: "P-1", contents: "water", weightKg: 900, purchaseOrder: "PO-1" }), { verify });
  pallet.scan(r, "P-1", "pickup", { site: "Warehouse 4", time: T0 });
  return pallet.scan(r, "P-1", "drop", { site: "Warehouse 4", time: T0 + 120e3 }).ok;
});
await attack("pallets", "Drop-off stamped BEFORE the pickup (backdated)", async () => {
  const r = pallet.createRegistry(); pallet.registerPallet(r, signPallet(supplier, { code: "P-2", contents: "water", weightKg: 900, purchaseOrder: "PO-1" }), { verify });
  pallet.scan(r, "P-2", "pickup", { site: "Warehouse 4", time: T0 });
  return pallet.scan(r, "P-2", "drop", { site: "Shelter 9", time: T0 - 3600e3 }).ok;
});
await attack("pallets", "Re-use a delivered pallet's code by writing it in lower case with a space ('p-3 ' vs 'P-3')", async () => {
  const r = pallet.createRegistry(); pallet.registerPallet(r, signPallet(supplier, { code: "P-3", contents: "water", weightKg: 900, purchaseOrder: "PO-1" }), { verify });
  pallet.scan(r, "P-3", "pickup", { site: "Warehouse 4", time: T0 }); pallet.scan(r, "P-3", "drop", { site: "Shelter 9", time: T0 + 3 * 3600e3 });
  return pallet.scan(r, "p-3 ", "drop", { site: "Shelter 12", time: T0 + 5 * 3600e3 }).ok;
});

/* =================== 2. photos and proofs =================== */
const org = W(), partner = W().address, other = W().address;
const nft = (id, rec) => ({ NFTokenID: id, Issuer: org.address, NFTokenTaxon: pe.PROOF_TAXON, URI: xrpl.convertStringToHex(JSON.stringify(rec)) });
const nftLedger = (nfts, txs = {}) => ({ async request(r) {
  if (r.command === "account_nfts") return { result: { account_nfts: nfts } };
  if (r.command === "account_tx") return { result: { transactions: txs[r.account] || [] } };
  return { result: {} }; } });
await attack("photos", "Same delivery photo used as proof for two different deliveries", async () => {
  const L = nftLedger([nft("A".repeat(64), { id: "D-1", v: 100, pa: partner, s: 0, ph: "AB".repeat(16) }), nft("B".repeat(64), { id: "D-2", v: 100, pa: partner, s: 0, ph: "AB".repeat(16) })]);
  return (await pe.checkDelivery(L, { requirePhoto: false, deliveryId: "D-2", proofIssuer: org.address, minValue: 100, partner, confirm: async () => true })).ok;
});
await attack("payout", "Pay a partner against a SELF-REPORTED proof (no outside confirmation)", async () => {
  const p = W(), rec = { id: "D-5", v: 100, pa: partner, s: 1 }, id = "C".repeat(64);
  const pre = { blob: p.sign({ TransactionType: "Payment", Account: p.address, Destination: partner, Amount: "1000000", InvoiceID: await gate.invoiceIdFor(id), Sequence: 1, Fee: "12", LastLedgerSequence: 99999 }).tx_blob, proofNftId: id };
  return (await gate.verifyPayout(nftLedger([nft(id, rec)]), pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: org.address, confirm: async () => true })).ok;
});
await attack("payout", "Pay the same proof twice (second payment, same InvoiceID, new sequence)", async () => {
  const p = W(), rec = { id: "D-6", v: 100, pa: partner, s: 0 }, id = "D".repeat(64), inv = await gate.invoiceIdFor(id);
  const first = { tx_json: { Account: p.address, TransactionType: "Payment", Destination: partner, Amount: "1000000", InvoiceID: inv }, meta: ok };
  const pre = { blob: p.sign({ TransactionType: "Payment", Account: p.address, Destination: partner, Amount: "1000000", InvoiceID: inv, Sequence: 2, Fee: "12", LastLedgerSequence: 99999 }).tx_blob, proofNftId: id };
  return (await gate.verifyPayout(nftLedger([nft(id, rec)], { [p.address]: [first] }), pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: org.address, confirm: async () => true })).ok;
});
await attack("payout", "Payout marked as a partial payment (partner gets 1 drop, books show the full amount)", async () => {
  const p = W(), rec = { id: "D-7", v: 100, pa: partner, s: 0 }, id = "E".repeat(64);
  const pre = { blob: p.sign({ TransactionType: "Payment", Account: p.address, Destination: partner, Amount: "1000000", SendMax: "1000000", Flags: 0x00020000, InvoiceID: await gate.invoiceIdFor(id), Sequence: 1, Fee: "12", LastLedgerSequence: 99999 }).tx_blob, proofNftId: id };
  return (await gate.verifyPayout(nftLedger([nft(id, rec)]), pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: org.address, confirm: async () => true })).ok;
});

/* =================== 3. treasury & board =================== */
const exch = W().address;   // an exchange deposit address shared by thousands of customers
const T = makeTreasury({ recipients: [partner, `${exch}:1001`], balances: { XRP: 1_000_000 } }), tr = T.tr;
const check = async (tx, extra = {}, n = 5, t0) => { const a = await approve(T, tx, { n, t0 }); const r = await gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0, ...extra })); if (process.env.WHY && !r.ok) console.log("      why: " + r.reasons.join(" | ").slice(0, 200)); return r.ok; };
await attack("treasury", "Approved partner banks at an exchange (tag 1001); attacker pays the same exchange address with HIS tag", () =>
  check({ TransactionType: "Payment", Account: tr, Destination: exch, DestinationTag: 666, Amount: "1000000000" }));
await attack("treasury", "Pay the exchange address with no tag at all (lands in the exchange's own wallet, or whoever claims it)", () =>
  check({ TransactionType: "Payment", Account: tr, Destination: exch, Amount: "1000000000" }));
await attack("treasury", "Proposal dated 29 days in the future, so the approval stays usable for two months", async () => {
  const future = Date.now() + 29 * 86400e3, a = await approve(T, { TransactionType: "Payment", Account: tr, Destination: partner, Amount: "1000000" }, { t0: future });
  const r = await gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: Date.now() - 100 * 3600e3, nowMs: future + 80 * 3600e3 })); if (process.env.WHY) console.log("      why: " + r.reasons.join(" | ")); return r.ok;
});
const others = n => Array.from({ length: n }, () => W().address);
await attack("board", "Colluding majority swaps out BOTH honest board members in one signer change", () =>
  check({ TransactionType: "SignerListSet", Account: tr, ...gov.gateSignerList({ board: [...T.B.slice(0, 5), ...others(2)], gatekeeper: T.g.address, recovery: T.rec }) }));
await attack("board", "Replace one member now and another a week later (slow capture)", () =>
  check({ TransactionType: "SignerListSet", Account: tr, ...gov.gateSignerList({ board: [...T.B.slice(0, 6), ...others(1)], gatekeeper: T.g.address, recovery: T.rec }) }, { lastSignerChangeMs: Date.now() - 7 * 86400e3 }));
await attack("board", "Swap out all three recovery custodians at once", () =>
  check({ TransactionType: "SignerListSet", Account: tr, ...gov.gateSignerList({ board: T.B, gatekeeper: T.g.address, recovery: others(3) }) }));

/* =================== honest =================== */
await control("Signed pallet: picked up at the warehouse, dropped at the shelter 3 hours later", async () => {
  const r = pallet.createRegistry(); pallet.registerPallet(r, signPallet(supplier, { code: "P-9", contents: "water", weightKg: 900, purchaseOrder: "PO-1" }), { verify });
  return pallet.scan(r, "P-9", "pickup", { site: "Warehouse 4", time: T0 }).ok && pallet.scan(r, "p-9", "drop", { site: "Shelter 9", time: T0 + 3 * 3600e3 }).ok;
});
await control("Two deliveries with two different photos both pass", async () => {
  const L = nftLedger([nft("A".repeat(64), { id: "D-1", v: 100, pa: partner, s: 0, ph: "AB".repeat(16), ah: "00000000ffffffff" }), nft("B".repeat(64), { id: "D-2", v: 100, pa: partner, s: 0, ph: "CD".repeat(16), ah: "ffffffff00000000" })]);
  return (await pe.checkDelivery(L, { requirePhoto: false, deliveryId: "D-2", proofIssuer: org.address, minValue: 100, partner, confirm: async () => true })).ok;
});
await control("Confirmed proof, first payment to the named partner", async () => {
  const p = W(), rec = { id: "D-8", v: 100, pa: partner, s: 0 }, id = "F".repeat(64);
  const pre = { blob: p.sign({ TransactionType: "Payment", Account: p.address, Destination: partner, Amount: "1000000", InvoiceID: await gate.invoiceIdFor(id), Sequence: 1, Fee: "12", LastLedgerSequence: 99999 }).tx_blob, proofNftId: id };
  return (await gate.verifyPayout(nftLedger([nft(id, rec)]), pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: org.address, confirm: async () => true })).ok;
});
await control("Payout to the partner's exchange account with its registered tag (1001)", () =>
  check({ TransactionType: "Payment", Account: tr, Destination: exch, DestinationTag: 1001, Amount: "1000000000" }));
await control("Replace one board member, last change 4 months ago", () =>
  check({ TransactionType: "SignerListSet", Account: tr, ...gov.gateSignerList({ board: [...T.B.slice(0, 6), ...others(1)], gatekeeper: T.g.address, recovery: T.rec }) }, { lastSignerChangeMs: Date.now() - 120 * 86400e3 }));

const through = results.filter(v => v !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\n${results.length} round-8 attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exitCode = 1;
