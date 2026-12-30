import { pe, pgp as gate, oa as official } from "./_old-ledgers.js";
import assert from "node:assert/strict";
import * as xrpl from "xrpl";
import * as pod from "../blocks/proof-of-delivery.js";
import * as card from "../blocks/donor-card.js";
import * as split from "../blocks/atomic-split.js";
import * as board from "../blocks/board-multisig.js";
import * as oracle from "../blocks/price-oracle.js";
import * as dex from "../blocks/dex-convert.js";
import * as trig from "../blocks/treasury-triggers.js";
import * as pallet from "../blocks/pallet-codes.js";
import * as vault from "../blocks/treasury-vault.js";
import * as gov from "../blocks/governance-gate.js";
import { makeTreasury } from "./_gate-helpers.js";

/* a tiny fake ledger: real signing/encoding, fake consensus */
function fakeClient({ batch = true } = {}) {
  const ok = new Set(), creds = {}, oracles = {}, nfts = {}, txsBy = {}, escrows = {}; let seq = 1, tip = 9e6 - 20; const log = [];
  const apply = blob => { const t = xrpl.decode(blob);
    if (t.TransactionType === "Batch" && !batch) throw new Error("temDISABLED");
    log.push(t.TransactionType + (t.Signers ? `(${t.Signers.length})` : ""));
    if (t.TransactionType === "Batch") { t.RawTransactions.forEach(r => ok.add(xrpl.hashes.hashSignedTx(r.RawTransaction))); }
    if (t.TransactionType === "CredentialCreate") creds[t.Subject] = { exp: t.Expiration };
    if (t.TransactionType === "CredentialAccept") creds[t.Account].acc = true;
    if (t.TransactionType === "CredentialDelete") delete creds[t.Subject];
    if (t.TransactionType === "OracleSet") oracles[t.Account] = { PriceDataSeries: t.PriceDataSeries, LastUpdateTime: t.LastUpdateTime };
    if (t.TransactionType === "NFTokenMint") (nfts[t.Account] = nfts[t.Account] || []).push({ NFTokenID: "N" + seq, NFTokenTaxon: t.NFTokenTaxon, URI: t.URI, Issuer: t.Account });
    if (t.TransactionType === "EscrowCreate") escrows[t.Account + ":" + t.Sequence] = { cond: t.Condition, open: true };
    if (t.TransactionType === "EscrowFinish") { const e = escrows[t.Owner + ":" + t.OfferSequence];
      if (!e || !e.open) throw new Error("tecNO_TARGET");
      if (t.Fulfillment !== "A0228020" + t.Fulfillment.slice(8) || pe.fulfillmentFor(Buffer.from(t.Fulfillment.slice(8), "hex")) !== t.Fulfillment) throw new Error("tecCRYPTOCONDITION_ERROR");
      e.open = false; e.finishedWith = t.Fulfillment; }
    if (t.TransactionType === "EscrowCancel") escrows[t.Owner + ":" + t.OfferSequence].open = false;
    const hash = xrpl.hashes.hashSignedTx(blob); ok.add(hash);
    (txsBy[t.Account] = txsBy[t.Account] || []).unshift({ hash, tx_json: t });
    return { result: { validated: true, hash, meta: { TransactionResult: "tesSUCCESS", nftoken_id: "00".repeat(32), offer_id: "AB".repeat(32), delivered_amount: t.Amount } } }; };
  return { log, escrows,
    async autofill(tx, n = 0) { tx = JSON.parse(JSON.stringify(tx)); tx.Sequence = seq++; tx.Fee = String(12 * (1 + n)); tx.LastLedgerSequence = 9e6;
      if (tx.TransactionType === "Batch") tx.RawTransactions.forEach(r => Object.assign(r.RawTransaction, { Sequence: seq++, Fee: "0", SigningPubKey: "" })); return tx; },
    async submitAndWait(b) { return apply(b); },
    async submit(b) { const t = xrpl.decode(b); if (t.Signers && t.Signers.length < 3) return { result: { engine_result: "tefBAD_QUORUM" } }; apply(b); return { result: { engine_result: "tesSUCCESS" } }; },
    async pause() { tip += 1e7; },   // waiting: the ledger moves on
    async request(r) {
      if (r.command === "ledger" && r.ledger_index === "validated") return { result: { validated: true, ledger_index: tip, ledger: { ledger_index: tip, close_time: Math.floor(Date.now() / 1000) - 946684800 } } };
      if (r.command === "tx") { if (ok.has(r.transaction)) return { result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } }; throw new Error("txnNotFound"); }
      if (r.command === "ledger_entry" && r.credential) { const c = creds[r.credential.subject]; if (!c) throw new Error("entryNotFound"); return { result: { node: { Flags: c.acc ? 0x10000 : 0, Expiration: c.exp } } }; }
      if (r.command === "ledger_entry" && r.oracle) return { result: { node: oracles[r.oracle.account] } };
      if (r.command === "ledger_entry" && r.escrow) { const k = r.escrow.owner + ":" + r.escrow.seq, e = escrows[k]; if (!e || !e.open) throw new Error("entryNotFound"); return { result: { node: { index: k, Condition: e.cond } } }; }
      if (r.command === "account_objects" && r.type === "escrow") return { result: { account_objects: Object.entries(escrows).filter(([k, e]) => e.open && k.startsWith(r.account + ":")).map(([k, e]) => ({ index: k, Condition: e.cond })) } };
      if (r.command === "account_nfts" && nfts[r.account]) return { result: { account_nfts: nfts[r.account] } };
      if (r.command === "account_tx") return { result: { transactions: txsBy[r.account] || [] } };
      if (r.command === "account_nfts") return { result: { account_nfts: [{ NFTokenID: "PROOF1", NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ t: "pod", s: 0 })) }] } };
      if (r.command === "book_offers") return { result: { offers: [{ TakerGets: { value: "100" }, TakerPays: "50000000" }] } };
      return { result: { ledger: {} } };
    } };
}
const W = () => xrpl.Wallet.generate();
let passed = 0; const t = async (name, fn) => { await fn(); passed++; console.log("✓", name); };

await t("proof record: self-reported without outside confirmation, fits in URI", async () => {
  const photo = new TextEncoder().encode("photo bytes");
  const self = await pod.buildProofRecord({ profile: "bulk", goods: "water", value: 1360, photoBytes: photo });
  assert.equal(self.s, 1);
  const ok = await pod.buildProofRecord({ profile: "bulk", goods: "water", value: 1360, photoBytes: photo, confirmations: [{ type: "site_lead_code" }], verifyConfirmation: () => true });
  assert.equal(ok.s, 0); assert.ok(pod.recordToUri(ok).length <= 512);
  assert.ok(await pod.verifyPhoto(ok, photo)); assert.ok(!(await pod.verifyPhoto(ok, new TextEncoder().encode("other"))));
  const c = fakeClient(); const m = await pod.mintProof(c, W(), ok); assert.equal(m.selfReported, false);
});
await t("proof-gated payout: verify needs the proof and the InvoiceID binding", async () => {
  const c = fakeClient(), payer = W(), partner = W();
  const orig = c.request.bind(c);   // the proof on the ledger names the partner who delivered
  c.request = async r => r.command === "account_nfts" ? { result: { account_nfts: [{ NFTokenID: "PROOF1", NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ t: "pod", s: 0, pa: partner.address })), Issuer: payer.address }] } } : orig(r);
  const pre = await gate.presignPayout(c, payer, { destination: partner.address, amount: "1000000", proofNftId: "PROOF1" });
  assert.deepEqual(await gate.verifyPayout(c, pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: payer.address, confirm: async () => true }), { ok: true });
  assert.equal((await gate.verifyPayout(c, { ...pre, proofNftId: "OTHER" }, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: payer.address, confirm: async () => true })).ok, false);
  assert.ok(await gate.settlePayout(c, pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: payer.address, confirm: async () => true }));
  await assert.rejects(gate.settlePayout(c, pre), /checked at the moment it is paid/);
  const cond = await gate.makeCondition(); assert.match(cond.condition, /^A0258020[0-9A-F]{64}810120$/);
});
await t("donor card + credential lifecycle", async () => {
  const c = fakeClient(), iss = W(), kyc = W(), donor = W();
  await card.mintReceipt(c, iss, donor, { hashedId: "AB12", usd: 100, method: "card", processorRef: "ch_test", settled: true, issued: new Set() });
  const k = await card.mintCard(c, iss, donor, { t: "card", tot: 100 }); assert.equal(k.mutable, true);
  await card.updateCard(c, iss, donor.address, k.nftId, { t: "card", tot: 350 });
  await card.issueCredential(c, kyc, donor, { hashedId: "AB12" });
  assert.equal(await card.hasValidCredential(c, { subject: donor.address, issuer: kyc.address }), true);
  await card.deleteCredential(c, kyc, { subject: donor.address });
  assert.equal(await card.hasValidCredential(c, { subject: donor.address, issuer: kyc.address }), false);
  await card.revokeCard(c, iss, donor.address, k.nftId);
});
await t("atomic split: one Batch when enabled, separate payments when not", async () => {
  const opts = (c) => ({ source: W(), program: W(), reserveAddr: W().address, opsAddr: W().address, amount: 100, shares: { reserve: 0.03, ops: 0.07 }, makeAmount: v => xrpl.xrpToDrops(String(v)) });
  assert.deepEqual(split.splitAmounts(100, { reserve: 0.03, ops: 0.07 }), { aid: 90, reserve: 3, ops: 7 });
  const c1 = fakeClient(); const r1 = await split.settleGift(c1, opts(c1)); assert.equal(r1.batched, true); assert.deepEqual(c1.log, ["Batch"]);
  const c2 = fakeClient({ batch: false }); const r2 = await split.settleGift(c2, opts(c2)); assert.equal(r2.batched, false); assert.deepEqual(c2.log, ["Payment", "Payment", "Payment"]);
});
await t("board multisig: 2 of 5 refused, 3 of 5 accepted", async () => {
  const c = fakeClient(), tr = W(), b = Array.from({ length: 5 }, W);
  await board.setSignerList(c, tr, b.map(x => x.address), 3);
  const pay = { TransactionType: "Payment", Account: tr.address, Destination: W().address, Amount: "1000" };
  assert.equal((await board.multisignAndSubmit(c, pay, b.slice(0, 2))).refused, "tefBAD_QUORUM");
  assert.ok((await board.multisignAndSubmit(c, pay, [b[0], b[2], b[4]])).hash);
});
await t("price oracle: publish, read back, value, dip protection", async () => {
  const c = fakeClient(), p = W();
  await oracle.publishPrices(c, p, { XRP: 2.1, HBAR: 0.21, BTC: 91000 });
  const back = await oracle.readPrices(c, p.address);
  assert.equal(back.XRP, 2.1); assert.equal(back.HBAR, 0.21); assert.equal(back.BTC, 91000);
  assert.deepEqual(oracle.valueHoldings({ XRP: 100, "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De": 50, DOGE: 1 }, back), { total: 260, missing: ["DOGE"] });
  assert.equal(oracle.protectedValue(1.2e9, 1.05e9), 1.05e9);
});
await t("dex: quote from the book, pay XRP receive token", async () => {
  const c = fakeClient();
  assert.deepEqual(await dex.quote(c, { token: { currency: "USD", issuer: W().address }, maxXrp: 25 }), { tokenOut: 50, filled: true });
  const r = await dex.payXrpReceiveToken(c, W(), { destination: W().address, amountOut: { currency: "USD", issuer: W().address, value: "20" }, maxXrp: 10, quotedXrp: 10 });
  assert.ok(r.hash);
});
await t("treasury triggers: commit-reveal verifies, splits add up, fair pick is deterministic", async () => {
  const tg = await trig.nextTrigger(1e6);
  assert.ok(tg.amount >= 20000 && tg.amount <= 50000); assert.ok(await trig.verifyReveal(tg.commit, tg.amount, tg.salt));
  assert.ok(!(await trig.verifyReveal(tg.commit, tg.amount + 1, tg.salt)));
  const parts = trig.splitOrder(120000); assert.ok(parts.length >= 3); assert.equal(+parts.reduce((s, p) => s + p.usd, 0).toFixed(2), 120000);
  const sites = ["A", "B", "C", "D", "E"]; assert.deepEqual(await trig.fairPick(sites, 2, "seed", "LEDGERHASH"), await trig.fairPick(sites, 2, "seed", "LEDGERHASH"));
});
await t("pallet codes: every misuse is flagged", async () => {
  const r = pallet.createRegistry(), t = Date.parse("2026-12-01T08:00:00Z");
  assert.throws(() => pallet.registerPallet(r, { code: "P0", supplier: "S", contents: "water" }), /verify/);
  assert.throws(() => pallet.registerPallet(r, { code: "P0", supplier: "S", contents: "water" }, { verify: () => false }), /signature/);
  pallet.registerPallet(r, { code: "P1", supplier: "S", contents: "water" }, { verify: () => true });
  assert.equal(pallet.scan(r, "P1", "drop", { site: "A", time: t }).reason, "drop_without_pickup");
  assert.equal(pallet.scan(r, "P1", "pickup", { site: "Depot", time: t }).reason, "picked_up");
  assert.equal(pallet.scan(r, "P1", "pickup", { site: "Depot", time: t }).reason, "second_pickup");
  assert.equal(pallet.scan(r, "P1", "drop", { site: "A", time: t + 3600e3 }).reason, "delivered");
  assert.equal(pallet.scan(r, "P1", "drop", { site: "B", time: t + 7200e3 }).reason, "second_dropoff");
  assert.equal(pallet.scan(r, "X", "drop").reason, "unknown_code");
  assert.throws(() => pallet.registerPallet(r, { code: "P1" }));
});
await t("proof escrow: 3 of 5 independent verifiers release; no proof, self-reported proof, 2 approvals or a forged share don't", async () => {
  const c = fakeClient(), org = W(), partner = W(), dealer = await pe.deal(5, 3);
  const verifiers = Array.from({ length: 5 }, W), vAddr = verifiers.map(v => v.address);
  const lock = await pe.lockForDelivery(c, org, { partner: partner.address, amount: "1360000000", condition: dealer.condition,
    requirement: { deliveryId: "D-77", proofIssuer: org.address, verifiers: vAddr, k: 3 } });
  const want = { owner: lock.owner, sequence: lock.sequence, condition: dealer.condition, verifiers: vAddr, k: 3 };
  assert.equal((await pe.checkDelivery(c, { requirePhoto: false, deliveryId: "D-77", proofIssuer: org.address, confirm: async () => true })).ok, false);       // nothing yet
  const selfRec = await pod.buildProofRecord({ deliveryId: "D-77", profile: "bulk", goods: "water", value: 1360 });
  await pod.mintProof(c, org, selfRec);
  assert.match((await pe.checkDelivery(c, { requirePhoto: false, deliveryId: "D-77", proofIssuer: org.address, confirm: async () => true })).reason, /self-reported/);
  const goodRec = await pod.buildProofRecord({ deliveryId: "D-78", profile: "bulk", goods: "water", value: 1360, confirmations: [{ type: "site_lead_code" }], verifyConfirmation: () => true });
  await pod.mintProof(c, org, goodRec);
  const chk = await pe.checkDelivery(c, { requirePhoto: false, deliveryId: "D-78", proofIssuer: org.address, minValue: 1360, confirm: async r => r.id === "D-78" }); assert.equal(chk.ok, true);
  // forged share from a verifier → rebuild fails, nothing released
  await pe.attest(c, verifiers[0], { owner: lock.owner, sequence: lock.sequence, share: dealer.shares[0], proofNft: chk.proof, condition: dealer.condition });
  await pe.attest(c, verifiers[1], { owner: lock.owner, sequence: lock.sequence, share: dealer.shares[1], proofNft: chk.proof, condition: dealer.condition });
  assert.equal((await pe.releaseIfApproved(c, partner, want)).released, false);                                 // only 2 of 3
  await pe.attest(c, verifiers[2], { owner: lock.owner, sequence: lock.sequence, share: { x: 3, y: "00".repeat(32) }, proofNft: chk.proof, condition: dealer.condition });
  assert.match((await pe.releaseIfApproved(c, partner, want)).reason, /no group/);
  // an honest third verifier (verifier 4) approves → partner releases it
  await pe.attest(c, verifiers[3], { owner: lock.owner, sequence: lock.sequence, share: dealer.shares[3], proofNft: chk.proof, condition: dealer.condition });
  const rel = await pe.releaseIfApproved(c, partner, want); assert.equal(rel.released, true);
  assert.deepEqual(rel.badShares, [vAddr[2]]);                                                                // the forger is named
  assert.equal(c.escrows[lock.owner + ":" + lock.sequence].open, false);
  // refund path on a second escrow
  const d2 = await pe.deal(5, 3);
  const lock2 = await pe.lockForDelivery(c, org, { partner: partner.address, amount: "5000000", condition: d2.condition, requirement: { deliveryId: "D-90", proofIssuer: org.address, verifiers: vAddr, k: 3 } });
  await pe.refund(c, org, lock2); assert.equal(c.escrows[lock2.owner + ":" + lock2.sequence].open, false);
});
await t("proof escrow thresholds: 2 of 3 small, 3 of 5 standard, 4 of 5 for large payouts", async () => {
  assert.deepEqual(pe.thresholdFor({ orgAnnualUSD: 300_000, payoutUSD: 1_200 }), { n: 3, k: 2, tier: "small organization" });
  assert.deepEqual(pe.thresholdFor({ orgAnnualUSD: 40_000_000, payoutUSD: 1_200 }), { n: 5, k: 3, tier: "standard" });
  assert.deepEqual(pe.thresholdFor({ orgAnnualUSD: 300_000, payoutUSD: 30_000 }), { n: 5, k: 4, tier: "large payout" });
  const d = await pe.deal(3, 2); assert.equal(d.shares.length, 3);
});
await t("treasury v2: trigger needs the future ledger and 4 of 7 board shares; anyone can verify", async () => {
  const r = await trig.commitRound(1000, trig.ROUND_DEFAULTS, 1e6);
  assert.ok(r.targetLedger >= 1020 && r.targetLedger <= 1200); assert.equal(r.shares.length, 7);
  await assert.rejects(trig.openRound({ commit: r.commit, targetLedger: r.targetLedger, shares: r.shares.slice(0, 3), ledgerHash: "AB".repeat(32), inflow30d: 1e6 }));
  const forged = [r.shares[0], r.shares[1], r.shares[2], { x: 4, y: "00".repeat(32) }];
  await assert.rejects(trig.openRound({ commit: r.commit, targetLedger: r.targetLedger, shares: forged, ledgerHash: "AB".repeat(32), inflow30d: 1e6 }), /commitment/);
  const open = await trig.openRound({ commit: r.commit, targetLedger: r.targetLedger, shares: [r.shares[6], r.shares[1], r.shares[2], r.shares[4]], ledgerHash: "AB".repeat(32), inflow30d: 1e6 });
  assert.ok(open.amount >= 20000 && open.amount <= 50000);
  assert.deepEqual(await trig.verifyRound({ commit: r.commit, targetLedger: r.targetLedger, secretHex: open.secretHex, ledgerHash: "AB".repeat(32), inflow30d: 1e6, amount: open.amount }), { ok: true });
  assert.equal((await trig.verifyRound({ commit: r.commit, targetLedger: r.targetLedger, secretHex: open.secretHex, ledgerHash: "CD".repeat(32), inflow30d: 1e6, amount: open.amount })).ok, open.amount === await trig.triggerFrom(open.secretHex, "CD".repeat(32), 1e6));
  assert.equal((await trig.verifyRound({ commit: r.commit, targetLedger: r.targetLedger, secretHex: open.secretHex, ledgerHash: "AB".repeat(32), inflow30d: 1e6, amount: open.amount + 1 })).ok, false);
  assert.equal(trig.maxPrice(2), 2.02);
});
await t("donor card rules: one card per person, replacement, chargebacks, revocation reasons, vote tally", async () => {
  const c = fakeClient(), iss = W(), w1 = W(), w2 = W(), salt = "9f3c2a7e1b5d8046ac0f9e2d7b1c3a5e8f60d4b2";
  const idA = await card.saltedDonorId(salt, { legalName: "Ann  Lee", birthDate: "1990-01-01", govIdLast4: "1234" });
  assert.equal(idA, await card.saltedDonorId(salt, { legalName: "ann lee", birthDate: "1990-01-01", govIdLast4: "1234" }));
  assert.notEqual(idA, await card.saltedDonorId("1a7f9c3e5b2d0846fe0a9c2d7e1b3f5a8c60d4e2", { legalName: "ann lee", birthDate: "1990-01-01", govIdLast4: "1234" }));
  await assert.rejects(card.saltedDonorId("short", {}));
  const reg = card.createCardRegistry();
  const k1 = await card.mintCard(c, iss, w1, { t: "card", tot: 400 });
  (card.registerCard(reg, idA, { address: w1.address, nftId: k1.nftId }), card.addGift(reg, idA, { usd: 400, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  assert.throws(() => card.registerCard(reg, idA, { address: W().address, nftId: "X" }), /already has an active card/);
  const kyc = W().address, orig = c.request.bind(c);
  await assert.rejects(card.replaceCard(c, iss, reg, idA, w2, {}, { kycIssuer: kyc }), /re-verified/);   // no credential for the new wallet yet
  c.request = async r => r.command === "ledger_entry" && r.credential && r.credential.subject === w2.address && r.credential.issuer === kyc
    ? { result: { node: { Flags: 0x00010000, URI: xrpl.convertStringToHex("kyc:" + idA.slice(0, 16)) } } } : orig(r);
  await card.replaceCard(c, iss, reg, idA, w2, {}, { kycIssuer: kyc });
  c.request = orig;
  assert.equal(reg.get(idA).address, w2.address); assert.equal(reg.get(idA).totalUSD, 400);
  assert.deepEqual(card.applyChargeback(reg, idA, 200), { totalUSD: 200, eligible: false });
  const idB = await card.saltedDonorId(salt, { legalName: "Bo", birthDate: "1980-02-02", govIdLast4: "9" });
  const wB = W(); const kB = await card.mintCard(c, iss, wB, { t: "card" }); (card.registerCard(reg, idB, { address: wB.address, nftId: kB.nftId }), card.addGift(reg, idB, { usd: 900, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  const snap = new Set([idA, idB]);
  const votes = [{ donorId: idA, address: w1.address, choice: "A" }, { donorId: idA, address: w2.address, choice: "B" }, { donorId: idB, address: wB.address, choice: "A" }, { donorId: "ghost", address: "rG", choice: "A" }];
  let res = card.tallyVotes(votes, snap, reg, { snapshotMs: Date.now() - 1 });   // the $200 refund dropped idA below the $250 minimum: no vote
  assert.deepEqual(res.totals, { A: 1 }); assert.equal(res.rejected.length, 3);
  card.addGift(reg, idA, { usd: 250, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") });   // a new $250 gift puts idA back above the minimum
  res = card.tallyVotes(votes, snap, reg, { snapshotMs: Date.now() - 1 });
  assert.deepEqual(res.totals, { B: 1, A: 1 }); assert.equal(res.rejected.length, 2);
  await assert.rejects(card.revokeWithReason(c, iss, reg, idB, {}), /reason/);
  await card.revokeWithReason(c, iss, reg, idB, { reason: "stolen card used for chargeback fraud" });
  res = card.tallyVotes(votes, snap, reg, { snapshotMs: Date.now() - 1 }); assert.deepEqual(res.totals, { B: 1 });
});
await t("board succession: weighted list survives 3 lost members, recovery keys alone can't sign, heartbeats", async () => {
  assert.deepEqual(board.auditLayout(), []);
  const b = Array.from({ length: 5 }, () => W().address), r = Array.from({ length: 3 }, () => W().address);
  const list = board.buildSignerEntries({ board: b, recovery: r });
  assert.equal(board.canSign(list, b.slice(0, 3)).ok, true);
  assert.equal(board.canSign(list, b.slice(0, 2)).ok, false);
  assert.equal(board.canSign(list, [...b.slice(0, 2), r[0]]).ok, false);
  assert.equal(board.canSign(list, [...b.slice(0, 2), r[0], r[1]]).ok, true);
  assert.equal(board.canSign(list, [b[0], ...r]).ok, true);
  assert.equal(board.canSign(list, r).ok, false);
  assert.throws(() => board.buildSignerEntries({ board: [b[0], b[0]] }), /twice/);
  const now = Date.parse("2026-12-08");
  const hb = board.heartbeatStatus({ [b[0]]: "2026-12-01", [b[1]]: "2026-10-25", [b[2]]: "2026-09-01" }, b.slice(0, 4), now);
  assert.deepEqual([hb.ok.length, hb.late.length, hb.replace.length], [1, 1, 2]);
  const c = fakeClient(); await board.setSignerList(c, W(), b, 3); assert.ok(await board.sendHeartbeat(c, W(), W().address));
});
await t("hijack resistance: 7-member layout, regions, plain-words signing, ladder exposure, alerts", async () => {
  assert.deepEqual(board.auditLayout(board.SEVEN_MEMBER_LAYOUT, 7, 3, 4, 2), []);
  assert.ok(board.auditLayout(board.SEVEN_MEMBER_LAYOUT, 7, 3, 4, 1).length > 0);          // 1 member + custodians can't act there
  assert.deepEqual(board.checkRegions([{ address: "a", region: "FL" }, { address: "b", region: "FL" }, { address: "c", region: "FL" }, { address: "d", region: "WI" }]), [{ region: "FL", count: 3 }]);
  assert.match(board.describeTx({ TransactionType: "SignerListSet", SignerQuorum: 9, SignerEntries: [1, 2] }), /CHANGE WHO CAN MOVE MONEY/);
  const now = Date.parse("2026-12-08"), rungs = vault.planLadder(1200000, now);
  assert.equal(rungs.length, 12); assert.equal(+rungs.reduce((s, r) => s + r.amount, 0).toFixed(6), 1200000);
  assert.equal(vault.maxExposure(50000, rungs, 30, now), 150000);                            // liquid + one slice per month
  assert.equal(vault.maxExposure(50000, rungs, 7, now), 50000);
  const c = fakeClient(), tr = W(); const locked = await vault.lockRung(c, tr, rungs[0], v => xrpl.xrpToDrops(String(v)));
  assert.ok(locked.sequence);
  const rk = W().address, partner = W().address;
  const alerts = vault.watchTreasury([
    { hash: "H1", tx_json: { Account: tr.address, TransactionType: "SignerListSet" } },
    { hash: "H2", tx_json: { Account: tr.address, TransactionType: "Payment", Destination: "rStranger", Amount: "200000000000", Signers: [{ Signer: { Account: rk } }] } },
    { hash: "H3", tx_json: { Account: tr.address, TransactionType: "Payment", Destination: partner, Amount: "1000000" } },
  ], tr.address, { recoveryKeys: new Set([rk]), partners: new Set([partner]), balance: 1e6 });
  assert.deepEqual(alerts.map(a => a.hash), ["H1", "H2", "H2", "H2"]);
});
await t("governance gate: propose, vote, wait, then board + 2-of-3 threshold gatekeeper; every shortcut refused", async () => {
  assert.deepEqual(gov.auditGateLayout(), []);
  const partner = W().address, T = makeTreasury({ recipients: [partner], balances: { XRP: 10_000_000 } }), board = T.board, B = T.B;
  const pay = { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: "250000000000" };   // 250,000 XRP = 2.5%
  const t0 = Date.parse("2026-12-08T12:00:00Z");
  const prop = await gov.createProposal(pay, { reason: "Hurricane rebuild milestone 2", nowMs: t0 });
  const payX = gov.withProposal(pay, prop);
  assert.equal(prop.kind, "payout");
  const votes = B.slice(0, 4).map((m, i) => ({ member: m, proposalId: prop.id, approve: true, atMs: t0 + 3600e3 + i * 1000 }));
  const O = (x = {}) => T.opts({ postedAtMs: t0, nowMs: t0 + 73 * 3600e3, ...x });
  // services check independently
  assert.match((await gov.gateCheck(payX, prop, votes, B, O({ nowMs: t0 + 10 * 3600e3 }))).reasons.join(), /waiting period/);
  assert.match((await gov.gateCheck(payX, prop, votes.slice(0, 3), B, O())).reasons.join(), /3 of 4/);
  assert.match((await gov.gateCheck({ ...payX, Amount: "999000000000" }, prop, votes, B, O())).reasons.join(), /match/);
  assert.match((await gov.gateCheck(payX, prop, votes, B, O({ vetoed: true }))).reasons.join(), /vetoed/);
  assert.equal((await gov.gateCheck(payX, prop, votes, B, O())).ok, true);
  // all 7 board members WITHOUT the gatekeeper: refused by the ledger's weights
  const p0 = await T.ledger.autofill(pay, 7);
  assert.equal((await T.ledger.submit(xrpl.multisign(board.map(b => b.sign(p0, true).tx_blob)))).result.engine_result, "tefBAD_QUORUM");
  const ctx = { proposal: prop, votes, board: B, opts: O() };
  const [s1, s2, s3] = T.services();
  // only 1 service available: the gatekeeper can't sign
  await assert.rejects(gov.submitGated(T.ledger, payX, board.slice(0, 4), [s1], T.g.public, ctx), /didn't sign/);
  // gatekeeper + 3 board: refused by weight
  assert.equal((await gov.submitGated(T.ledger, payX, board.slice(0, 3), [s1, s3], T.g.public, ctx)).refused, "tefBAD_QUORUM");
  // the services won't sign that proposal again while the refused transaction could still be completed and land
  await assert.rejects(gov.submitGated(T.ledger, payX, board.slice(0, 4), [s3, s2], T.g.public, ctx), /already signed/);
  T.ledger.index += 100;   // ...it expired
  // gatekeeper (2 of 3 services) + 4 board: accepted, with a valid Ed25519 signature from a key that never existed in one place
  assert.equal((await gov.submitGated(T.ledger, payX, board.slice(0, 4), [s3, s2], T.g.public, ctx)).ok, true);
  // a signer change needs 5 votes and a 7-day wait, and must keep the gatekeeper
  const sl = { TransactionType: "SignerListSet", Account: T.tr, ...T.list };
  const p2 = await gov.createProposal(sl, { reason: "Replace member 3", nowMs: t0 });
  assert.equal(p2.kind, "signerChange");
  const v5 = B.slice(0, 5).map((m, i) => ({ member: m, proposalId: p2.id, approve: true, atMs: t0 + 3600e3 + i * 1000 }));
  assert.equal((await gov.gateCheck(gov.withProposal(sl, p2), p2, v5, B, O({ nowMs: t0 + 100 * 3600e3 }))).ok, false);
  assert.equal((await gov.gateCheck(gov.withProposal(sl, p2), p2, v5, B, O({ nowMs: t0 + 169 * 3600e3 }))).ok, true);
  await assert.rejects(gov.createProposal(pay, {}), /reason/);
  await assert.rejects(gov.createProposal({ TransactionType: "AccountDelete", Account: T.tr, Destination: partner }, { reason: "x" }), /never/);
});
await t("threat model: official-address check, vote-cluster flag, median price", async () => {
  const real = W().address, thief = W().address;
  const toml = `[[ACCOUNTS]]\naddress = "${real}"\ndesc = "Program wallet"\n[[ACCOUNTS]]\naddress = "${W().address}"\n`;
  const dom = Buffer.from("example.org").toString("hex").toUpperCase();
  assert.equal(official.verifyOfficialAddress(real, { tomlText: toml, ledgerDomainHex: dom, expectedDomain: "example.org" }).ok, true);
  assert.equal(official.verifyOfficialAddress(thief, { tomlText: toml, ledgerDomainHex: dom, expectedDomain: "example.org" }).ok, false);
  assert.equal(official.verifyOfficialAddress(real, { tomlText: toml, ledgerDomainHex: Buffer.from("evil.example").toString("hex"), expectedDomain: "example.org" }).ok, false);
  const t0 = Date.parse("2026-11-01");
  const organic = Array.from({ length: 60 }, (_, i) => ({ donorId: "o" + i, createdMs: t0 + i * 3 * 86400e3 }));
  const burst = Array.from({ length: 25 }, (_, i) => ({ donorId: "b" + i, createdMs: t0 + 10 * 86400e3 + i * 600e3 }));
  const votes = [...organic.map((c, i) => ({ donorId: c.donorId, choice: i % 3 ? "A" : "B" })), ...burst.map(c => ({ donorId: c.donorId, choice: "C" }))];
  const f = card.flagVoteClusters([...organic, ...burst], votes);
  assert.equal(f.length, 1); assert.equal(f[0].choice, "C");
  assert.equal(card.flagVoteClusters(organic, votes).length, 0);
});
console.log(`\n${passed} tests passed`);
