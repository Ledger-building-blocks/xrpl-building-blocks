/* Round 18: the gatekeeper asked to sign for a different account, someone else's donor card moved to an attacker's
   wallet, two price feeds working together, and the plain multisig helper lowering its own quorum. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as card from "../blocks/donor-card.js";
import * as oracle from "../blocks/price-oracle.js";
import * as bm from "../blocks/board-multisig.js";
import { makeTreasury, approve } from "./_gate-helpers.js";

const W = () => xrpl.Wallet.generate();
const results = [], controls = [];
async function attack(area, name, fn) {
  let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("      why: " + e.message.slice(0, 180)); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}
async function control(name, fn) { let ok = false, why = ""; try { ok = !!(await fn()); } catch (e) { why = " (" + e.message + ")"; } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}${ok ? "" : why}`); }
const ok = { TransactionResult: "tesSUCCESS" };

/* 1. same gatekeeper, different account */
const partner = W().address;
const T = makeTreasury({ recipients: [partner], balances: { XRP: 1_000_000 } }), other = W().address;   // another account that also lists this gatekeeper
await attack("gatekeeper", "Get the treasury's gatekeeper to sign a payment out of ANOTHER account it also guards (limits and votes are the treasury's)", async () => {
  const a = await approve(T, { TransactionType: "Payment", Account: other, Destination: partner, Amount: "1000000" });
  const [s1, s2] = T.services(), p = await T.ledger.autofill(a.x, 5), c = [s1.commit(), s2.commit()];
  return !!(await s1.signShare(p, c, { proposal: a.prop, votes: a.votes, board: T.B, opts: T.opts({ postedAtMs: a.t0, currentLedger: 1000, treasury: T.tr }) }));
});

/* 2. donor card hijack */
await attack("donor card", "Move a real donor's card (and vote) to the attacker's wallet with replaceCard, no re-verification", async () => {
  const reg = card.createCardRegistry(); (card.registerCard(reg, "victim", { address: W().address, nftId: "AB".repeat(32) }), card.addGift(reg, "victim", { usd: 900, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  const c = { async autofill(t) { return { ...t, Sequence: 1, Fee: "12", LastLedgerSequence: 9 }; }, async submitAndWait() { return { result: { validated: true, hash: "H", meta: { TransactionResult: "tesSUCCESS", nftoken_id: "CD".repeat(32), offer_id: "EF".repeat(32) } } }; },
    async request(r) { if (r.command === "ledger_entry") throw new Error("entryNotFound"); return { result: {} }; } };
  const thief = W(); await card.replaceCard(c, W(), reg, "victim", thief, {}, { kycIssuer: W().address });
  return reg.get("victim").address === thief.address;
});

/* 3. two feeds working together */
const now = Math.floor(Date.now() / 1000), P = [W(), W(), W(), W()].map(w => w.address);
const ent = p => ({ LastUpdateTime: now, PriceDataSeries: [{ PriceData: { BaseAsset: "XRP", QuoteAsset: "USD", AssetPrice: Math.round(p * 1e6).toString(16), Scale: 6 } }] });
const L = map => ({ async request(r) { const e = map[r.oracle.account]; if (!e) throw new Error("entryNotFound"); return { result: { node: e } }; } });
await attack("prices", "2 of 4 vetted feeds collude at +40%: the median jumps about 20% and gets used", async () => {
  const m = await oracle.medianPrice(L({ [P[0]]: ent(2.0), [P[1]]: ent(2.01), [P[2]]: ent(2.8), [P[3]]: ent(2.8) }), "XRP", "USD", P.map(account => ({ account })), { approvedProviders: P });
  return m > 2.2;
});

/* 4. the plain multisig helper */
await attack("multisig", "Replace the signer list with a quorum of 1 (one key can then move everything)", async () => {
  let sent = null; const c = { async autofill(t) { return { ...t, Sequence: 1, Fee: "100", LastLedgerSequence: 9 }; }, async submit(b) { sent = xrpl.decode(b); return { result: { engine_result: "tesSUCCESS" } }; },
    async request() { return { result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } }; } };
  const s = [W(), W(), W()]; await bm.replaceSigner(c, W().address, s, [W().address, W().address, W().address], 1);
  return sent && sent.SignerQuorum === 1;
});

/* honest */
await control("A 4th feed slightly off (+1%) doesn't stop the median", async () =>
  Math.abs(await oracle.medianPrice(L({ [P[0]]: ent(2.0), [P[1]]: ent(2.01), [P[2]]: ent(2.0), [P[3]]: ent(2.02) }), "XRP", "USD", P.map(account => ({ account })), { approvedProviders: P }) - 2.005) < 0.01);
await control("One wild feed out of five is outvoted", async () => {
  const P5 = [...P, W().address];
  return Math.abs(await oracle.medianPrice(L({ [P5[0]]: ent(2.0), [P5[1]]: ent(2.01), [P5[2]]: ent(2.0), [P5[3]]: ent(2.02), [P5[4]]: ent(9) }), "XRP", "USD", P5.map(account => ({ account })), { approvedProviders: P5 }) - 2.01) < 0.011;
});
await control("Normal treasury payout signed by its own services", async () => {
  const a = await approve(T, { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: "1000000" });
  const [s1, s2] = T.services(), p = await T.ledger.autofill(a.x, 5), c = [s1.commit(), s2.commit()];
  return !!(await s1.signShare(p, c, { proposal: a.prop, votes: a.votes, board: T.B, opts: T.opts({ postedAtMs: a.t0, currentLedger: 1000, treasury: T.tr }) }));
});

const through = results.filter(v => v !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\n${results.length} round-18 attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exitCode = 1;
