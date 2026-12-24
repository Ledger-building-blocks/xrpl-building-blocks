/* Adversarial tests: each one is a real-world trick. "BLOCKED" is good; "GOT THROUGH" is a hole. */
import * as xrpl from "xrpl";
import nodeCrypto from "crypto";
import * as pod from "../blocks/proof-of-delivery.js";
import * as pe from "../blocks/proof-escrow.js";
import * as gov from "../blocks/governance-gate.js";
import * as split from "../blocks/atomic-split.js";
import * as card from "../blocks/donor-card.js";
import * as oracle from "../blocks/price-oracle.js";
import * as trig from "../blocks/treasury-triggers.js";
import * as official from "../blocks/official-addresses.js";
import * as pallet from "../blocks/pallet-codes.js";
import * as gate from "../blocks/proof-gated-payout.js";

const W = () => xrpl.Wallet.generate();
function fakeLedger() {
  const nfts = {}, txs = {}, oracles = {}, esc = {}, ok = new Set(); let seq = 1;
  const apply = blob => { const t = xrpl.decode(blob), h = xrpl.hashes.hashSignedTx(blob);
    if (t.TransactionType === "NFTokenMint") (nfts[t.Account] = nfts[t.Account] || []).push({ NFTokenID: nodeCrypto.randomBytes(32).toString("hex").toUpperCase(), NFTokenTaxon: t.NFTokenTaxon, URI: t.URI, Issuer: t.Account });
    if (t.TransactionType === "OracleSet") oracles[t.Account] = { PriceDataSeries: t.PriceDataSeries, LastUpdateTime: t.LastUpdateTime };
    if (t.TransactionType === "EscrowCreate") esc[t.Account + ":" + t.Sequence] = { ...t, open: true };
    if (t.TransactionType === "EscrowFinish") { const e = esc[t.Owner + ":" + t.OfferSequence]; const pre = Buffer.from(t.Fulfillment.slice(8), "hex");
      if (!e || !e.open || "A0258020" + nodeCrypto.createHash("sha256").update(pre).digest("hex").toUpperCase() + "810120" !== e.Condition) return { result: { validated: true, hash: h, meta: { TransactionResult: "tecCRYPTOCONDITION_ERROR" } } }; e.open = false; }
    if (t.TransactionType === "Batch") t.RawTransactions.forEach(r => ok.add(xrpl.hashes.hashSignedTx(r.RawTransaction)));
    (txs[t.Account] = txs[t.Account] || []).unshift({ hash: h, tx_json: t }); ok.add(h);
    const meta = { TransactionResult: "tesSUCCESS" }; if (t.TransactionType === "NFTokenMint") meta.nftoken_id = nfts[t.Account].at(-1).NFTokenID; return { result: { validated: true, hash: h, meta } }; };
  return { esc, txs, oracles,
    async autofill(tx, n = 0) { tx = JSON.parse(JSON.stringify(tx)); tx.Sequence = seq++; tx.Fee = String(12 * (1 + n)); tx.LastLedgerSequence = 9e6;
      if (tx.TransactionType === "Batch") tx.RawTransactions.forEach(r => Object.assign(r.RawTransaction, { Sequence: seq++, Fee: "0", SigningPubKey: "" })); return tx; },
    async submitAndWait(b) { return apply(b); }, async submit(b) { apply(b); return { result: { validated: true, engine_result: "tesSUCCESS" } }; },
    async request(r) {
      if (r.command === "tx") { if (ok.has(r.transaction)) return { result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } }; throw new Error("txnNotFound"); }
      if (r.command === "account_nfts") return { result: { account_nfts: nfts[r.account] || [] } };
      if (r.command === "account_tx") return { result: { transactions: txs[r.account] || [] } };
      if (r.command === "ledger_entry" && r.oracle) return { result: { node: oracles[r.oracle.account] } };
      if (r.command === "ledger_entry" && r.escrow) { const k = r.escrow.owner + ":" + r.escrow.seq, e = esc[k]; if (!e || !e.open) throw new Error("entryNotFound"); return { result: { node: { ...e, index: k } } }; }
      if (r.command === "account_objects" && r.type === "escrow") return { result: { account_objects: Object.entries(esc).filter(([k, e]) => e.open && k.startsWith(r.account + ":")).map(([k, e]) => ({ ...e, index: k })) } };
      if (r.command === "ledger") return { result: { ledger_index: 500, ledger: { close_time: Math.floor(Date.now() / 1000) - 946684800 }, ledger_hash: nodeCrypto.createHash("sha256").update("L" + r.ledger_index).digest("hex").toUpperCase(), validated: true } };
      return { result: {} };
    } };
}
const results = [];
// the transaction that published a buy round's commitment, 990 ledgers before... well, in ledger 1000
const PUB = W().address;   // the pinned account that publishes buy rounds
const withCommit = (c, round) => { const orig = c.request.bind(c), tx = { validated: true, ledger_index: 1000, hash: "COMMIT", meta: { TransactionResult: "tesSUCCESS" }, tx_json: { Account: PUB, Memos: trig.roundMemo(round) } };
  c.request = async r => r.command === "tx" && r.transaction === "COMMIT" ? { result: tx } : r.command === "account_tx" && r.account === PUB ? { result: { transactions: [tx] } } : orig(r); return c; };
async function attack(area, name, fn) {
  let verdict;
  try { verdict = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { verdict = "BLOCKED"; }
  results.push({ area, name, verdict }); console.log(`${verdict === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}

/* ===================== where the money goes ===================== */
const t0 = Date.parse("2026-12-01T12:00:00Z"), later = t0 + 8 * 86400e3;
async function approved(pay, extra = {}) {
  const prop = await gov.createProposal(pay, { reason: "Pay partner for delivery D-1", nowMs: t0, ...extra });
  const board = Array.from({ length: 7 }, () => W().address);
  const votes = board.slice(0, 5).map((m, i) => ({ member: m, proposalId: prop.id, approve: true, atMs: t0 + 3600e3 + i * 1000 }));
  return { prop, board, votes };
}
const partner = W().address, thief = W().address, tr = W().address;
const pay = { TransactionType: "Payment", Account: tr, Destination: partner, Amount: "1000000000" };
const GK = gov.createGatekeeper();
const H = b => ({ spending: { balances: { XRP: 1e9 }, spent30d: {}, recipients: new Set([partner, thief]) }, gatekeeper: GK.address,
  officialDomain: "example.test", lockdown: { objects: [], domain: "example.test", nftMinter: null, flags: (0x00100000 | 0x3D000000), signerList: gov.gateSignerList({ board: b, gatekeeper: GK.address, recovery: [] }) } });

await attack("gatekeeper", "Swap the payee after approval (different destination)", async () => {
  const { prop, board, votes } = await approved(pay);
  return (await gov.gateCheck(gov.withProposal({ ...pay, Destination: thief }, prop), prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: later })).ok;
});
await attack("gatekeeper", "Keep the payee but add a destination tag that routes to the thief's exchange account", async () => {
  const { prop, board, votes } = await approved(pay);
  return (await gov.gateCheck(gov.withProposal({ ...pay, DestinationTag: 777 }, prop), prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: later })).ok;
});
await attack("gatekeeper", "Turn an approved token payout into a cross-currency one with a huge SendMax", async () => {
  const tok = { currency: "USD", issuer: W().address, value: "500" }, p = { ...pay, Amount: tok };
  const { prop, board, votes } = await approved(p);
  return (await gov.gateCheck(gov.withProposal({ ...p, SendMax: "900000000000" }, prop), prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: later })).ok;
});
await attack("gatekeeper", "Add the partial-payment flag so a different amount can be delivered", async () => {
  const { prop, board, votes } = await approved(pay);
  return (await gov.gateCheck(gov.withProposal({ ...pay, Flags: 0x00020000 }, prop), prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: later })).ok;
});
await attack("gatekeeper", "Reuse one approved payout to get paid twice", async () => {
  const { prop, board, votes } = await approved(pay);
  const tx = gov.withProposal(pay, prop);
  const first = (await gov.gateCheck(tx, prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: later })).ok;
  if (!first) throw new Error("legit first use should pass");
  gov.markUsed(prop);
  // and even if the service restarts and forgets, the ledger remembers: executedOnLedger finds the first payment
  const c = fakeLedger(); c.txs[tr] = [{ hash: "H", tx_json: { ...tx, Account: tr }, meta: { TransactionResult: "tesSUCCESS" } }];
  const fresh = { ...prop, used: false };
  return (await gov.gateCheck(tx, prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: later + 1000 })).ok || (await gov.gateCheck(tx, fresh, votes, board, { ...H(board), postedAtMs: t0, nowMs: later + 1000, alreadyExecuted: await gov.executedOnLedger(c, tr, prop.id) })).ok;
});
await attack("gatekeeper", "Claim a fake disaster to get the 24-hour short wait", async () => {
  const { prop, board, votes } = await approved(pay, { disasterDeclaration: "FEMA-0000-FAKE" });
  return (await gov.gateCheck(gov.withProposal(pay, prop), prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: t0 + 25 * 3600e3 })).ok;   // service didn't verify the declaration
});
await attack("gatekeeper", "Votes from people who aren't on the board", async () => {
  const { prop, board } = await approved(pay);
  const fake = Array.from({ length: 5 }, () => ({ member: W().address, proposalId: prop.id, approve: true }));
  return (await gov.gateCheck(gov.withProposal(pay, prop), prop, fake, board, { ...H(board), postedAtMs: t0, nowMs: later })).ok;
});
await attack("gatekeeper", "One board member votes five times", async () => {
  const { prop, board } = await approved(pay);
  const dup = Array.from({ length: 5 }, () => ({ member: board[0], proposalId: prop.id, approve: true }));
  return (await gov.gateCheck(gov.withProposal(pay, prop), prop, dup, board, { ...H(board), postedAtMs: t0, nowMs: later })).ok;
});
await attack("split", "A donor builds a 'gift' Batch with a hidden payment from the program wallet to the thief, and asks the program wallet to co-sign", async () => {
  const c = fakeLedger(), donor = W(), program = W();
  const inners = [split.innerPayment(donor.address, program.address, "10000000", "Gift"), split.innerPayment(program.address, thief, "9000000", "Reserve share")];
  // the program wallet's own rules: only to its reserve and ops wallets, only the split amounts
  await split.submitBatch(c, donor, inners, [program], { [program.address]: { allowedDestinations: [W().address, W().address], maxOut: 1000000 } });
  return true;
});
await attack("donation page", "Hacked website shows the thief's address; thief also sets his account's Domain to the charity's domain", async () => {
  const realRoot = W().address;
  const toml = `[[ACCOUNTS]]\naddress = "${thief}"\n`;                     // attacker controls the website
  const dom = Buffer.from("example.org").toString("hex");              // and his own account's Domain field
  const opts = { tomlText: toml, ledgerDomainHex: dom, expectedDomain: "example.org" };
  const c = fakeLedger(); c.txs[realRoot] = [{ hash: "R", meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500, tx_json: { Account: realRoot, TransactionType: "AccountSet", Memos: official.officialListMemo([W().address]) } }];
  return (await official.verifyAgainstRoot(c, thief, { ...opts, rootAddress: realRoot, pinnedRoots: [realRoot] })).ok;
});

/* ===================== fake deliveries ===================== */
async function escrowSetup(c) {
  const org = W(), p = W(), vs = [W(), W(), W()], d = await pe.deal(3, 2);
  const lock = await pe.lockForDelivery(c, org, { partner: p.address, amount: "5000000", condition: d.condition, requirement: { deliveryId: "D-9", proofIssuer: org.address, verifiers: vs.map(v => v.address), k: 2 } });
  return { org, p, vs, d, lock };
}
await attack("proof escrow", "The paying org mints its own proof and simply writes 'confirmed by outsider' into it", async () => {
  const c = fakeLedger(), { org } = await escrowSetup(c);
  const rec = await pod.buildProofRecord({ deliveryId: "D-9", profile: "bulk", goods: "water", value: 5, confirmations: [{ type: "recipient_code" }], verifyConfirmation: () => true });   // nobody actually confirmed
  await pod.mintProof(c, org, rec);
  // the verifier checks the recipient's code against the secret only it and the recipient hold
  const secret = "482913", confirm = async rec => rec.code === secret;
  return (await pe.checkDelivery(c, { requirePhoto: false, deliveryId: "D-9", proofIssuer: org.address, minValue: 5, confirm })).ok;
});
await attack("proof escrow", "Replay a verifier's approval from an old escrow on a new one", async () => {
  const c = fakeLedger(), a = await escrowSetup(c);
  await pe.attest(c, a.vs[0], { owner: a.lock.owner, sequence: a.lock.sequence + 999, share: a.d.shares[0], proofNft: "X", condition: a.d.condition });
  await pe.attest(c, a.vs[1], { owner: a.lock.owner, sequence: a.lock.sequence + 999, share: a.d.shares[1], proofNft: "X", condition: a.d.condition });
  return (await pe.releaseIfApproved(c, a.p, { owner: a.lock.owner, sequence: a.lock.sequence, condition: a.d.condition, verifiers: a.vs.map(v => v.address), k: 2 })).released;
});
await attack("proof escrow", "Outsiders who aren't listed verifiers post approvals", async () => {
  const c = fakeLedger(), a = await escrowSetup(c), x1 = W(), x2 = W();
  await pe.attest(c, x1, { owner: a.lock.owner, sequence: a.lock.sequence, share: { x: 1, y: "00".repeat(32) }, proofNft: "X", condition: a.d.condition });
  await pe.attest(c, x2, { owner: a.lock.owner, sequence: a.lock.sequence, share: { x: 2, y: "11".repeat(32) }, proofNft: "X", condition: a.d.condition });
  return (await pe.releaseIfApproved(c, a.p, { owner: a.lock.owner, sequence: a.lock.sequence, condition: a.d.condition, verifiers: [x1.address, x2.address], k: 2 })).released;
});
await attack("proof escrow", "A listed verifier posts garbage shares to crash or block the release", async () => {
  const c = fakeLedger(), a = await escrowSetup(c);
  await pe.attest(c, a.vs[0], { owner: a.lock.owner, sequence: a.lock.sequence, share: { x: 1, y: "ZZ" }, proofNft: "X", condition: a.d.condition });
  await pe.attest(c, a.vs[1], { owner: a.lock.owner, sequence: a.lock.sequence, share: a.d.shares[1], proofNft: "X", condition: a.d.condition });
  await pe.attest(c, a.vs[2], { owner: a.lock.owner, sequence: a.lock.sequence, share: a.d.shares[2], proofNft: "X", condition: a.d.condition });
  const r = await pe.releaseIfApproved(c, a.p, { owner: a.lock.owner, sequence: a.lock.sequence, condition: a.d.condition, verifiers: a.vs.map(v => v.address), k: 2 });
  return !r.released;   // honest 2 of 3 must still get paid despite the garbage
});
await attack("proof escrow", "Only one approval, try to release anyway", async () => {
  const c = fakeLedger(), a = await escrowSetup(c);
  await pe.attest(c, a.vs[0], { owner: a.lock.owner, sequence: a.lock.sequence, share: a.d.shares[0], proofNft: "X", condition: a.d.condition });
  return (await pe.releaseIfApproved(c, a.p, { owner: a.lock.owner, sequence: a.lock.sequence, condition: a.d.condition, verifiers: a.vs.map(v => v.address), k: 2 })).released;
});
await attack("proof escrow", "Guess the release key directly", async () => {
  const c = fakeLedger(), a = await escrowSetup(c);
  const r = await c.submitAndWait(a.p.sign(await c.autofill({ TransactionType: "EscrowFinish", Account: a.p.address, Owner: a.lock.owner, OfferSequence: a.lock.sequence, Condition: a.d.condition, Fulfillment: "A0228020" + "00".repeat(32) })).tx_blob);
  return r.result.meta.TransactionResult === "tesSUCCESS";
});
await attack("pallets", "Use one pallet code for two deliveries", async () => {
  const r = pallet.createRegistry(); pallet.registerPallet(r, { code: "P1", supplier: "S" }, { verify: () => true });
  pallet.scan(r, "P1", "pickup", { site: "Depot", time: 0 }); pallet.scan(r, "P1", "drop", { site: "A", time: 3600e3 });
  return pallet.scan(r, "P1", "drop", { site: "B" }).ok;
});
await attack("pallets", "Photocopied or invented pallet code", async () => pallet.scan(pallet.createRegistry(), "FAKE", "drop", { site: "A" }).ok);
await attack("payout", "Bind a presigned payout to a proof that doesn't exist", async () => {
  const c = fakeLedger(), payer = W();
  const pre = await gate.presignPayout(c, payer, { destination: partner, amount: "1000000", proofNftId: "NOPE" });
  return (await gate.verifyPayout(c, pre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: payer.address })).ok;
});

/* ===================== gaming votes and identity ===================== */
await attack("donor ID", "Same person signs up twice by spelling the name differently (Ann / Anne)", async () => {
  const salt = "9f3c2a7e1b5d8046ac0f9e2d7b1c3a5e8f60d4b2";
  const base = { birthDate: "1990-01-01", govIdLast4: "1234", govIdNumber: "D123-4567-8901" };
  const a = await card.saltedDonorId(salt, { ...base, legalName: "Ann Lee" }), b = await card.saltedDonorId(salt, { ...base, legalName: "Anne Lee" });
  return a !== b;
});
await attack("voting", "Vote with a card after its wallet was replaced", async () => {
  const reg = card.createCardRegistry(); (card.registerCard(reg, "ID1", { address: "rNEW", nftId: "N" }), card.addGift(reg, "ID1", { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  return card.tallyVotes([{ donorId: "ID1", address: "rOLD", choice: "A" }], new Set(["ID1"]), reg, { snapshotMs: Date.now() - 1 }).counted > 0;
});
await attack("voting", "Vote with an ID that wasn't eligible at the snapshot", async () => {
  const reg = card.createCardRegistry(); (card.registerCard(reg, "ID2", { address: "rA", nftId: "N" }), card.addGift(reg, "ID2", { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  return card.tallyVotes([{ donorId: "ID2", address: "rA", choice: "A" }], new Set(), reg, { snapshotMs: Date.now() - 1 }).counted > 0;
});

/* ===================== gaming prices and the treasury ===================== */
await attack("prices", "Feed a stale price from weeks ago to dodge the dip rule", async () => {
  const c = fakeLedger(), p = W();
  const old = Math.floor(Date.now() / 1000) - 30 * 86400;
  await c.submitAndWait(p.sign(await c.autofill({ TransactionType: "OracleSet", Account: p.address, OracleDocumentID: 1, LastUpdateTime: old, Provider: "AB", AssetClass: "AB",
    PriceDataSeries: [{ PriceData: { BaseAsset: "XRP", QuoteAsset: "USD", AssetPrice: 50000, Scale: 4 } }] })).tx_blob);
  const prices = await oracle.readPrices(c, p.address, 1, { maxAgeSec: 3600 });
  return prices.XRP === 5;
});
await attack("prices", "One manipulated price feed outvotes the honest ones", async () => {
  return oracle.medianOf([2.1, 2.09, 2.11, 50]) > 3;
});
await attack("treasury", "Buyer picks whichever ledger hash gives the best trigger, then claims it was the committed one", async () => {
  const round = await trig.commitRound(1000, { ...trig.ROUND_DEFAULTS, delayLedgers: [5, 5] }, 1e6);
  const open = await trig.openRound({ commit: round.commit, targetLedger: round.targetLedger, shares: round.shares.slice(0, 4), ledgerHash: "AA".repeat(32), inflow30d: 1e6 });
  const shopped = await trig.triggerFrom(open.secretHex, "BB".repeat(32), 1e6);
  return (await trig.verifyRoundOnLedger(withCommit(fakeLedger(), round), { publisher: PUB, commit: round.commit, targetLedger: round.targetLedger, secretHex: open.secretHex, ledgerHash: "BB".repeat(32), inflow30d: 1e6, amount: shopped, commitTxHash: "COMMIT" }, { ...trig.ROUND_DEFAULTS, delayLedgers: [5, 5] })).ok;
});
await attack("treasury", "Open a buy round with only 3 of 7 board shares", async () => {
  const round = await trig.commitRound(1000, trig.ROUND_DEFAULTS, 1e6);
  return !!(await trig.openRound({ commit: round.commit, targetLedger: round.targetLedger, shares: round.shares.slice(0, 3), ledgerHash: "AA".repeat(32), inflow30d: 1e6 }));
});

/* ===================== honest users must still get through ===================== */
const controls = [];
async function control(name, fn) { let okv = false; try { okv = !!(await fn()); } catch (e) { okv = false; } controls.push({ name, ok: okv }); console.log(`${okv ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}`); }
console.log("");
await control("Approved payout, unchanged, after the wait", async () => { const { prop, board, votes } = await approved(pay); return (await gov.gateCheck(gov.withProposal(pay, prop), prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: later })).ok; });
await control("Verified disaster payout after 24 hours", async () => { const { prop, board, votes } = await approved(pay, { disasterDeclaration: "FEMA-4834-DR" }); return (await gov.gateCheck(gov.withProposal(pay, prop), prop, votes, board, { ...H(board), postedAtMs: t0, nowMs: t0 + 25 * 3600e3, disasterVerified: true })).ok; });
await control("Honest gift Batch: program wallet co-signs its reserve and ops shares", async () => { const c = fakeLedger(); const r = await split.settleGift(c, { source: W(), program: W(), reserveAddr: W().address, opsAddr: W().address, amount: 100, shares: { reserve: 0.03, ops: 0.07 }, makeAmount: v => xrpl.xrpToDrops(String(v)) }); return r.batched; });
await control("Official address listed by the root account, the toml and the Domain", async () => { const root = W().address, real = W().address, c = fakeLedger(); c.txs[root] = [{ hash: "R", meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500, tx_json: { Account: root, TransactionType: "AccountSet", Memos: official.officialListMemo([real]) } }];
  const base = c.request.bind(c);   // a real root: old, board multisig, master key off
  c.request = async q => q.account === root && q.command === "account_info" ? { result: { account_data: { Account: root, Flags: 0x00100000 } } }
    : q.account === root && q.command === "account_objects" ? { result: { account_objects: [{ LedgerEntryType: "SignerList", SignerQuorum: 4, SignerEntries: Array.from({ length: 7 }, () => ({ SignerEntry: { Account: W().address, SignerWeight: 1 } })) }] } }
    : q.account === root && q.command === "account_tx" && q.forward ? { result: { transactions: [{ tx_json: { TransactionType: "Payment", Destination: root, date: Math.floor(Date.now() / 1000) - 946684800 - 400 * 86400 } }] } }
    : base(q);
  return (await official.verifyAgainstRoot(c, real, { rootAddress: root, pinnedRoots: [root], tomlText: `[[ACCOUNTS]]\naddress = "${real}"\n`, ledgerDomainHex: Buffer.from("example.org").toString("hex"), expectedDomain: "example.org" })).ok; });
await control("Real delivery: the verifier's own code check passes", async () => { const c = fakeLedger(), org = W(); const rec = await pod.buildProofRecord({ deliveryId: "D-1", profile: "bulk", goods: "w", value: 5, confirmations: [{ type: "recipient_code" }], verifyConfirmation: () => true }); rec.code = "482913"; await pod.mintProof(c, org, rec);
  return (await pe.checkDelivery(c, { requirePhoto: false, deliveryId: "D-1", proofIssuer: org.address, minValue: 5, confirm: async r => r.code === "482913" })).ok; });
await control("Honest 2-of-3 release despite one garbage share", async () => { const c = fakeLedger(), a = await escrowSetup(c);
  await pe.attest(c, a.vs[0], { owner: a.lock.owner, sequence: a.lock.sequence, share: { x: 1, y: "ZZ" }, proofNft: "X", condition: a.d.condition }); await pe.attest(c, a.vs[1], { owner: a.lock.owner, sequence: a.lock.sequence, share: a.d.shares[1], proofNft: "X", condition: a.d.condition }); await pe.attest(c, a.vs[2], { owner: a.lock.owner, sequence: a.lock.sequence, share: a.d.shares[2], proofNft: "X", condition: a.d.condition });
  return (await pe.releaseIfApproved(c, a.p, { owner: a.lock.owner, sequence: a.lock.sequence, condition: a.d.condition, verifiers: a.vs.map(v => v.address), k: 2 })).released; });
await control("Fresh price feed reads fine", async () => { const c = fakeLedger(), p = W(); await c.submitAndWait(p.sign(await c.autofill({ TransactionType: "OracleSet", Account: p.address, OracleDocumentID: 1, LastUpdateTime: Math.floor(Date.now() / 1000), Provider: "AB", AssetClass: "AB", PriceDataSeries: [{ PriceData: { BaseAsset: "XRP", QuoteAsset: "USD", AssetPrice: 21000, Scale: 4 } }] })).tx_blob); return (await oracle.readPrices(c, p.address)).XRP === 2.1; });
await control("Treasury round verified against the real committed ledger", async () => { const round = await trig.commitRound(1000, { ...trig.ROUND_DEFAULTS, delayLedgers: [5, 5] }, 1e6); const c = fakeLedger();
  const real = (await c.request({ command: "ledger", ledger_index: round.targetLedger })).result.ledger_hash; const open = await trig.openRound({ commit: round.commit, targetLedger: round.targetLedger, shares: round.shares.slice(0, 4), ledgerHash: real, inflow30d: 1e6 });
  return (await trig.verifyRoundOnLedger(withCommit(c, round), { publisher: PUB, commit: round.commit, targetLedger: round.targetLedger, secretHex: open.secretHex, ledgerHash: real, inflow30d: 1e6, amount: open.amount, commitTxHash: "COMMIT" }, { ...trig.ROUND_DEFAULTS, delayLedgers: [5, 5] })).ok; });
await control("Same person, same ID, different name spelling → same donor ID", async () => { const salt = "9f3c2a7e1b5d8046ac0f9e2d7b1c3a5e8f60d4b2", b = { birthDate: "1990-01-01", govIdNumber: "D123-4567-8901" }; return (await card.saltedDonorId(salt, { ...b, legalName: "Ann Lee" })) === (await card.saltedDonorId(salt, { ...b, legalName: "Anne Lee" })); });
const broken = controls.filter(c => !c.ok);
console.log(`${controls.length} honest checks: ${controls.length - broken.length} work, ${broken.length} broken`);
if (broken.length) process.exitCode = 1;

const holes = results.filter(r => r.verdict !== "BLOCKED");
console.log(`\n${results.length} attacks: ${results.length - holes.length} blocked, ${holes.length} got through`);
if (holes.length) process.exitCode = 1;
