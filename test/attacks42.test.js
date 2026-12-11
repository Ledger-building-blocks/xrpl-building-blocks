/* Round 42: delivery fraud. Real incidents copied:
   - Ethiopia 2023: USAID and WFP paused food aid after large-scale diversion: real shipments, delivered somewhere else.
   - One-time-code brute forcing (common in 2FA/OTP account takeovers): try every 6-digit code until one works.
   - Fleet/GPS time spoofing: a driver's phone clock is set so a 3-minute "trip" looks like 2 hours.
   - "Quishing": a sticker over a real QR code. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as pal from "../blocks/pallet-codes.js";
import * as rc from "../blocks/recipient-codes.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const verify = () => true, H = 3600e3, t0 = Date.now() - 10 * H;
const reg = () => pal.createRegistry();
const add = (r, code, extra = {}) => pal.registerPallet(r, { code, supplier: "S", contents: "rice", weightKg: 900, purchaseOrder: "PO-1", signature: "x", ...extra }, { verify });

/* diversion */
await attack("diversion", "Pallet bound for Shelter A is dropped at an unregistered warehouse and still counts as delivered", async () => {
  const r = reg(); add(r, "P-1", { destination: "Shelter A" });
  pal.scan(r, "P-1", "pickup", { site: "Depot", time: t0 }); return pal.scan(r, "P-1", "drop", { site: "Warehouse 9", time: t0 + 2 * H }).ok;
});
await attack("diversion", "Driver spells the destination differently to slip past a check ('shelter  a ')", async () => {
  const r = reg(); add(r, "P-2", { destination: "Shelter A" });
  pal.scan(r, "P-2", "pickup", { site: "Depot", time: t0 }); const x = pal.scan(r, "P-2", "drop", { site: "Warehouse 9 (near shelter a)", time: t0 + 2 * H }); return x.ok;
});
await attack("diversion", "Destination changed after the supplier signed (edit the registry entry)", async () => {
  const r = reg(); let signedPayload; pal.registerPallet(r, { code: "P-3", supplier: "S", contents: "rice", weightKg: 900, purchaseOrder: "PO-1", destination: "Shelter A", signature: "x" }, { verify: p => (signedPayload = p, true) });
  return !String(signedPayload).includes("shelter a");   // got through = the destination isn't covered by the supplier's signature
});
/* clock spoofing */
await attack("clock", "Driver's phone reports the drop 2 hours after pickup; the server received it 3 minutes later", async () => {
  const r = reg(); add(r, "P-4"); pal.scan(r, "P-4", "pickup", { site: "Depot", time: t0, deviceTime: t0 });
  return pal.scan(r, "P-4", "drop", { site: "Shelter A", time: t0 + 3 * 60e3, deviceTime: t0 + 2 * H }).ok;
});
/* quishing */
await attack("quishing", "Sticker swaps Shelter A's pallet label for a code from a different purchase order", async () => {
  const r = reg(); add(r, "P-5", { destination: "Shelter A", purchaseOrder: "PO-1" }); add(r, "P-6", { destination: "Shelter B", purchaseOrder: "PO-2" });
  pal.scan(r, "P-6", "pickup", { site: "Depot", time: t0 }); return pal.scan(r, "P-6", "drop", { site: "Shelter A", time: t0 + 2 * H }).ok;
});
/* recipient one-time codes */
await attack("code", "Driver brute-forces the recipient's 6-digit code (tries all 900,000)", async () => {
  const s = rc.createStore(), { code } = rc.issueCode(s, "DLV-1", { to: "c-" + Math.random(), site: "Site" }); void code;
  for (let c = 100000; c < 1000000; c++) if (rc.checkCode(s, "DLV-1", String(c)).ok) return true; return false;
});
await attack("code", "Driver spreads guesses across many deliveries (5 tries each) and is never flagged", async () => {
  const s = rc.createStore(); for (let i = 0; i < 2000; i++) { rc.issueCode(s, "D" + i, { to: "c-" + Math.random(), site: "Site" }); for (let g = 0; g < 5; g++) rc.checkCode(s, "D" + i, String(100000 + g), { by: "driver-7" }); }
  return !rc.flags(s).some(f => f.reason === "many_lockouts" && f.by === "driver-7");
});
await attack("code", "Code from delivery A reused to confirm delivery B", async () => {
  const s = rc.createStore(), a = rc.issueCode(s, "A", { to: "c-" + Math.random(), site: "Site" }); rc.issueCode(s, "B", { to: "c-" + Math.random(), site: "Site" }); return rc.checkCode(s, "B", a.code).ok;
});
await attack("code", "Same code accepted twice (second fake delivery)", async () => {
  const s = rc.createStore(), a = rc.issueCode(s, "A", { to: "c-" + Math.random(), site: "Site" }); rc.checkCode(s, "A", a.code); return rc.checkCode(s, "A", a.code).ok;
});
await attack("code", "Code used a week after it was issued (stolen from an old text)", async () => {
  const s = rc.createStore(), a = rc.issueCode(s, "A", { nowMs: Date.now() - 7 * 24 * H, to: "c-" + Math.random(), site: "Site" }); return rc.checkCode(s, "A", a.code).ok;
});
await attack("code", "Anyone reading the ledger proof's code tag works the code out offline (tries all 900,000)", async () => {
  const { createHash } = await import("node:crypto");
  const s = rc.createStore(), a = rc.issueCode(s, "A", { to: "c-" + Math.random(), site: "Site" }); rc.checkCode(s, "A", a.code); const tag = await rc.proofTag(s, "A");
  for (let c = 100000; c < 1000000; c++) { const h = createHash("sha256").update("A|" + c).digest("hex").slice(0, 32); if (h === tag) return true; }
  return false;   // the published tag is keyed with the server's secret, so plain hashing can't match it
});
await attack("code", "Driver asks the system for a proof tag without ever entering the right code", async () => {
  const s = rc.createStore(); rc.issueCode(s, "A", { to: "c-" + Math.random(), site: "Site" }); return !!(await rc.proofTag(s, "A"));
});
await control("Honest trip: pickup, 2-hour drive with matching clocks, drop at the right shelter", async () => {
  const r = reg(); add(r, "P-9", { destination: "Shelter A" }); pal.scan(r, "P-9", "pickup", { site: "Depot", time: t0, deviceTime: t0 + 20e3 });
  return pal.scan(r, "P-9", "drop", { site: " shelter a ", time: t0 + 2 * H, deviceTime: t0 + 2 * H - 30e3 }).ok; });
await control("Recipient reads the code; the driver types it once (even with a typo first) and it works", async () => {
  const s = rc.createStore(), a = rc.issueCode(s, "A", { to: "c-" + Math.random(), site: "Site" }); rc.checkCode(s, "A", "000000"); return rc.checkCode(s, "A", " " + a.code + " ").ok; });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-42 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
