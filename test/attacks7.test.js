/* Round 7: the delivery escrow, donor cards, price feeds and gift split (untouched since round 3), plus new angles
   on the treasury: a stolen service share, a lying clock, the wrong network. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as pe from "../blocks/proof-escrow.js";
import * as card from "../blocks/donor-card.js";
import * as oracle from "../blocks/price-oracle.js";
import * as split from "../blocks/atomic-split.js";
import { makeTreasury, approve } from "./_gate-helpers.js";

const W = () => xrpl.Wallet.generate();
const results = [], controls = [];
const missing = e => e instanceof TypeError && /is not a (function|constructor)|Cannot read prop/.test(e.message);
async function attack(area, name, fn) {
  let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = missing(e) ? "GOT THROUGH" : "BLOCKED"; if (process.env.WHY) console.log("      why: " + e.message.slice(0, 180)); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}
async function control(name, fn) { let ok = false, why = ""; try { ok = !!(await fn()); } catch (e) { why = " (" + e.message + ")"; } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}${ok ? "" : why}`); }
const ok = { TransactionResult: "tesSUCCESS" }, nowS = Math.floor(Date.now() / 1000), rnow = nowS - 946684800;
const memo = o => [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify(o)) } }];

/* =================== 1. delivery escrow =================== */
const org = W(), partner = W().address, thief = W().address, verifiers = [W(), W(), W()];
const proofNft = rec => ({ NFTokenID: "AA".repeat(32), Issuer: org.address, NFTokenTaxon: pe.PROOF_TAXON, URI: xrpl.convertStringToHex(JSON.stringify(rec)) });
function escrowLedger({ escrows = {}, nfts = [], txs = {}, objects = [] } = {}) {
  return { async request(r) {
    if (r.command === "ledger_entry" && r.escrow) { const e = escrows[r.escrow.owner + ":" + r.escrow.seq]; if (!e) throw new Error("entryNotFound"); return { result: { node: e } }; }
    if (r.command === "tx") return { result: txs[r.transaction] };
    if (r.command === "account_nfts") return { result: { account_nfts: nfts } };
    if (r.command === "account_objects") return { result: { account_objects: objects } };
    if (r.command === "account_tx") { const all = txs[r.account] || [], s = r.marker ? Number(r.marker) : 0, l = r.limit || 200; return { result: { transactions: all.slice(s, s + l), marker: s + l < all.length ? String(s + l) : undefined } }; }
    return { result: {} };
  }, async autofill(tx) { return { ...tx, Sequence: 1, Fee: "12", LastLedgerSequence: 99 }; },
     async submitAndWait(b) { return { result: { validated: true, hash: "H", meta: ok } }; } };
}
// a real escrow on the ledger: 100,000 XRP to the partner for delivery D-9 worth $100,000
const createTx = { hash: "CREATE", TransactionType: "EscrowCreate", Account: org.address, Destination: partner, Amount: "100000000000",
  Memos: memo({ t: "pe", d: "D-9", pi: org.address, v: verifiers.map(v => v.address), k: 2, mv: 100000 }) };
const escrowNode = { Account: org.address, Destination: partner, Amount: "100000000000", Condition: "A0258020" + "11".repeat(32) + "810120", PreviousTxnID: "CREATE" };
await attack("delivery", "Verifier is told the escrow is for a $5 delivery to the attacker (the real one is $100,000 to the partner)", async () => {
  const L = escrowLedger({ escrows: { [org.address + ":7"]: escrowNode }, txs: { CREATE: createTx }, nfts: [proofNft({ id: "D-9", v: 5, pa: thief, s: 0 })] });
  return (await pe.checkEscrowDelivery(L, { requirePhoto: false, owner: org.address, sequence: 7, confirm: async () => true })).ok;
});
await attack("delivery", "Organization reuses one release secret on a second escrow (one approval pays twice)", async () => {
  const L = escrowLedger({ objects: [{ LedgerEntryType: "Escrow", Account: org.address, Condition: escrowNode.Condition }] });
  await pe.lockForDelivery(L, org, { partner, amount: "1000000", condition: escrowNode.Condition, requirement: { deliveryId: "D-10", proofIssuer: org.address, verifiers: verifiers.map(v => v.address), k: 2 } });
  return true;
});
await attack("delivery", "Bury the verifiers' approvals under 60 tiny incoming payments so the release never finds them", async () => {
  const d = await pe.deal(3, 2), att = (v, s) => ({ hash: "A" + s.x, tx_json: { Account: v.address, TransactionType: "AccountSet", Memos: memo({ t: "pe-ok", o: org.address, q: 7, p: "N", x: s.x, y: s.y }) }, meta: ok });
  const spam = n => Array.from({ length: n }, () => ({ tx_json: { Account: W().address, TransactionType: "Payment", Destination: "x", Amount: "1" }, meta: ok }));
  const txs = { [verifiers[0].address]: [...spam(60), att(verifiers[0], d.shares[0])], [verifiers[1].address]: [...spam(60), att(verifiers[1], d.shares[1])], [verifiers[2].address]: [] };
  const found = await pe.collectAttestations(escrowLedger({ txs }), { owner: org.address, sequence: 7, verifiers: verifiers.map(v => v.address) });
  return found.length < 2;   // got through = honest release blocked
});

/* =================== 2. donor cards =================== */
const SALT = "9f3c2a7e1b5d8046ac0f9e2d7b1c3a5e8f60d4b2";
await attack("donor card", "Same person registers twice by writing the birth date differently (1990-01-02 vs 01/02/1990)", async () =>
  (await card.saltedDonorId(SALT, { govIdNumber: "D1234567", birthDate: "1990-01-02" })) !== (await card.saltedDonorId(SALT, { govIdNumber: "D1234567", birthDate: "01/02/1990" })));
await attack("donor card", "Same person registers twice with a look-alike letter in the ID number (Cyrillic А)", async () =>
  (await card.saltedDonorId(SALT, { govIdNumber: "A1234567", birthDate: "1990-01-02" })) !== (await card.saltedDonorId(SALT, { govIdNumber: "А1234567", birthDate: "1990-01-02" })));
await attack("donor card", "A 'refund' of minus $1,000 raises a $10 donor above the voting minimum", async () => {
  const reg = card.createCardRegistry(); (card.registerCard(reg, "p1", { address: "rA", nftId: "N" }), card.addGift(reg, "p1", { usd: 10, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  return card.applyChargeback(reg, "p1", -1000).eligible;
});
await attack("donor card", "Card revoked for fraud, then the same person simply registers a new card", async () => {
  const reg = card.createCardRegistry(); (card.registerCard(reg, "p2", { address: "rA", nftId: "N" }), card.addGift(reg, "p2", { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  const c = reg.get("p2"); c.revoked = true; c.reason = "fraud: stolen card used for donations";
  card.registerCard(reg, "p2", { address: "rB", nftId: "N2", totalUSD: 0 }); return true;
});

/* =================== 3. price feeds =================== */
const oracleLedger = (entries, median) => ({ async request(r) {
  if (r.command === "ledger_entry") { const e = entries[r.oracle.account]; if (!e) throw new Error("entryNotFound"); return { result: { node: e } }; }
  if (r.command === "get_aggregate_price") return { result: { median: String(median) } };
  return { result: {} }; } });
const entry = (price, { upd = nowS, quote = "USD", base = "XRP" } = {}) => ({ LastUpdateTime: upd, PriceDataSeries: [{ PriceData: { BaseAsset: base, QuoteAsset: quote, AssetPrice: Math.round(price * 1e6).toString(16), Scale: 6 } }] });
const P = [W().address, W().address, W().address];
await attack("prices", "A feed stamped 10 years in the future never counts as stale", async () =>
  (await oracle.readPrices(oracleLedger({ [P[0]]: entry(2.1, { upd: nowS + 10 * 365 * 86400 }) }), P[0])).XRP > 0);
await attack("prices", "An XRP price quoted in yen (≈ 330) read as US dollars", async () =>
  (await oracle.readPrices(oracleLedger({ [P[0]]: entry(330, { quote: "JPY" }) }), P[0])).XRP === 330);
await attack("prices", "The ledger's aggregate includes a feed that went stale weeks ago (median comes back from old data)", async () => {
  const L = oracleLedger({ [P[0]]: entry(2.1), [P[1]]: entry(0.5, { upd: nowS - 30 * 86400 }), [P[2]]: entry(0.4, { upd: nowS - 30 * 86400 }) }, 0.5);
  return (await oracle.medianPrice(L, "XRP", "USD", P.map(a => ({ account: a })), { approvedProviders: P })) === 0.5;
});
await attack("prices", "Aggregate answer is 0 or garbage and gets used anyway", async () => {
  const L = oracleLedger({}, "garbage"); const m = await oracle.medianPrice(L, "XRP", "USD", P.map(a => ({ account: a })), { approvedProviders: P });
  return !(m > 0) || true;
});

/* =================== 4. gift split =================== */
const program = W(), donor = W(), reserve = W().address, ops = W().address;
const RL = { currency: "524C555344000000000000000000000000000000", issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De" };
const rules = { minIn: 100, asset: { ...RL, value: "100" }, expected: [{ to: reserve, amount: 3 }, { to: ops, amount: 7 }] };
const inner = (from, to, amount, extra = {}) => ({ RawTransaction: { TransactionType: "Payment", Account: from, Destination: to, Amount: amount, Flags: split.TF_INNER_BATCH, ...extra } });
await attack("gift split", "The 'gift' is the attacker's own worthless token with the RLUSD currency code", async () =>
  split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: [inner(donor.address, program.address, { ...RL, issuer: thief, value: "100" }), inner(program.address, reserve, { ...RL, value: "3" }), inner(program.address, ops, { ...RL, value: "7" })] }, program.address, rules).ok);
await attack("gift split", "Gift sent with DeliverMax and no Amount, so the incoming check reads it wrong", async () =>
  split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: [{ RawTransaction: { TransactionType: "Payment", Account: donor.address, Destination: program.address, DeliverMax: { ...RL, value: "1" }, Flags: split.TF_INNER_BATCH } }, inner(program.address, reserve, { ...RL, value: "3" }), inner(program.address, ops, { ...RL, value: "7" })] }, program.address, rules).ok);

/* =================== 5. treasury, new angles =================== */
const T = makeTreasury({ recipients: [partner], balances: { XRP: 1_000_000 } }), tr = T.tr;
await attack("treasury", "A thief steals ONE service's key share and runs it with a coordinator: sign a theft", async () => {
  const [stolen, honest] = T.services(), a = await approve(T, { TransactionType: "Payment", Account: tr, Destination: thief, Amount: "900000000000" });
  const p = await T.ledger.autofill(a.x, 5), c = [stolen.commit(), honest.commit()];
  const mine = await stolen.signShare(p, c, { proposal: a.prop, votes: a.votes, board: T.B, opts: { ...T.opts({ postedAtMs: a.t0, currentLedger: 1000 }), spending: { balances: { XRP: 1e6 }, spent30d: {}, recipients: new Set([thief]) } } }).catch(() => ({ id: 1, z: "00".repeat(32) }));
  const theirs = await honest.signShare(p, c, { proposal: a.prop, votes: a.votes, board: T.B, opts: T.opts({ postedAtMs: a.t0, currentLedger: 1000 }) });
  return !!(await gov.aggregateGateSignature(p, c, [mine, theirs], T.g.public));
});
await attack("treasury", "Two service shares stolen, but no board members: push the theft to the ledger", async () => {
  const [s1, s2] = T.services(), a = await approve(T, { TransactionType: "Payment", Account: tr, Destination: partner, Amount: "1000000" });
  return (await gov.submitGated(T.ledger, a.x, [], [s1, s2], T.g.public, { proposal: a.prop, votes: a.votes, board: T.B, opts: T.opts({ postedAtMs: a.t0 }) })).ok;
});
// an independent service whose own machine clock was pushed a week ahead (NTP spoofing)
function histLedger(txs, { network = 0 } = {}) {
  return { index: 5000, async getLedgerIndex() { return this.index; }, async autofill(tx, n = 0) { return { ...tx, Sequence: 7, Fee: String(12 * (1 + n)), LastLedgerSequence: this.index + 20 }; },
    async request(r) {
      if (r.command === "account_tx") { const all = txs[r.account] || []; return { result: { transactions: r.forward ? [...all].reverse() : all } }; }
      if (r.command === "account_info") return { result: { account_data: { Flags: (0x00100000 | 0x3D000000), Balance: "1000000000000", Domain: "6578616D706C652E74657374" }, signer_lists: [T.list] } };
      if (r.command === "account_lines") return { result: { lines: [] } }; if (r.command === "account_objects") return { result: { account_objects: r.type === "signer_list" ? [{ PreviousTxnID: "SLX" }] : [] } };
      if (r.command === "tx" && r.transaction === "SLX") return { result: { date: Math.floor(Date.now() / 1000) - 946684800 - 200 * 86400 } };
      if (r.command === "ledger") return { result: { ledger_index: this.index, ledger: { close_time: rnow, ledger_index: this.index } } };
      if (r.command === "server_info") return { result: { info: { network_id: network } } };
      return { result: {} }; } };
}
const fresh = await approve(T, { TransactionType: "Payment", Account: tr, Destination: partner, Amount: "1000000" }, { t0: Date.now() - 3600e3 });
const txsFor = (a, postedS) => { const x = { [tr]: [{ tx_json: { Account: tr, TransactionType: "AccountSet", Memos: gov.recipientsMemo({ add: [partner] }), date: rnow - 30 * 86400 }, meta: ok }] };
  T.B.forEach((m, i) => x[m] = i < 5 ? [{ tx_json: { Account: m, TransactionType: "AccountSet", Memos: gov.voteMemo(a.prop.id, true), date: postedS + 60 + i }, meta: ok }] : []);
  x[T.B[0]].push({ tx_json: { Account: T.B[0], TransactionType: "AccountSet", Memos: gov.proposalMemo(a.prop), date: postedS }, meta: ok }); return x; };
await attack("treasury", "Push a service machine's clock a week ahead so the 72-hour wait looks over", async () => {
  const L = histLedger(txsFor(fresh, rnow - 3600)), s1 = new gov.GateService(T.g.shares[0], T.g.public, { fresh: true, client: L, treasury: tr, networkId: 0, officialDomain: "example.test" });
  const realNow = Date.now; Date.now = () => realNow() + 7 * 86400e3;
  try { const p = await L.autofill(fresh.x, 5); return !!(await s1.signShare(p, [s1.commit(), T.services()[1].commit()], { proposal: fresh.prop })); } finally { Date.now = realNow; }
});
await attack("treasury", "A service pointed at Testnet signs a transaction that is then replayed on mainnet", async () => {
  const old = await approve(T, { TransactionType: "Payment", Account: tr, Destination: partner, Amount: "1000000" }, { t0: Date.now() - 100 * 3600e3 });
  const L = histLedger(txsFor(old, rnow - 100 * 3600), { network: 1 }), s1 = new gov.GateService(T.g.shares[0], T.g.public, { fresh: true, client: L, treasury: tr, networkId: 0, officialDomain: "example.test" });
  const p = await L.autofill(old.x, 5); return !!(await s1.signShare(p, [s1.commit(), T.services()[1].commit()], { proposal: old.prop }));
});

/* =================== honest =================== */
await control("Verifier reads the escrow's real amount, partner and delivery from the ledger and approves a matching proof", async () => {
  const L = escrowLedger({ escrows: { [org.address + ":7"]: escrowNode }, txs: { CREATE: createTx }, nfts: [proofNft({ id: "D-9", v: 100000, pa: partner, s: 0 })] });
  return (await pe.checkEscrowDelivery(L, { requirePhoto: false, owner: org.address, sequence: 7, confirm: async () => true })).ok;
});
await control("Approvals found even behind 60 incoming payments", async () => {
  const d = await pe.deal(3, 2), att = (v, s) => ({ hash: "A" + s.x, tx_json: { Account: v.address, TransactionType: "AccountSet", Memos: memo({ t: "pe-ok", o: org.address, q: 7, p: "N", x: s.x, y: s.y }) }, meta: ok });
  const spam = Array.from({ length: 60 }, () => ({ tx_json: { Account: W().address, TransactionType: "Payment", Destination: "x", Amount: "1" }, meta: ok }));
  const txs = { [verifiers[0].address]: [...spam, att(verifiers[0], d.shares[0])], [verifiers[1].address]: [att(verifiers[1], d.shares[1])], [verifiers[2].address]: [] };
  return (await pe.collectAttestations(escrowLedger({ txs }), { owner: org.address, sequence: 7, verifiers: verifiers.map(v => v.address) })).length === 2;
});
await control("Same ID written as 'd-123 4567' and 'D1234567' → same donor", async () =>
  (await card.saltedDonorId(SALT, { govIdNumber: "d-123 4567", birthDate: "1990-01-02" })) === (await card.saltedDonorId(SALT, { govIdNumber: "D1234567", birthDate: "1990-01-02" })));
await control("Lost wallet: card replaced after re-verification, person can still vote", async () => {
  const reg = card.createCardRegistry(); (card.registerCard(reg, "p3", { address: "rA", nftId: "N" }), card.addGift(reg, "p3", { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  const c = reg.get("p3"); c.revoked = true; c.reason = "wallet replaced by owner after re-verification";
  return !!(card.registerCard(reg, "p3", { address: "rB", nftId: "N2" }), card.addGift(reg, "p3", { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
});
await control("Three fresh USD feeds → their median", async () =>
  (await oracle.medianPrice(oracleLedger({ [P[0]]: entry(2.1), [P[1]]: entry(2.11), [P[2]]: entry(2.09) }, 2.1), "XRP", "USD", P.map(a => ({ account: a })), { approvedProviders: P })) === 2.1);
await control("Honest RLUSD gift with its 3% and 7% shares", async () =>
  split.checkBatchForCosign({ Flags: split.TF_ALL_OR_NOTHING, RawTransactions: [inner(donor.address, program.address, { ...RL, value: "100" }), inner(program.address, reserve, { ...RL, value: "3" }), inner(program.address, ops, { ...RL, value: "7" })] }, program.address, rules).ok);
await control("Independent service on mainnet, honest clock, real votes after the wait → signs", async () => {
  const old = await approve(T, { TransactionType: "Payment", Account: tr, Destination: partner, Amount: "1000000" }, { t0: Date.now() - 100 * 3600e3 });
  const L = histLedger(txsFor(old, rnow - 100 * 3600)), s1 = new gov.GateService(T.g.shares[0], T.g.public, { fresh: true, client: L, treasury: tr, networkId: 0, officialDomain: "example.test" });
  const p = await L.autofill(old.x, 5); return !!(await s1.signShare(p, [s1.commit(), T.services()[1].commit()], { proposal: old.prop }));
});

const through = results.filter(v => v !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\n${results.length} round-7 attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exitCode = 1;
