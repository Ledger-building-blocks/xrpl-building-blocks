/* Round 61: make the fraud checks hang. Real pattern copied: algorithmic-complexity denial of service (ReDoS, hash
   flooding, quadratic loops): feed a check an input crafted so its work explodes, and it never finishes, so it never
   flags anything. Each check below gets a large adversarial input and must finish within its time budget. */
import * as xrpl from "xrpl";
import * as rc from "../blocks/recipient-codes.js";
import * as card from "../blocks/donor-card.js";
import * as oa from "../blocks/official-addresses.js";
import * as vault from "../blocks/treasury-vault.js";
import * as bm from "../blocks/board-multisig.js";
const results = [];
async function timed(a, n, budgetMs, fn) { const t = Date.now(); let err = null; try { await fn(); } catch (e) { err = e; } const ms = Date.now() - t;
  const v = ms > budgetMs ? "GOT THROUGH" : "BLOCKED"; results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n} (${ms} ms, budget ${budgetMs}${err ? ", refused: " + err.message.slice(0, 60) : ""})`); }
const W = () => xrpl.Wallet.generate().address, t0 = Date.now() - 86400e3;

await timed("codes", "One contact with 20,000 confirmations at 3 sites (the 'same person at many sites' check)", 3000, () => {
  const s = rc.createStore(); s.confirmed = Array.from({ length: 20000 }, (_, i) => ({ deliveryId: "d" + i, by: "dev" + (i % 50), atMs: t0 + i * 1000, to: "one-person", site: "S" + (i % 3) }));
  rc.flags(s, { nowMs: t0 + 86400e3 }); });
await timed("codes", "One contact with 30,000 confirmations at only 2 sites (never flagged, so the check must scan everything)", 3000, () => {
  const s = rc.createStore(); s.confirmed = Array.from({ length: 30000 }, (_, i) => ({ deliveryId: "d" + i, by: "dev" + (i % 50), atMs: t0 + i * 1000, to: "one-person", site: "S" + (i % 2) }));
  rc.flags(s, { nowMs: t0 + 86400e3, contactWeekMax: 1e9 }); });
await timed("codes", "50,000 confirmations spread over 14 days at one site (the 'volume spike' check)", 3000, () => {
  const s = rc.createStore(); s.confirmed = Array.from({ length: 50000 }, (_, i) => ({ deliveryId: "d" + i, by: "dev" + (i % 500), atMs: Date.now() - (i % (14 * 86400)) * 1000, to: "c" + i, site: "Site" }));
  rc.flags(s); });
await timed("codes", "One device with 100,000 confirmations (the hourly-burst check)", 3000, () => {
  const s = rc.createStore(); s.confirmed = Array.from({ length: 100000 }, (_, i) => ({ deliveryId: "d" + i, by: "tablet", atMs: t0 + i * 37, to: "c" + i, site: "S" }));
  rc.flags(s); });
await timed("votes", "Vote clusters over 20,000 cards created within the same hour", 3000, () => {
  const cards = Array.from({ length: 20000 }, (_, i) => ({ donorId: "d" + i, createdMs: t0 + i })), votes = cards.map(c => ({ donorId: c.donorId, address: "r", choice: "A" }));
  card.flagVoteClusters(cards, votes); });
await timed("votes", "Tally of 200,000 votes", 3000, () => {
  const reg = card.createCardRegistry(), votes = [];
  for (let i = 0; i < 200000; i++) { const id = "d" + i; reg.set(id, { address: "r" + i, totalUSD: 500, gifts: [{ usd: 500, atMs: t0, method: "ledger", ref: id }], revoked: false, history: [] }); votes.push({ donorId: id, address: "r" + i, choice: "c" + (i % 7) }); }
  card.tallyVotes(votes, new Set(votes.map(v => v.donorId)), reg, { snapshotMs: Date.now() + 864e5 }); });
await timed("toml", "A 2 MB toml file built to make the reader backtrack (long lines of quotes and equals signs)", 2000, () => {
  const evil = "[[ACCOUNTS]]\naddress = \"" + "\\\"=".repeat(300000) + "\n" + "a".repeat(500000) + " = " + "\"".repeat(200000);
  oa.verifyOfficialAddress(W(), { tomlText: evil, ledgerDomainHex: "", expectedDomain: "x.org" }); });
await timed("alarm", "The treasury alarm over 50,000 transactions", 4000, () => {
  const tr = W(), txs = Array.from({ length: 50000 }, (_, i) => ({ hash: "H" + i, tx_json: { Account: tr, TransactionType: "Payment", Destination: "rPartner" + (i % 10), Amount: "1000", date: Math.floor((t0 + i * 1000) / 1000) - 946684800 }, meta: { TransactionResult: "tesSUCCESS" } }));
  vault.watchTreasury(txs, tr, { balances: { XRP: 1e9 }, partners: new Set(["rPartner1"]) }); });
await timed("board", "Plain-words summary of a transaction with a 1 MB memo full of control characters", 2000, () => {
  bm.describeTx({ TransactionType: "Payment", Account: W(), Destination: W(), Amount: "1", Memos: [{ Memo: { MemoData: xrpl.convertStringToHex("‮\u0000".repeat(250000)) } }] }); });
await timed("board", "Look-alike check of an address against 100,000 known addresses", 2000, () => { const known = Array.from({ length: 100000 }, (_, i) => "r" + i.toString(36).padStart(33, "x")); bm.lookAlikeOf(W(), known); });
/* the faster checks must give exactly the old answers: compare with the old (slow) versions on random inputs */
function oldClusters(cards, votes, { windowHours, minGroup, sameShare }) {
  const choice = new Map(votes.map(v => [v.donorId, v.choice])), sorted = [...cards].filter(c => choice.has(c.donorId)).sort((a, b) => a.createdMs - b.createdMs);
  const flags = []; let i = 0;
  for (let j = 0; j < sorted.length; j++) { while (sorted[j].createdMs - sorted[i].createdMs > windowHours * 3600e3) i++;
    const g = sorted.slice(i, j + 1); if (g.length < minGroup) continue;
    const counts = {}; for (const c of g) counts[choice.get(c.donorId)] = (counts[choice.get(c.donorId)] || 0) + 1;
    const n = Math.max(...Object.values(counts)); if (n / g.length < sameShare) continue;
    const last = flags[flags.length - 1], endMs = g[g.length - 1].createdMs;
    if (last && g[0].createdMs <= last.toMs) Object.assign(last, { toMs: endMs, size: Math.max(last.size, g.length) }); else flags.push({ fromMs: g[0].createdMs, toMs: endMs, size: g.length, share: +(n / g.length).toFixed(2) }); }
  return flags; }
let seed = 61, diffs = 0; const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let run = 0; run < 400; run++) {
  const n = 5 + Math.floor(R() * 60), cards = Array.from({ length: n }, (_, i) => ({ donorId: "d" + i, createdMs: Math.floor(R() * 200) * 3600e3 })), votes = cards.map(c => ({ donorId: c.donorId, choice: R() < 0.7 ? "A" : "B" + Math.floor(R() * 3) }));
  const w = { windowHours: 1 + Math.floor(R() * 72), minGroup: 2 + Math.floor(R() * 8), sameShare: 0.5 + R() * 0.5 };
  const a = JSON.stringify(card.flagVoteClusters(cards, votes, { ...w, longer: [] }).map(f => [f.fromMs, f.toMs, f.size, f.share])), b = JSON.stringify(oldClusters(cards, votes, w).map(f => [f.fromMs, f.toMs, f.size, f.share]));
  if (a !== b) diffs++;
  const s = rc.createStore(); s.confirmed = Array.from({ length: n }, (_, i) => ({ deliveryId: "x" + i, by: "d", atMs: Math.floor(R() * 96) * 3600e3, to: "p" + Math.floor(R() * 3), site: "S" + Math.floor(R() * 4) }));
  const got = rc.flags(s, { nowMs: 1e15, contactWeekMax: 1e9, perHourMax: 1e9 }).filter(f => f.reason === "same_recipient_many_sites").map(f => f.to).sort();
  const exp = [...new Set(s.confirmed.map(c => c.to))].filter(to => { const t = s.confirmed.filter(c => c.to === to); return t.some(x => new Set(t.filter(c => c.atMs >= x.atMs && c.atMs - x.atMs < 86400e3).map(c => c.site)).size > 2); }).sort();
  if (JSON.stringify(got) !== JSON.stringify(exp)) diffs++;
}
console.log(`${diffs ? "✗ BROKEN     " : "✓ WORKS      "}  [honest] faster checks give the same answers as the old ones (800 random comparisons, ${diffs} differences)`);
if (diffs) process.exitCode = 1;
const t = results.filter(v => v !== "BLOCKED").length;
console.log(`\n${results.length} round-61 attacks: ${results.length - t} blocked, ${t} got through`);
if (t) process.exitCode = 1;
