/* Round 9: freezing the treasury when a disaster hits (flooding its history), minting in its name, vote rings that
   stay just under the alarm, and faking a board member's absence or presence. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as card from "../blocks/donor-card.js";
import * as bm from "../blocks/board-multisig.js";
import { makeTreasury, approve } from "./_gate-helpers.js";

const W = () => xrpl.Wallet.generate();
const results = [], controls = [];
const missing = e => e instanceof TypeError && /is not a (function|constructor)|Cannot read prop/.test(e.message);
async function attack(area, name, fn) {
  let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = missing(e) ? "GOT THROUGH" : "BLOCKED"; if (process.env.WHY) console.log("      why: " + e.message.slice(0, 180)); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}
async function control(name, fn) { let ok = false, why = ""; try { ok = !!(await fn()); } catch (e) { why = " (" + e.message + ")"; } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}${ok ? "" : why}`); }
const ok = { TransactionResult: "tesSUCCESS" }, rnow = Math.floor(Date.now() / 1000) - 946684800;

const partner = W().address, thief = W().address;
const T = makeTreasury({ recipients: [partner], balances: { XRP: 1_000_000 } }), tr = T.tr;
const check = async (tx, extra = {}, n = 5) => { const a = await approve(T, tx, { n }); const r = await gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0, lastSignerChangeMs: 0, ...extra }));
  if (process.env.WHY && !r.ok) console.log("      why: " + r.reasons.join(" | ").slice(0, 200)); return r.ok; };

/* =================== 1. freeze the treasury during a disaster =================== */
// If anyone can send the treasury tiny payments, trust lines, checks or NFT offers, they can bury its history in
// millions of entries; the services then can't total 30 days of outflows and refuse every payout (fail closed).
const LOCKED = 0x00100000;
await attack("freeze", "Treasury accepts payments from anyone: lockdown check still passes (history can be flooded)", async () =>
  gov.lockdownIssues({ ...T.lockdown, flags: LOCKED }, T.g.address, gov.GATE_LAYOUT, { officialDomain: "example.test" }).length === 0);
await attack("freeze", "Board turns Deposit Authorization off (reopens the flood)", () => check({ TransactionType: "AccountSet", Account: tr, ClearFlag: 9 }));
await attack("freeze", "Board allows incoming trust lines again (anyone can attach lines and flood the history)", () => check({ TransactionType: "AccountSet", Account: tr, ClearFlag: 15 }));
await attack("freeze", "Board allows incoming checks / NFT offers / payment channels again", async () =>
  (await check({ TransactionType: "AccountSet", Account: tr, ClearFlag: 13 })) || (await check({ TransactionType: "AccountSet", Account: tr, ClearFlag: 12 })) || (await check({ TransactionType: "AccountSet", Account: tr, ClearFlag: 14 })));

/* =================== 2. acting in the treasury's name =================== */
await attack("identity", "Authorize an outside account to mint NFTs as the treasury (fake receipts, fake official lists)", () =>
  check({ TransactionType: "AccountSet", Account: tr, SetFlag: 10, NFTokenMinter: thief }));
await attack("identity", "Change the treasury's Domain to a look-alike site the attacker controls", () =>
  check({ TransactionType: "AccountSet", Account: tr, Domain: xrpl.convertStringToHex("example-donate.example") }, { officialDomain: "example.org" }));

/* =================== 3. donor vote rings that stay under the alarm =================== */
await attack("votes", "Vote ring: 19 new cards every 2 days for a month, all voting the same way (alarm needs 20 in 48 h)", async () => {
  const t0 = Date.parse("2026-11-01"), cards = [], votes = [];
  for (let i = 0; i < 60; i++) { const id = "o" + i; cards.push({ donorId: id, createdMs: t0 + i * 12 * 3600e3 }); votes.push({ donorId: id, choice: ["A", "B", "C"][i % 3] }); }
  for (let w = 0; w < 15; w++) for (let i = 0; i < 19; i++) { const id = `r${w}-${i}`; cards.push({ donorId: id, createdMs: t0 + w * 49 * 3600e3 + i * 60e3 }); votes.push({ donorId: id, choice: "C" }); }
  return card.flagVoteClusters(cards, votes).length === 0;
});

/* =================== 4. faking a board member's absence or presence =================== */
const members = T.B, now = Date.now();
const hb = (from, forMember, daysAgo) => ({ tx_json: { Account: from, TransactionType: "AccountSet", Memos: [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify({ t: "board-alive", for: tr })) } }], date: rnow - daysAgo * 86400 }, meta: ok, _for: forMember });
const hbLedger = txs => ({ async request(r) { return { result: { transactions: txs[r.account] || [] } }; } });
await attack("heartbeats", "Majority claims an honest member went silent (hands in a fake 'last seen' list) to fast-track replacing him", async () => {
  const txs = Object.fromEntries(members.map(m => [m, [hb(m, m, 3)]]));
  const lapsed = await bm.lapsedFromLedger(hbLedger(txs), members, tr, { nowMs: now });
  return lapsed.includes(members[6]);
});
await attack("heartbeats", "Keep a vanished member looking alive with heartbeats sent from someone else's account", async () => {
  const txs = Object.fromEntries(members.map(m => [m, [hb(m, m, 3)]])); txs[members[6]] = [hb(thief, members[6], 1)];
  const lapsed = await bm.lapsedFromLedger(hbLedger(txs), members, tr, { nowMs: now });
  return !lapsed.includes(members[6]);
});
await attack("heartbeats", "Use the 'member went silent' fast track to replace a member who is actually active", async () => {
  const newB = [...members.slice(0, 6), W().address];
  return check({ TransactionType: "SignerListSet", Account: tr, ...gov.gateSignerList({ board: newB, gatekeeper: T.g.address, recovery: T.rec }) }, { lastSignerChangeMs: now - 10 * 86400e3, lapsedMembers: [] });
});

/* =================== honest =================== */
await control("Fully locked-down treasury (deposit auth + no incoming lines, checks, NFT offers, channels) passes", async () =>
  gov.lockdownIssues({ ...T.lockdown, flags: LOCKED | gov.INCOMING_LOCK_FLAGS }, T.g.address, gov.GATE_LAYOUT, { officialDomain: "example.test" }).length === 0);
await control("Preauthorize the program wallet to send the reserve share (governance change)", () => check({ TransactionType: "DepositPreauth", Account: tr, Authorize: W().address }));
await control("Organic donors (60 cards over a month, mixed votes) raise no flag", async () => {
  const t0 = Date.parse("2026-11-01"), cards = [], votes = [];
  for (let i = 0; i < 60; i++) { const id = "o" + i; cards.push({ donorId: id, createdMs: t0 + i * 12 * 3600e3 }); votes.push({ donorId: id, choice: ["A", "B", "C"][i % 3] }); }
  return card.flagVoteClusters(cards, votes).length === 0;
});
await control("A member silent for 70 days is lapsed; his seat can be refilled without waiting 90 days", async () => {
  const txs = Object.fromEntries(members.map(m => [m, [hb(m, m, 3)]])); txs[members[6]] = [hb(members[6], members[6], 70)];
  const lapsed = await bm.lapsedFromLedger(hbLedger(txs), members, tr, { nowMs: now });
  if (!lapsed.includes(members[6])) return false;
  return check({ TransactionType: "SignerListSet", Account: tr, ...gov.gateSignerList({ board: [...members.slice(0, 6), W().address], gatekeeper: T.g.address, recovery: T.rec }) }, { lastSignerChangeMs: now - 10 * 86400e3, lapsedMembers: lapsed });
});

const through = results.filter(v => v !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\n${results.length} round-9 attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exitCode = 1;
