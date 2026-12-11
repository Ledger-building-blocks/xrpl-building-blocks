/* Round 53: fabricated distribution. Real incident copied: Feeding Our Future (Minnesota, about $250M, charges from
   2022): sites claimed to serve thousands of meals a day to children who didn't exist, with rosters made up and meal
   counts far beyond what the sites could serve. Here the one-time codes work perfectly, but the people "receiving" them
   aren't real: the fraud is in WHO the codes go to and how they're confirmed. "BLOCKED" (flagged for review) is good. */
import * as rc from "../blocks/recipient-codes.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const H = 3600e3, day0 = Date.now() - 5 * 24 * H;
const flagged = (s, reason, at) => rc.flags(s, { nowMs: at ?? Date.now() }).some(f => f.reason === reason);
/* deliver: issue a code to `to` (the recipient's phone, hashed by the caller), then the driver's device `by` enters it */
function deliver(s, id, { to, site = "Site A", by = "dev-1", at }) { const c = rc.issueCode(s, id, { nowMs: at, to, site }); return rc.checkCode(s, id, c.code, { nowMs: at + 60e3, by }).ok; }

await attack("fake roster", "One coordinator's phone receives the 'recipient' codes for 40 different families in a week", async () => {
  const s = rc.createStore(); for (let i = 0; i < 40; i++) deliver(s, "D" + i, { to: "phone-coordinator", at: day0 + i * 3 * H, by: "dev-" + (i % 3) });
  return !flagged(s, "one_contact_many_deliveries"); });
await attack("fake roster", "Driver's tablet confirms 200 deliveries within one hour (typing codes from a list)", async () => {
  const s = rc.createStore(); for (let i = 0; i < 200; i++) deliver(s, "B" + i, { to: "phone-" + i, at: day0 + i * 15e3, by: "tablet-9" });
  return !flagged(s, "too_many_confirmations_per_hour", day0 + H); });
await attack("fake roster", "The same recipient is 'served' at 4 different sites on the same day", async () => {
  const s = rc.createStore(); ["Site A", "Site B", "Site C", "Site D"].forEach((site, i) => deliver(s, "S" + i, { to: "phone-77", site, at: day0 + i * H, by: "dev-" + i }));
  return !flagged(s, "same_recipient_many_sites"); });
await attack("fake roster", "A site that confirmed ~20 deliveries a day suddenly confirms 200 in one day", async () => {
  const s = rc.createStore(); let n = 0;
  for (let d = 0; d < 14; d++) for (let i = 0; i < 20; i++) deliver(s, "N" + n++, { to: "p" + n, site: "Site Z", at: Date.now() - (15 - d) * 24 * H + i * 600e3, by: "dev-z" + (i % 4) });
  for (let i = 0; i < 200; i++) deliver(s, "N" + n++, { to: "p" + n, site: "Site Z", at: Date.now() - 20 * H + i * 240e3, by: "dev-z" + (i % 4) });
  return !flagged(s, "site_volume_spike"); });
await attack("fake roster", "Codes issued with no recipient contact recorded (so none of the checks above can run)", async () => { const s = rc.createStore(); rc.issueCode(s, "X1", {}); return true; });

await control("A real food bank: 30 households, 3 drivers, 2 sites, 6 hours: nothing flagged", async () => {
  const s = rc.createStore(); for (let i = 0; i < 30; i++) deliver(s, "R" + i, { to: "house-" + i, site: i % 2 ? "Site A" : "Site B", at: day0 + i * 12 * 60e3, by: "dev-" + (i % 3) });
  return rc.flags(s, { nowMs: day0 + 7 * H }).length === 0; });
await control("A family picks up for itself twice in a week at its usual site: not flagged", async () => {
  const s = rc.createStore(); deliver(s, "F1", { to: "fam-1", at: day0 }); deliver(s, "F2", { to: "fam-1", at: day0 + 3 * 24 * H });
  return rc.flags(s).length === 0; });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-53 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
