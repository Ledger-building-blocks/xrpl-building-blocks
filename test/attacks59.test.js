/* Round 59: special names. Real pattern copied: prototype pollution and "magic key" bugs (lodash CVE-2019-10744 and
   many others): code that uses a plain object as a lookup table breaks when a key is "__proto__", "constructor",
   "toString" and the like. Here those names come from the people being checked: a driver's device id, a site name, a
   vote choice, a transaction's field names. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as rc from "../blocks/recipient-codes.js";
import * as card from "../blocks/donor-card.js";
import * as bm from "../blocks/board-multisig.js";
import * as gov from "../blocks/governance-gate.js";
import { makeTreasury, approve } from "./_gate-helpers.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "GOT THROUGH"; if (process.env.WHY) console.log("   crashed: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
/* note: here a CRASH counts as getting through (a crashed fraud check checks nothing) */
const W = () => xrpl.Wallet.generate().address, MAGIC = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"], t0 = Date.now() - 3 * 86400e3;
const burst = (s, dev, n = 60) => { for (let i = 0; i < n; i++) { const id = dev + "-" + i, c = rc.issueCode(s, id, { nowMs: t0 + i * 30e3, to: "c" + id, site: "Site" }); rc.checkCode(s, id, c.code, { nowMs: t0 + i * 30e3 + 1, by: dev }); } };

for (const m of MAGIC) await attack("codes", `A driver's device id is "${m}": the hourly-burst check must still flag the other cheating device (and not crash)`, async () => {
  const s = rc.createStore(); burst(s, m, 3); burst(s, "tablet-9"); return !rc.flags(s, { nowMs: t0 + 3600e3 }).some(f => f.reason === "too_many_confirmations_per_hour" && f.by === "tablet-9"); });
for (const m of MAGIC) await attack("codes", `A site is named "${m}": one person served at 4 sites in a day must still be flagged`, async () => {
  const s = rc.createStore(); [m, "A", "B", "C"].forEach((site, i) => { const id = "x" + i, c = rc.issueCode(s, id, { nowMs: t0 + i * 3600e3, to: "p1", site }); rc.checkCode(s, id, c.code, { nowMs: t0 + i * 3600e3 + 1, by: "d" + i }); });
  return !rc.flags(s, { nowMs: t0 + 5 * 3600e3 }).some(f => f.reason === "same_recipient_many_sites"); });
await attack("codes", `A recipient contact is "__proto__" and gets 40 deliveries' codes: still flagged`, async () => {
  const s = rc.createStore(); for (let i = 0; i < 40; i++) rc.issueCode(s, "q" + i, { nowMs: t0 + i * 600e3, to: "__proto__", site: "S" });
  return !rc.flags(s, { nowMs: t0 + 2 * 86400e3 }).some(f => f.reason === "one_contact_many_deliveries"); });

const reg = card.createCardRegistry(), vote = (choice) => { const id = "v" + Math.random(), a = W(); card.registerCard(reg, id, { address: a, nftId: "N" }); card.addGift(reg, id, { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }); return { donorId: id, address: a, choice }; };
for (const m of MAGIC) await attack("votes", `Voters choose "${m}" (no ballot passed): the results must still be plain numbers for every real choice`, async () => {
  const vs = [vote("Org A"), vote("Org A"), vote(m), vote(m), vote("Org B")], r = card.tallyVotes(vs, new Set(vs.map(v => v.donorId)), reg, { snapshotMs: Date.now() + 864e5 });
  const tot = r.totals || r.results || r; return !(tot["Org A"] === 2 && tot["Org B"] === 1 && Object.values(tot).every(n => typeof n === "number")); });
for (const m of MAGIC) await attack("regions", `A keyholder's region is "${m}": three keys in one region must still be flagged`, async () => {
  const k = [{ address: W(), region: m }, ...[1, 2, 3].map(() => ({ address: W(), region: "Gulf Coast" }))]; return !bm.checkRegions(k, 2).some(p => /Gulf Coast/.test(JSON.stringify(p))); });

const partner = W(), thief = W(), T = makeTreasury({ recipients: [partner] });
await attack("gate", "Approved 1% payout; the coordinator adds a \"__proto__\" field (from JSON) carrying a different destination", async () => {
  const a = await approve(T, { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: "10000000" });
  const evil = JSON.parse(JSON.stringify(a.x).replace(/^\{/, `{"__proto__":{"Destination":"${thief}"},`));
  const r = await gov.gateCheck(evil, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0 }));
  let signedDest = null; try { signedDest = xrpl.decode(xrpl.encode(evil)).Destination; } catch (_) {}
  return r.ok && signedDest === thief; });
const t = results.filter(v => v !== "BLOCKED").length;
console.log(`\n${results.length} round-59 attacks: ${results.length - t} blocked, ${t} got through`);
if (t) process.exitCode = 1;
