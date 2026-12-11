/* Round 64: recipient codes, second pass. Real incidents copied:
   - Feeding Our Future (Minnesota, ~$250M): brand-new "sites" claimed thousands of meals a day from day one, and
     fabricated rosters were spread across many names so no single one stood out.
   - Invisible-character and case tricks (as in round 63) to split one site or one contact into "different" ones.
   - Device rotation: a fabricator's app reports a fresh device id for every confirmation. "BLOCKED" is good. */
import * as rc from "../blocks/recipient-codes.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const H = 3600e3, D = 24 * H, now = Date.now();
let seq = 0;
/* serve one handover: issue a code, then confirm it at time t from device `by` */
function serve(s, { site, to = "c" + seq, at, by = "dev-1" }) { const id = "d" + seq++; const { code } = rc.issueCode(s, id, { to, site, nowMs: at - 60e3 }); return rc.checkCode(s, id, code, { nowMs: at, by }).ok; }
const flagged = (s, reason) => rc.flags(s, { nowMs: now }).some(f => f.reason === reason);
/* an established site: 30 a day for the past 10 days */
function history(s, site, perDay = 30) { for (let d = 1; d <= 10; d++) for (let i = 0; i < perDay; i++) serve(s, { site, at: now - d * D - 2 * H - i * 60e3, by: "dev-h" + (i % 5) }); }

await attack("split a site", "300 handovers in a day at one pantry, written 'Eastside Pantry', 'eastside  pantry', 'Eastside\\u200B Pantry'… so no single spelling spikes", async () => {
  const s = rc.createStore(); history(s, "Eastside Pantry");
  const spellings = ["Eastside Pantry", "eastside  pantry", "EASTSIDE PANTRY", "Eastside​ Pantry", "Eastside Pantry­", " eastside pantry "];
  for (let i = 0; i < 300; i++) serve(s, { site: spellings[i % spellings.length], at: now - H - i * 60e3, by: "dev-" + (i % 20) });
  return !flagged(s, "site_volume_spike"); });
await attack("new site", "A site that opened 2 days ago claims 400 handovers a day (no 'usual day' to compare, so no spike)", async () => {
  const s = rc.createStore();
  for (let d = 0; d < 2; d++) for (let i = 0; i < 400; i++) serve(s, { site: "Brand New Site", at: now - d * D - H - i * 120e3 % (20 * H), by: "dev-" + (i % 40) });
  return !rc.flags(s, { nowMs: now }).some(f => f.site === "brand new site" || f.site === "Brand New Site"); });
await attack("device rotation", "200 confirmations in one hour at one site, each reported from a different device id", async () => {
  const s = rc.createStore(); history(s, "Westside");
  for (let i = 0; i < 200; i++) serve(s, { site: "Westside", at: now - 50 * 60e3 + i * 15e3, by: "phone-" + i });
  return !rc.flags(s, { nowMs: now }).some(f => f.reason === "too_many_confirmations_per_hour" || f.reason === "site_too_many_per_hour"); });
await attack("split a contact", "One contact hash written in upper and lower case and with spaces collects 12 deliveries this week", async () => {
  const s = rc.createStore(); const h = "a3f9c2e81b7d";
  for (let i = 0; i < 12; i++) serve(s, { site: "Eastside", to: [h, h.toUpperCase(), " " + h, h + " "][i % 4], at: now - i * 6 * H, by: "dev-1" });
  return !flagged(s, "one_contact_many_deliveries"); });
await attack("blank roster", "Codes issued with a blank site and a blank contact (just spaces), so they can't be grouped", async () => {
  const s = rc.createStore(); rc.issueCode(s, "x1", { to: "   ", site: "  ", nowMs: now }); return true; });

await control("A steady site (30 a day for 10 days, 32 today) is not flagged", () => { const s = rc.createStore(); history(s, "Northside");
  for (let i = 0; i < 32; i++) serve(s, { site: "Northside", at: now - H - i * 20 * 60e3, by: "dev-" + (i % 5) }); return rc.flags(s, { nowMs: now }).length === 0; });
await control("A new site with a normal first day (25 handovers) is not flagged", () => { const s = rc.createStore();
  for (let i = 0; i < 25; i++) serve(s, { site: "Opening Day", at: now - H - i * 20 * 60e3, by: "dev-" + (i % 3) }); return rc.flags(s, { nowMs: now }).length === 0; });
await control("Sites in another alphabet are kept apart from each other ('Склад 1' and 'Склад 2')", () => { const s = rc.createStore();
  serve(s, { site: "Склад 1", to: "p1", at: now - 3 * H }); serve(s, { site: "Склад 2", to: "p1", at: now - 2 * H }); serve(s, { site: "склад  1", to: "p1", at: now - H });
  return !flagged(s, "same_recipient_many_sites"); });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-64 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
