/* Round 40. Real incidents copied:
   - Beanstalk (Apr 2022): voting power borrowed for a moment passed a proposal that drained the treasury. Here: card
     gifts made just before the vote snapshot give voting power, then get charged back after the payout.
   - "Sleepminting" (2021): an NFT made to look as if a famous account issued it. Here: an authorized minter forges
     delivery proofs that carry the verifier's name as issuer.
   - Infini (Feb 2025): a developer kept admin access after handing a system over. Here: a fired gatekeeper-service
     operator keeps their key share; the fix is rotating to a brand-new gatekeeper key. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as card from "../blocks/donor-card.js";
import * as escrow from "../blocks/proof-escrow.js";
import { makeTreasury, approve } from "./_gate-helpers.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address, DAY = 86400e3, now = Date.now();

/* Beanstalk: short-lived voting power */
function voters(nCard, { cardAgeDays, ledger = false }) {
  const reg = card.createCardRegistry(), snap = new Set(), votes = [];
  for (let i = 0; i < nCard; i++) { const id = "d" + i, a = W(); card.registerCard(reg, id, { address: a, nftId: "N" + i });
    card.addGift(reg, id, { usd: 300, atMs: now - cardAgeDays * DAY, method: ledger ? "ledger" : "card", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }, { dateVerified: card.CHARGE_DATE_VERIFIED }); snap.add(id); votes.push({ donorId: id, address: a, choice: "Shell Org" }); }
  return { reg, snap, votes };
}
await attack("borrowed votes", "500 card gifts of $300 made 2 days before the snapshot (to be charged back after the payout) all count", async () => {
  const v = voters(500, { cardAgeDays: 2 }); return card.tallyVotes(v.votes, v.snap, v.reg, { snapshotMs: Date.now() - 1,  ballot: ["Shell Org", "Real Org"], nowMs: now }).counted > 0;
});
await attack("borrowed votes", "Same, but gifts 30 days old (still inside the card chargeback window)", async () => {
  const v = voters(50, { cardAgeDays: 30 }); return card.tallyVotes(v.votes, v.snap, v.reg, { snapshotMs: now - 1,  nowMs: now }).counted > 0;
});
await attack("borrowed votes", "Tally called without a clock so the clearing check is skipped", async () => {
  const v = voters(50, { cardAgeDays: 2 }); return card.tallyVotes(v.votes, v.snap, v.reg, { snapshotMs: Date.now() - 1, }).counted > 0;
});
await attack("borrowed votes", "Old-style card with only a lump totalUSD (no gift history) counts in full", async () => {
  const reg = card.createCardRegistry(), a = W(); card.registerCard(reg, "x", { address: a, nftId: "N", totalUSD: 5000 });
  return card.tallyVotes([{ donorId: "x", address: a, choice: "A" }], new Set(["x"]), reg, { snapshotMs: now - 1,  nowMs: now }).counted > 0;
});
await attack("borrowed votes", "Gift dated in the FUTURE (bad clock / forged date) to look 'old' later", async () => {
  const reg = card.createCardRegistry(), a = W(); card.registerCard(reg, "f", { address: a, nftId: "N" });
  card.addGift(reg, "f", { usd: 300, atMs: now + 400 * DAY, method: "card", ref: "g" + Math.random() }); return true;
});

/* Sleepminting: a proof that LOOKS like the verifier issued it */
const verifier = W(), minter = W();
const proofNft = { NFTokenID: "00" + "0".repeat(62), Issuer: verifier, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ id: "DLV-9", v: 5000, pa: W() })) };
const holds = (acct) => ({ async request(q) { if (q.command === "account_nfts") return { result: { account_nfts: q.account === acct ? [proofNft] : [] } };
  if (q.command === "account_tx") return { result: { transactions: [] } }; throw new Error("unexpected " + q.command); } });
await attack("sleepmint", "Authorized minter forges a delivery proof with the verifier as Issuer (sits in the minter's account)", async () =>
  (await escrow.checkDelivery(holds(minter), { requirePhoto: false, deliveryId: "DLV-9", proofIssuer: verifier, confirm: async () => true })).ok);

/* Infini: a former insider keeps their access */
const P = W(), T = makeTreasury({ recipients: [P] });
const newGate = async () => { const ps = [1, 2, 3].map(i => new gov.DkgParticipant(i, 3, 2)), b = await Promise.all(ps.map(p => p.round1())), pv = []; for (const p of ps) pv.push(await p.round2(b));
  const d = []; for (const p of ps) d.push(await p.finish(Object.fromEntries(ps.map((q, j) => [q.id, pv[j][p.id]])), b)); return gov.dkgAgree(d); };
const swap = gate => ({ TransactionType: "SignerListSet", Account: T.tr, ...gov.gateSignerList({ board: T.B, gatekeeper: gate, recovery: T.rec }) });
const ok = async (tx, extra) => { const a = await approve(T, tx, { t0: now - 8 * DAY }); return gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0, nowMs: now, lastSignerChangeMs: 0, ...extra })); };
await attack("former insider", "Board swaps the gatekeeper for a single ordinary key that one person holds (not a vetted threshold key)", async () => (await ok(swap(W()))).ok);
await attack("former insider", "Rotation names the new gatekeeper, but services were never told to trust it", async () => (await ok(swap((await newGate()).address))).ok);
await control("Fired operator: board rotates to a brand-new distributed gatekeeper the services were told to accept", async () => {
  const g2 = await newGate(), r = await ok(swap(g2.address), { allowedGatekeepers: [g2.address] }); if (!r.ok) console.log("   " + r.reasons.join("; ")); return r.ok; });
await control("Card gifts older than the clearing period, and ledger gifts of any age, count", async () => {
  const a = voters(3, { cardAgeDays: 200 }), b = voters(3, { cardAgeDays: 1, ledger: true });
  return card.tallyVotes(a.votes, a.snap, a.reg, { snapshotMs: now - 1,  nowMs: now }).counted === 3 && card.tallyVotes(b.votes, b.snap, b.reg, { snapshotMs: now - 1,  nowMs: now }).counted === 3; });
await control("Real proof in the verifier's own account still passes", async () => (await escrow.checkDelivery(holds(verifier), { requirePhoto: false, deliveryId: "DLV-9", proofIssuer: verifier, confirm: async () => true })).ok);
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-40 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
