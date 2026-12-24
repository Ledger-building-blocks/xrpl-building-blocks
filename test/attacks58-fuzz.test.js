/* Round 58: random-input stress test of rounds 54-57 (escrow secret reuse, double-dipping, gift references, receipts).
   Random ledger histories; each answer is checked against a rule written separately here. */
import * as xrpl from "xrpl";
import * as pe from "../blocks/proof-escrow.js";
import * as pgp from "../blocks/proof-gated-payout.js";
import * as card from "../blocks/donor-card.js";
let seed = Number(process.env.SEED || 58); const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = a => a[Math.floor(R() * a.length)], int = (a, b) => a + Math.floor(R() * (b - a + 1));
const broken = []; const check = (area, cond, what) => { if (!cond && broken.filter(b => b.area === area).length < 3) broken.push({ area, what }); };
const W = () => xrpl.Wallet.generate().address;
const C = await Promise.all([1, 2, 3].map(() => pe.deal(3, 2)));   // three different secrets

/* 1. secret used only here: random sets of open / finished / cancelled escrows */
const org = W();
for (let run = 0; run < 400; run++) {
  const mine = int(1, 5), escrows = [];
  for (let q = 1; q <= 6; q++) escrows.push({ q, cond: pick(C).condition, state: pick(["open", "open", "finished", "cancelled", "none"]) });
  const me = escrows.find(e => e.q === mine); me.state = pick(["open", "open", "open", "finished"]);
  const asked = pick([me.cond, me.cond, me.cond, pick(C).condition, undefined]);
  const L = { async request(q) {
    if (q.command === "ledger_entry") { const e = escrows.find(x => x.q === q.escrow.seq && x.state === "open"); if (!e) throw new Error("entryNotFound"); return { result: { node: { index: "E" + e.q, Condition: e.cond } } }; }
    if (q.command === "account_objects") return { result: { account_objects: escrows.filter(e => e.state === "open").map(e => ({ index: "E" + e.q, Condition: e.cond, Destination: "x" })) } };
    if (q.command === "account_tx") return { result: { transactions: escrows.filter(e => e.state !== "none").flatMap(e => [
      { tx_json: { TransactionType: "EscrowCreate", Account: org, Sequence: e.q, Condition: e.cond } },
      ...(e.state === "finished" ? [{ tx_json: { TransactionType: "EscrowFinish", Owner: org, OfferSequence: e.q, Condition: e.cond } }] : []),
      ...(e.state === "cancelled" ? [{ tx_json: { TransactionType: "EscrowCancel", Owner: org, OfferSequence: e.q } }] : [])]) } };
    throw new Error("x"); } };
  const problem = await pe.secretUsedOnlyHere(L, { owner: org, sequence: mine, condition: asked });
  const reused = escrows.some(e => e.q !== mine && e.state !== "none" && e.cond === me.cond);
  const shouldRefuse = !asked || me.state !== "open" || asked !== me.cond || reused;
  check("one secret", !!problem === shouldRefuse, `escrows ${JSON.stringify(escrows.map(e => [e.q, C.findIndex(c => c.condition === e.cond), e.state]))}, mine ${mine}, asked ${asked ? C.findIndex(c => c.condition === asked) : "none"}: refused=${!!problem} (${problem}), expected ${shouldRefuse}`);
}

/* 2. proof payouts: random payment histories of payer and partner */
const iss = W(), partner = W(), nid = seq => { const scr = (7001 ^ ((Math.imul(384160001, seq) + 2459) >>> 0)) >>> 0; return ("0008" + "0000" + xrpl.decodeAccountID(iss).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "") + scr.toString(16).padStart(8, "0") + seq.toString(16).padStart(8, "0")).toUpperCase(); };
for (let run = 0; run < 300; run++) {
  const id = nid(int(1, 1e6)), inv = await pgp.invoiceIdFor(id), payer = W(), others = [W(), W()];
  const hist = []; for (let k = 0; k < int(0, 4); k++) hist.push({ from: pick([payer, ...others]), to: pick([partner, W()]), inv: pick([inv, inv, "00".repeat(32)]), ok: pick([true, true, false]) });
  const asTx = h => ({ tx_json: { TransactionType: "Payment", Account: h.from, Destination: h.to, InvoiceID: h.inv }, meta: { TransactionResult: h.ok ? "tesSUCCESS" : "tecPATH_DRY" } });
  const L = { async request(q) { if (q.command === "account_nfts") return { result: { account_nfts: [{ NFTokenID: id, Issuer: iss, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ id: "D", pa: partner })) }] } };
    if (q.command === "account_tx") return { result: { transactions: hist.filter(h => h.from === q.account || h.to === q.account).map(asTx) } }; throw new Error("x"); } };
  const blob = xrpl.encode({ TransactionType: "Payment", Account: payer, Destination: partner, Amount: "1000", InvoiceID: inv, Sequence: 1, Fee: "12", LastLedgerSequence: 99999, SigningPubKey: "" });
  const r = await pgp.verifyPayout(L, { blob, proofNftId: id }, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: iss, confirm: async () => true });
  const paidBefore = hist.some(h => h.ok && h.inv === inv && (h.from === payer || h.to === partner));
  check("double pay", r.ok === !paidBefore, `history ${JSON.stringify(hist.map(h => [h.from === payer ? "payer" : "other", h.to === partner ? "partner" : "elsewhere", h.inv === inv, h.ok]))}: ok=${r.ok}, expected ${!paidBefore}`);
}

/* 3. gift references: random sequences, a reference never counts twice */
for (let run = 0; run < 300; run++) {
  const reg = card.createCardRegistry(), ids = ["a", "b", "c"]; for (const i of ids) card.registerCard(reg, i, { address: W(), nftId: "N" + i });
  const seen = new Set();
  for (let k = 0; k < 10; k++) {
    // round 65 rules, modelled independently: invisible characters and spaces don't make a new reference; a ledger
    // reference must be a 64-character hash (any case, no "0x"); card charge ids are case-sensitive
    const H1 = "AB".repeat(32), H2 = "CD".repeat(32);
    const ref = pick([H1, H1.toLowerCase(), " " + H1 + " ", "0x" + H1, H1 + "\u200B", H2, "T1", "ch_9", "CH_9", "ch_\u200B9", " ch_9", ""]), method = pick(["ledger", "card"]);
    const bare = ref.replace(/[\s\u200B]/g, ""), valid = method === "ledger" ? /^[0-9a-f]{64}$/i.test(bare) : !!bare;
    const key = method + ":" + (method === "ledger" ? bare.toUpperCase() : bare);
    let ok = true; try { card.addGift(reg, pick(ids), { usd: int(1, 500), atMs: Date.now() - 1, method, ref }); } catch (_) { ok = false; }
    const should = valid && !seen.has(key);
    check("gift refs", ok === should, `ref "${ref}" (${method}): recorded=${ok}, expected ${should}`);
    if (ok) seen.add(key);
  }
  const total = ids.reduce((s, i) => s + reg.get(i).gifts.length, 0);
  check("gift refs", total === seen.size, "more gifts recorded than distinct references");
}

for (const b of broken) console.log(`✗ GOT THROUGH  [${b.area}] ${b.what}`);
console.log(`\nround 58 fuzz: ${broken.length ? broken.length + " broken rule(s)" : "every rule held"} (seed ${process.env.SEED || 58})`);
if (broken.length) process.exitCode = 1;
