/* Round 63: pallet codes, second pass. Real incidents copied:
   - Unicode spoofing (CVE-2021-42574 "Trojan Source", invisible characters in names): text that looks the same to a
     person but isn't the same to a computer, here in site names and printed pallet codes.
   - Ghost deliveries: food aid "delivered" back to the warehouse it came from (WFP/USAID diversion reviews, 2023).
   - Tampering before the trip starts: a seal already cut at pickup. "BLOCKED" is good. */
import * as pal from "../blocks/pallet-codes.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const verify = () => true, H = 3600e3, t0 = Date.now() - 10 * H;
const add = (r, code, extra = {}) => pal.registerPallet(r, { code, supplier: "S", contents: "rice", weightKg: 900, purchaseOrder: "PO-1", signature: "x", ...extra }, { verify });
const trip = (code, pick, drop, extra = {}) => { const r = pal.createRegistry(); add(r, code, extra.reg); pal.scan(r, code, "pickup", { time: t0, ...pick }); return pal.scan(r, code, "drop", { time: t0 + 2 * H, ...drop }); };

await attack("ghost delivery", "Drop-off 'site' is just spaces, so there's no site to compare", async () => trip("G-1", { site: "Depot" }, { site: "   " }).ok);
await attack("ghost delivery", "Pickup scanned with no site, then 'delivered' back at the depot", async () => trip("G-2", {}, { site: "Depot" }).ok);
await attack("invisible text", "Drop-off at the pickup depot, with an invisible zero-width character in the site name", async () =>
  trip("G-3", { site: "Depot" }, { site: "De​pot" }).ok);
await attack("invisible text", "Same, using a right-to-left mark and a soft hyphen instead", async () =>
  trip("G-4", { site: "Depot" }, { site: "‏De­pot" }).ok);
await attack("invisible text", "Two pallet codes that print identically ('P-77' and 'P-​77'): one pallet, two stickers, two deliveries", async () => {
  const r = pal.createRegistry(); add(r, "P-77"); add(r, "P-​77"); return true; });
await attack("scan types", "An 'inspect' scan at a shelter counts as the drop-off", async () => {
  const r = pal.createRegistry(); add(r, "G-5", { destination: "Shelter A" }); pal.scan(r, "G-5", "pickup", { site: "Depot", time: t0 });
  return pal.scan(r, "G-5", "inspect", { site: "Shelter A", time: t0 + 2 * H }).ok; });
await attack("tampering", "Seal already broken at pickup: the trip starts as if nothing happened", async () => {
  const r = pal.createRegistry(); add(r, "G-6"); return pal.scan(r, "G-6", "pickup", { site: "Depot", seal: "broken", time: t0 }).ok; });

await control("Normal trip Depot → Shelter A: delivered", () => trip("OK-1", { site: "Depot" }, { site: "Shelter A" }, { reg: { destination: "shelter a" } }).ok);
await control("Site names in another alphabet still work when they match ('Убежище 3' → 'убежище 3')", () =>
  trip("OK-2", { site: "Склад" }, { site: "убежище  3" }, { reg: { destination: "Убежище 3" } }).ok);
await control("A code with ordinary spaces and lower case still finds its pallet", () => { const r = pal.createRegistry(); add(r, "AB-12"); return pal.scan(r, " ab-12 ", "pickup", { site: "Depot", time: t0 }).ok; });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-63 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
