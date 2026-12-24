/* Round 3: attacks on who the code trusts. "BLOCKED" is good; "WORKS" means an honest user still gets through. */
import * as xrpl from "xrpl";
import nodeCrypto from "crypto";
import * as gov from "../blocks/governance-gate.js";
import { makeTreasury, approve } from "./_gate-helpers.js";
import * as pod from "../blocks/proof-of-delivery.js";
import * as pe from "../blocks/proof-escrow.js";
import * as gate from "../blocks/proof-gated-payout.js";
import * as oracle from "../blocks/price-oracle.js";

const W = () => xrpl.Wallet.generate();
const results = [], controls = [];
async function attack(area, name, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`); }
async function control(name, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { ok = false; } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}`); }
function ledger() {
  const txs = {}, nfts = {}, lists = {}; let seq = 1;
  return { txs, nfts, lists,
    async autofill(tx) { return { ...tx, Sequence: seq++, Fee: "12", LastLedgerSequence: 9e6 }; },
    async submitAndWait(b) { const t = xrpl.decode(b), h = xrpl.hashes.hashSignedTx(b);
      if (t.TransactionType === "NFTokenMint") (nfts[t.Account] = nfts[t.Account] || []).push({ NFTokenID: nodeCrypto.randomBytes(32).toString("hex").toUpperCase(), NFTokenTaxon: t.NFTokenTaxon, URI: t.URI, Issuer: t.Account });
      return { result: { validated: true, hash: h, meta: { TransactionResult: "tesSUCCESS", nftoken_id: (nfts[t.Account] || []).at(-1)?.NFTokenID } } }; },
    async request(r) {
      if (r.command === "account_tx") return { result: { transactions: txs[r.account] || [] } };
      if (r.command === "account_nfts") return { result: { account_nfts: nfts[r.account] || [] } };
      if (r.command === "account_info") return { result: { account_data: {}, signer_lists: lists[r.account] ? [lists[r.account]] : [] } };
      if (r.command === "get_aggregate_price") return { result: { median: "2.1" } };
      if (r.command === "ledger_entry" && r.oracle) return { result: { node: { LastUpdateTime: Math.floor(Date.now() / 1000), PriceDataSeries: [{ PriceData: { BaseAsset: "XRP", QuoteAsset: "USD", AssetPrice: (2100000).toString(16), Scale: 6 } }] } } };
      return { result: {} };
    } };
}
const vmemo = (id, v) => [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify({ t: "gov-vote", p: id, v })) } }];

// a treasury whose real board (7) + gatekeeper + 3 custodians are on the ledger
const c = ledger(), tr = W().address, realBoard = Array.from({ length: 7 }, () => W().address), gk = gov.createGatekeeper(), rec = [W().address, W().address, W().address];
c.lists[tr] = gov.gateSignerList({ board: realBoard, gatekeeper: gk.address, recovery: rec });
const thief = W().address, pay = { TransactionType: "Payment", Account: tr, Destination: thief, Amount: "5000000000" };
const t0 = Date.now() - 80 * 3600e3;
const partner0 = W().address;
const H = b => ({ spending: { balances: { XRP: 1e9 }, spent30d: {}, recipients: new Set([thief, partner0]) }, gatekeeper: gk.address, officialDomain: "example.test", lockdown: { objects: [], domain: "example.test", nftMinter: null, flags: (0x00100000 | 0x3D000000), signerList: c.lists[tr] } });
const prop = await gov.createProposal(pay, { reason: "x", nowMs: t0 });

await attack("gatekeeper", "Hand the gatekeeper a fake 'board' of 4 accomplices who all voted yes", async () => {
  const fakeBoard = [W().address, W().address, W().address, W().address];
  const board = await gov.boardFromLedger(c, tr);                     // the service reads the board from the ledger
  const votes = fakeBoard.map(m => ({ member: m, proposalId: prop.id, approve: true }));
  return (await gov.gateCheck(gov.withProposal(pay, prop), prop, votes, board, { ...H(), postedAtMs: t0 })).ok;
});
await attack("gatekeeper", "Accomplices SEND vote memos to real board members' accounts (so they show up in their history)", async () => {
  for (const m of realBoard.slice(0, 4)) c.txs[m] = [{ hash: "V", tx_json: { TransactionType: "Payment", Account: W().address, Destination: m, Amount: "1", Memos: vmemo(prop.id, 1), date: 1 } }];
  const votes = await gov.votesFromLedger(c, realBoard, prop.id);
  return (await gov.gateCheck(gov.withProposal(pay, prop), prop, votes, await gov.boardFromLedger(c, tr), { ...H(), postedAtMs: t0 })).ok;
});
await control("Real board members vote from their own accounts → counted", async () => {
  const c2 = ledger(); c2.lists[tr] = c.lists[tr];
  for (const [i, m] of realBoard.slice(0, 4).entries()) c2.txs[m] = [{ hash: "V" + i, tx_json: { TransactionType: "AccountSet", Account: m, Memos: vmemo(prop.id, 1), date: Math.floor(t0 / 1000) - 946684800 + 3600 + i }, meta: { TransactionResult: "tesSUCCESS" } }];
  const votes = await gov.votesFromLedger(c2, realBoard, prop.id);
  return votes.length === 4 && (await gov.gateCheck(gov.withProposal(pay, prop), prop, votes, await gov.boardFromLedger(c2, tr), { ...H(), postedAtMs: t0 })).ok;
});
await control("A member's NO after a YES wins (latest vote counts)", async () => {
  const votes = [...realBoard.slice(0, 4).map((m, i) => ({ member: m, proposalId: prop.id, approve: true, atMs: t0 + 3600e3 + i })), { member: realBoard[0], proposalId: prop.id, approve: false, atMs: t0 + 7200e3 }];
  const r = await gov.gateCheck(gov.withProposal(pay, prop), prop, votes, realBoard, { ...H(), postedAtMs: t0 });
  return !r.ok && /3 of 4/.test(r.reasons.join());
});
await control("Gatekeeper still signs when one of three services sends a bad piece", async () => {
  const T = makeTreasury({ recipients: [partner0] }), a = await approve(T, { TransactionType: "Payment", Account: T.tr, Destination: partner0, Amount: "1000000" });
  const [s1, s2, s3] = T.services(), corrupt = { commit: () => s1.commit(), signShare: async () => ({ id: 1, z: "11".repeat(32) }) };
  return (await gov.submitGated(T.ledger, a.x, T.board.slice(0, 4), [corrupt, s2, s3], T.g.public, { proposal: a.prop, votes: a.votes, board: T.B, opts: T.opts({ postedAtMs: a.t0 }) })).ok;
});

/* ---------- paying the wrong partner ---------- */
const partner = W().address;
await attack("payout", "Insider binds a REAL delivery's proof to a payout that goes to someone else", async () => {
  const c3 = ledger(), payer = W();
  const r = await pod.buildProofRecord({ deliveryId: "D-1", partner, profile: "bulk", goods: "w", value: 5, confirmations: [{ type: "recipient_code" }], verifyConfirmation: () => true });
  const m = await pod.mintProof(c3, payer, r);
  const pre = await gate.presignPayout(c3, payer, { destination: thief, amount: "5000000", proofNftId: m.nftId });
  return (await gate.verifyPayout(c3, pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: payer.address, confirm: async () => true })).ok;
});
await control("Payout to the partner the proof names", async () => {
  const c3 = ledger(), payer = W();
  const m = await pod.mintProof(c3, payer, await pod.buildProofRecord({ deliveryId: "D-1", partner, profile: "bulk", goods: "w", value: 5, confirmations: [{ type: "recipient_code" }], verifyConfirmation: () => true }));
  const pre = await gate.presignPayout(c3, payer, { destination: partner, amount: "5000000", proofNftId: m.nftId });
  return (await gate.verifyPayout(c3, pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: payer.address, confirm: async () => true })).ok;
});
await attack("proof escrow", "Release an escrow to partner B using a proof that partner A delivered", async () => {
  const c3 = ledger(), org = W();
  const r = await pod.buildProofRecord({ deliveryId: "D-2", partner, profile: "bulk", goods: "w", value: 5, confirmations: [{ type: "recipient_code" }], verifyConfirmation: () => true }); r.code = "9";
  await pod.mintProof(c3, org, r);
  return (await pe.checkDelivery(c3, { requirePhoto: false, deliveryId: "D-2", proofIssuer: org.address, minValue: 5, partner: thief, confirm: async x => x.code === "9" })).ok;
});

/* ---------- prices ---------- */
await attack("prices", "Attacker runs three sock-puppet price feeds to make a 'median of three'", async () => {
  const socks = [W().address, W().address, W().address].map(account => ({ account }));
  return !!(await oracle.medianPrice(ledger(), "XRP", "USD", socks, { approvedProviders: [W().address, W().address, W().address] }));
});
await attack("prices", "Same approved feed listed three times to count as three providers", async () => {
  const one = W().address;
  return !!(await oracle.medianPrice(ledger(), "XRP", "USD", [{ account: one }, { account: one }, { account: one }], { approvedProviders: [one] }));
});
await control("Median from three different vetted providers", async () => {
  const p = [W().address, W().address, W().address];
  return (await oracle.medianPrice(ledger(), "XRP", "USD", p.map(account => ({ account })), { approvedProviders: p })) === 2.1;
});

const holes = results.filter(v => v !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\n${results.length} round-3 attacks: ${results.length - holes} blocked, ${holes} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (holes || broken) process.exitCode = 1;
