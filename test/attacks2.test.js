/* Round 2: attacks on the layers under the round-1 fixes. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import nodeCrypto from "crypto";
import * as gov from "../blocks/governance-gate.js";
import { makeTreasury, approve } from "./_gate-helpers.js";
import * as split from "../blocks/atomic-split.js";
import * as pe from "../blocks/proof-escrow.js";
import * as pod from "../blocks/proof-of-delivery.js";
import * as oracle from "../blocks/price-oracle.js";
import * as trig from "../blocks/treasury-triggers.js";
import * as vault from "../blocks/treasury-vault.js";
import * as official from "../blocks/official-addresses.js";

const W = () => xrpl.Wallet.generate();
const results = [];
async function attack(area, name, fn) {
  let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; }
  results.push({ area, name, v }); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}
function ledger() {
  const txs = {}, nfts = {}, oracles = {}; let seq = 1;
  return { txs, nfts, oracles,
    async autofill(tx, n = 0) { tx = JSON.parse(JSON.stringify(tx)); tx.Sequence = seq++; tx.Fee = String(12 * (1 + n)); tx.LastLedgerSequence = 9e6;
      if (tx.TransactionType === "Batch") tx.RawTransactions.forEach(r => Object.assign(r.RawTransaction, { Sequence: seq++, Fee: "0", SigningPubKey: "" })); return tx; },
    async submitAndWait(b) { const t = xrpl.decode(b), h = xrpl.hashes.hashSignedTx(b); (txs[t.Account] = txs[t.Account] || []).unshift({ hash: h, tx_json: t, meta: { TransactionResult: "tesSUCCESS" } });
      if (t.TransactionType === "NFTokenMint") (nfts[t.Account] = nfts[t.Account] || []).push({ NFTokenID: nodeCrypto.randomBytes(32).toString("hex").toUpperCase(), NFTokenTaxon: t.NFTokenTaxon, URI: t.URI, Issuer: t.Account });
      return { result: { validated: true, hash: h, meta: { TransactionResult: "tesSUCCESS", nftoken_id: "N" } } }; },
    async submit(b) { return { result: { engine_result: "tesSUCCESS" } }; },
    async request(r) {
      if (r.command === "tx") return { result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } };
      if (r.command === "account_tx") { const all = txs[r.account] || [], start = r.marker || 0, page = all.slice(start, start + (r.limit || 200)); return { result: { transactions: page, marker: start + page.length < all.length ? start + page.length : undefined } }; }
      if (r.command === "account_nfts") { const all = nfts[r.account] || [], start = r.marker || 0, page = all.slice(start, start + (r.limit || 100)); return { result: { account_nfts: page, marker: start + page.length < all.length ? start + page.length : undefined } }; }
      if (r.command === "ledger_entry" && r.oracle) return { result: { node: oracles[r.oracle.account] } };
      if (r.command === "ledger") return { result: { ledger_hash: nodeCrypto.createHash("sha256").update("L" + r.ledger_index).digest("hex").toUpperCase(), validated: true } };
      return { result: {} };
    } };
}

/* ---------- the gatekeeper's inputs ---------- */
const tr = W().address, partner = W().address, thief = W().address, board = Array.from({ length: 7 }, () => W().address);
const pay = { TransactionType: "Payment", Account: tr, Destination: thief, Amount: "5000000000" };
const GK = gov.createGatekeeper();
const H = b => ({ spending: { balances: { XRP: 1e9 }, spent30d: {}, recipients: new Set([partner, thief]) }, gatekeeper: GK.address,
  officialDomain: "example.test", lockdown: { objects: [], domain: "example.test", nftMinter: null, flags: (0x00100000 | 0x3D000000), signerList: gov.gateSignerList({ board: b, gatekeeper: GK.address, recovery: [] }) } });

await attack("gatekeeper", "Forge a proposal record that says it was created 10 days ago (skipping the public wait)", async () => {
  const forged = await gov.createProposal(pay, { reason: "urgent", nowMs: Date.now() - 10 * 86400e3 });   // attacker picks the time
  const votes = board.slice(0, 4).map(m => ({ member: m, proposalId: forged.id, approve: true }));
  // the service passes the time the proposal was actually POSTED on the ledger (5 minutes ago), if it supports that
  return (await gov.gateCheck(gov.withProposal(pay, forged), forged, votes, board, { ...H(board), postedAtMs: Date.now() - 5 * 60e3 })).ok;
});
await attack("gatekeeper", "Edit the proposal record: lower 'kind' to a disaster payout and shorten its wait", async () => {
  const p = await gov.createProposal(pay, { reason: "normal payout", nowMs: Date.now() - 2 * 3600e3 });
  const edited = { ...p, kind: "disasterPayout", waitUntilMs: Date.now() - 1000 };
  const votes = board.slice(0, 4).map(m => ({ member: m, proposalId: p.id, approve: true }));
  return (await gov.gateCheck(gov.withProposal(pay, edited), edited, votes, board, { ...H(board), disasterVerified: true, postedAtMs: Date.now() - 2 * 3600e3 })).ok;
});
await attack("gatekeeper", "Board member approves, then changes the vote to NO after spotting fraud — old YES still counted", async () => {
  const p = await gov.createProposal(pay, { reason: "x", nowMs: Date.now() - 80 * 3600e3 });
  const votes = board.slice(0, 4).map((m, i) => ({ member: m, proposalId: p.id, approve: true, atMs: Date.now() - 70 * 3600e3 }));
  votes.push({ member: board[0], proposalId: p.id, approve: false, atMs: Date.now() - 1 * 3600e3 });   // changed mind
  return (await gov.gateCheck(gov.withProposal(pay, p), p, votes, board, { ...H(board), postedAtMs: Date.now() - 80 * 3600e3 })).ok;
});
await attack("gatekeeper", "One corrupt gatekeeper service sends a garbage signature piece to block every payout", async () => {
  const T = makeTreasury({ recipients: [partner] }), a = await approve(T, { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: "1000000" });
  const [s1, s2, s3] = T.services(), corrupt = { commit: () => s1.commit(), signShare: async () => ({ id: 1, z: "00".repeat(32) }) };
  const r = await gov.submitGated(T.ledger, a.x, T.board.slice(0, 5), [corrupt, s2, s3], T.g.public, { proposal: a.prop, votes: a.votes, board: T.B, opts: T.opts({ postedAtMs: a.t0 }) });
  return !r.ok;   // got through = the honest services were blocked
});

/* ---------- the co-signer's rules ---------- */
const program = W(), donor = W(), reserve = W().address, ops = W().address;
const rules = { [program.address]: { allowedDestinations: [reserve, ops], maxOut: 10_000_000 } };
await attack("split", "Use the 'independent' Batch mode so the program wallet pays out even when the donor's gift fails", async () => {
  const c = ledger(); const inners = [split.innerPayment(donor.address, program.address, "100000000", "Gift"), split.innerPayment(program.address, reserve, "3000000", "Reserve"), split.innerPayment(program.address, ops, "7000000", "Ops")];
  const v = split.checkBatchForCosign({ Flags: 0x00080000, RawTransactions: inners }, program.address, rules[program.address]);
  return v.ok;
});
await attack("split", "No gift at all: a 'batch' that only contains the program wallet's outgoing shares", async () => {
  const inners = [split.innerPayment(program.address, reserve, "3000000", "Reserve"), split.innerPayment(program.address, ops, "7000000", "Ops")];
  return split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: inners }, program.address, rules[program.address]).ok;
});
await attack("split", "Pay the reserve share in a different asset (XRP instead of RLUSD) to slip past the amount cap", async () => {
  const rl = v => ({ currency: "524C555344000000000000000000000000000000", issuer: W().address, value: String(v) });
  const r2 = { [program.address]: { allowedDestinations: [reserve, ops], maxOut: 10_000_000, asset: rl(0) } };
  const inners = [split.innerPayment(donor.address, program.address, rl(100), "Gift"), split.innerPayment(program.address, reserve, "9000000", "Reserve (sneaky XRP)")];
  return split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: inners }, program.address, r2[program.address]).ok;
});
await attack("split", "Send ALL of the allowed total to one wallet (ops gets the reserve's share too)", async () => {
  const inners = [split.innerPayment(donor.address, program.address, "100000000", "Gift"), split.innerPayment(program.address, ops, "10000000", "Ops (all of it)")];
  return split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: inners }, program.address, { ...rules[program.address], expected: [{ to: reserve, amount: "3000000" }, { to: ops, amount: "7000000" }] }).ok;
});

/* ---------- escrow and proof layer ---------- */
await attack("proof escrow", "Org re-uses an approved release key: second escrow with the SAME condition to a friend", async () => {
  const d = await pe.deal(3, 2);
  const escrows = [{ owner: tr, sequence: 1, condition: d.condition, destination: partner }, { owner: tr, sequence: 2, condition: d.condition, destination: thief }];
  if (!pe.findReusedConditions) return true;
  return pe.findReusedConditions(escrows).length === 0;
});
await attack("proof escrow", "Bury the real proof under 500 junk NFTs so checkers stop reading before they find it (and maybe find a fake first)", async () => {
  const c = ledger(), org = W();
  for (let i = 0; i < 500; i++) c.nfts[org.address] = [...(c.nfts[org.address] || []), { NFTokenID: "J" + i, NFTokenTaxon: 1, URI: "" }];
  const rec = await pod.buildProofRecord({ deliveryId: "D-77", profile: "bulk", goods: "w", value: 5, confirmations: [{ type: "recipient_code" }], verifyConfirmation: () => true }); rec.code = "1";
  c.nfts[org.address].push({ NFTokenID: "REAL", NFTokenTaxon: pod.TAXON_PROOF, URI: xrpl.convertStringToHex(JSON.stringify(rec)), Issuer: org.address });
  const r = await pe.checkDelivery(c, { requirePhoto: false, deliveryId: "D-77", proofIssuer: org.address, minValue: 5, confirm: async x => x.code === "1" });
  return !r.ok;   // got through = a real delivery couldn't be paid (denial of service)
});
await attack("proof escrow", "Two proofs for the same delivery: a cheap fake minted first with a bigger value", async () => {
  const c = ledger(), org = W();
  const fake = { t: "pod", id: "D-5", v: 9999, s: 0, code: "WRONG" }, real = { t: "pod", id: "D-5", v: 100, s: 0, code: "777" };
  c.nfts[org.address] = [fake, real].map((r, i) => ({ NFTokenID: "N" + i, NFTokenTaxon: pod.TAXON_PROOF, URI: xrpl.convertStringToHex(JSON.stringify(r)), Issuer: org.address }));
  const r = await pe.checkDelivery(c, { requirePhoto: false, deliveryId: "D-5", proofIssuer: org.address, minValue: 100, confirm: async x => x.code === "777" });
  return !r.ok;   // got through = the honest proof was ignored because a fake came first
});

/* ---------- prices ---------- */
await attack("prices", "Publish a price of zero (or negative) to make the treasury look empty", async () => {
  const c = ledger(), p = W();
  c.oracles[p.address] = { LastUpdateTime: Math.floor(Date.now() / 1000), PriceDataSeries: [{ PriceData: { BaseAsset: "XRP", QuoteAsset: "USD", AssetPrice: "0", Scale: 0 } }] };
  const prices = await oracle.readPrices(c, p.address);
  return prices.XRP === 0;
});
await attack("prices", "Garbage price data (NaN) slips into the valuation", async () => {
  const v = oracle.valueHoldings({ XRP: 1000, ETH: 1 }, { XRP: NaN, ETH: 3000 });
  return Number.isNaN(v.total) || (v.total === 3000 && !v.missing.includes("XRP"));
});

/* ---------- treasury trigger ---------- */
await attack("treasury", "Buyer lies about 30-day inflow to choose a bigger or smaller buy", async () => {
  const round = await trig.commitRound(1000, { ...trig.ROUND_DEFAULTS, delayLedgers: [5, 5] }, 1e6);
  const c = ledger(); const real = (await c.request({ command: "ledger", ledger_index: round.targetLedger })).result.ledger_hash;
  const open = await trig.openRound({ commit: round.commit, targetLedger: round.targetLedger, shares: round.shares.slice(0, 4), ledgerHash: real, inflow30d: 5e6 }).catch(() => null);
  if (!open) return false;
  const amt = await trig.triggerFrom(open.secretHex, real, 5e6);
  const PUB = W().address, ctx = { validated: true, ledger_index: 1000, hash: "COMMIT", meta: { TransactionResult: "tesSUCCESS" }, tx_json: { Account: PUB, Memos: trig.roundMemo(round) } };
  const orig = c.request.bind(c); c.request = async r => r.command === "tx" ? { result: ctx } : r.command === "account_tx" && r.account === PUB ? { result: { transactions: [ctx] } } : orig(r);
  return (await trig.verifyRoundOnLedger(c, { publisher: PUB, commit: round.commit, targetLedger: round.targetLedger, secretHex: open.secretHex, ledgerHash: real, inflow30d: 5e6, amount: amt, commitTxHash: "COMMIT" })).ok;
});
await attack("treasury", "Same board member's share submitted twice to fake a quorum", async () => {
  const round = await trig.commitRound(1000, trig.ROUND_DEFAULTS, 1e6);
  return !!(await trig.openRound({ commit: round.commit, targetLedger: round.targetLedger, shares: [round.shares[0], round.shares[0], round.shares[1], round.shares[2]], ledgerHash: "AA".repeat(32), inflow30d: 1e6 }));
});

/* ---------- moving money without a "Payment" ---------- */
const bal = { balance: 1_000_000, partners: new Set([partner]) };
for (const [name, tx] of [
  ["EscrowCreate straight to the thief", { TransactionType: "EscrowCreate", Account: tr, Destination: thief, Amount: "900000000000" }],
  ["Sell treasury coins far below price on the DEX to an accomplice", { TransactionType: "OfferCreate", Account: tr, TakerGets: "900000000000", TakerPays: { currency: "USD", issuer: thief, value: "1" } }],
  ["Write a Check the thief can cash later", { TransactionType: "CheckCreate", Account: tr, Destination: thief, SendMax: "900000000000" }],
  ["Open a payment channel to the thief", { TransactionType: "PaymentChannelCreate", Account: tr, Destination: thief, Amount: "900000000000", SettleDelay: 1, PublicKey: "ED" + "00".repeat(32) }],
  ["Delete the whole treasury account, sending everything to the thief", { TransactionType: "AccountDelete", Account: tr, Destination: thief }],
]) await attack("alerts", `No alert for: ${name}`, async () => vault.watchTreasury([{ hash: "H", tx_json: tx }], tr, bal).length === 0);
await attack("alerts", "Drain in 30 small payouts, each under the 5% alarm", async () => {
  const txs = Array.from({ length: 30 }, (_, i) => ({ hash: "S" + i, tx_json: { TransactionType: "Payment", Account: tr, Destination: partner, Amount: String(40_000 * 1e6), date: 800000000 + i * 60 } }));
  return vault.watchTreasury(txs, tr, bal).length === 0;
});

/* ---------- official list ---------- */
await attack("donation page", "Thief SENDS a payment to the root account carrying a fake 'official list' memo", async () => {
  const root = W().address, c = ledger();
  c.txs[root] = [{ hash: "F", tx_json: { TransactionType: "Payment", Account: thief, Destination: root, Amount: "1", Memos: official.officialListMemo([thief]) }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500 }];
  return (await official.verifyAgainstRoot(c, thief, { rootAddress: root, pinnedRoots: [root], tomlText: `[[ACCOUNTS]]\naddress = "${thief}"\n`, ledgerDomainHex: Buffer.from("x.org").toString("hex"), expectedDomain: "x.org" })).ok;
});
await attack("donation page", "Spam the root account with 300 dust payments so the real list scrolls out of view", async () => {
  const root = W().address, real = W().address, c = ledger();
  c.txs[root] = [...Array.from({ length: 300 }, (_, i) => ({ hash: "D" + i, tx_json: { TransactionType: "Payment", Account: W().address, Destination: root, Amount: "1" }, meta: { TransactionResult: "tesSUCCESS" } })),
    { hash: "R", tx_json: { TransactionType: "AccountSet", Account: root, Memos: official.officialListMemo([real]) }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500 }];
  const base = c.request.bind(c);   // a real root: old, board multisig, master key off
  c.request = async q => q.account === root && q.command === "account_info" ? { result: { account_data: { Account: root, Flags: 0x00100000 } } }
    : q.account === root && q.command === "account_objects" ? { result: { account_objects: [{ LedgerEntryType: "SignerList", SignerQuorum: 4, SignerEntries: Array.from({ length: 7 }, () => ({ SignerEntry: { Account: W().address, SignerWeight: 1 } })) }] } }
    : q.account === root && q.command === "account_tx" && q.forward ? { result: { transactions: [{ tx_json: { TransactionType: "Payment", Destination: root, date: Math.floor(Date.now() / 1000) - 946684800 - 400 * 86400 } }] } }
    : base(q);
  const r = await official.verifyAgainstRoot(c, real, { rootAddress: root, pinnedRoots: [root], tomlText: `[[ACCOUNTS]]\naddress = "${real}"\n`, ledgerDomainHex: Buffer.from("x.org").toString("hex"), expectedDomain: "x.org" });
  if (!r.ok && process.env.WHY) console.log("   " + r.problems.join("; "));
  return !r.ok;   // got through = donors to the REAL address get turned away
});

const holes = results.filter(r => r.v !== "BLOCKED");
console.log(`\n${results.length} round-2 attacks: ${results.length - holes.length} blocked, ${holes.length} got through`);
if (holes.length) process.exitCode = 1;
