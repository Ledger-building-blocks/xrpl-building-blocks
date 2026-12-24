/* Round 84: the first outside review by a second AI (Dec 24, 2026), recipient codes and pallet codes.
   What got through:
   - Times given as TEXT passed the range checks ("1000" > 0 is true) and were then joined instead of added, so a code's
     expiry landed thousands of years out and the 72-hour limit quietly stopped applying. Every test before this one
     passed numbers, so nothing reached it. The review also found that the 72-hour limit could be deleted outright
     and no test noticed.
   - Delivery 123 and delivery "123" were two different keys: one delivery, two live codes.
   - A broken seal was flagged and then forgotten: after a broken-seal pickup the drop went through as "delivered", and
     a broken-seal drop was recorded as the pallet's one drop-off.
   - The device-clock check (a headline defence) had no test at all.
   Each attack must be refused FOR ITS OWN REASON. "BLOCKED" is good. */
import * as rc from "../blocks/recipient-codes.js";
import * as pc from "../blocks/pallet-codes.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "GOT THROUGH"; console.log("   crashed: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const H = 3600e3, DAY = 24 * H, T0 = Date.parse("2026-12-01T12:00:00Z");
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const store = () => rc.createStore(), who = { to: "+1 555 0100", site: "Shelter A" };
const issue = (s, id = "D-1", o = {}) => rc.issueCode(s, id, { nowMs: T0, ...who, ...o });

/* ---------- a code's lifetime ---------- */
for (const [label, ttl] of [['the text "1000"', "1000"], ['the text "3600000"', "3600000"], ["a list", [1000]], ["true", true], ["an object that turns into 1000", { valueOf: () => 1000 }]])
  await attack("expiry", `Lifetime given as ${label}: it passes the range check, then is joined to the time instead of added`, async () => !throws(() => issue(store(), "D-1", { ttlMs: ttl }), /codes expire within 72 hours/));
for (const [label, now] of [["text", String(T0)], ["NaN", NaN], ["Infinity", Infinity], ["null", null], ["zero", 0], ["negative", -5], ["a date object", new Date(T0)]])
  await attack("expiry", `The issuing time given as ${label}`, async () => !throws(() => issue(store(), "D-1", { nowMs: now }), /the time \(nowMs\) must be a number/));
await attack("expiry", "A code issued for 30 days", async () => !throws(() => issue(store(), "D-1", { ttlMs: 30 * DAY }), /codes expire within 72 hours/));
await attack("expiry", "A code issued for 72 hours and one millisecond", async () => !throws(() => issue(store(), "D-1", { ttlMs: 72 * H + 1 }), /codes expire within 72 hours/));
for (const [label, ttl] of [["zero", 0], ["negative", -1], ["NaN", NaN], ["Infinity", Infinity]])
  await attack("expiry", `A lifetime of ${label}`, async () => !throws(() => issue(store(), "D-1", { ttlMs: ttl }), /codes expire within 72 hours/));
await attack("expiry", "The right code, typed one millisecond after it expired", async () => { const s = store(), c = issue(s); const r = rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 72 * H + 1 }); return !(r.ok === false && /code expired/.test(r.reason)); });
await attack("expiry", "The right code, typed 30 days later", async () => { const s = store(), c = issue(s); const r = rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 30 * DAY }); return !(r.ok === false && /code expired/.test(r.reason)); });
for (const [label, now] of [["NaN", NaN], ["text", "soon"], ["null", null], ["Infinity", Infinity], ["zero", 0]])
  await attack("expiry", `The right code, with the checking time given as ${label} (NaN is never "after" anything)`, async () => { const s = store(), c = issue(s); const r = rc.checkCode(s, "D-1", c.code, { nowMs: now }); return !(r.ok === false && /code expired/.test(r.reason)); });
await attack("expiry", "A stored code whose expiry was edited to the year 5000", async () => { const s = store(), c = issue(s); s.codes.get("D-1").expiresMs = Date.parse("5000-01-01"); const r = rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 30 * DAY }); return !(r.ok === false && /code expired/.test(r.reason)); });
await attack("expiry", "A stored code whose expiry is text", async () => { const s = store(), c = issue(s); s.codes.get("D-1").expiresMs = String(T0) + "259200000"; const r = rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 30 * DAY }); return !(r.ok === false && /code expired/.test(r.reason)); });
await control("A code is good for exactly 72 hours, to the millisecond", async () => { const s = store(), c = issue(s); return c.expiresMs === T0 + 72 * H && rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 72 * H }).ok === true; });
await control("A shorter lifetime (2 hours) is honoured", async () => { const s = store(), c = issue(s, "D-1", { ttlMs: 2 * H }); return rc.checkCode(s, "D-1", "000000", { nowMs: T0 + 3 * H }).reason.startsWith("code expired") && c.expiresMs === T0 + 2 * H; });

/* ---------- one delivery, one code ---------- */
await attack("one code", 'Delivery 123 and delivery "123" each get a live code', async () => { const s = store(); issue(s, 123); return !throws(() => issue(s, "123"), /already has a code/); });
await attack("one code", 'Delivery "123" and delivery 123, the other way round', async () => { const s = store(); issue(s, "123"); return !throws(() => issue(s, 123), /already has a code/); });
await attack("one code", 'Delivery "D-1" and "D-1 " (a trailing space)', async () => { const s = store(); issue(s, "D-1"); return !throws(() => issue(s, "D-1 "), /already has a code/); });
await attack("one code", "Delivery D-1 written with a full-width letter, or with an invisible character inside", async () => { const s = store(); issue(s, "D-1"); return !(throws(() => issue(s, "Ｄ-1"), /already has a code/) && throws(() => issue(s, "D\u200B-1"), /already has a code/)); });
await attack("one code", "A second code for a delivery that already has one", async () => { const s = store(); issue(s); return !throws(() => issue(s), /already has a code/); });
for (const [label, id] of [["missing", null], ["an empty string", ""], ["spaces only", "   "], ["an object", { id: 1 }], ["a list", ["D-1"]], ["NaN", NaN], ["1.5", 1.5], ["negative", -1], ["true", true]])
  await attack("one code", `A delivery id that is ${label}`, async () => !throws(() => issue(store(), id), /needs the delivery id/));
await control('A code issued for delivery 123 is checked with "123" and the other way round', async () => { const s = store(), c = issue(s, 123), s2 = store(), c2 = issue(s2, "77"); return rc.checkCode(s, "123", c.code, { nowMs: T0 + H }).ok === true && rc.checkCode(s2, 77, c2.code, { nowMs: T0 + H }).ok === true; });
await control("The confirmed handover's proof tag is the same whichever form the id was given in", async () => { const s = store(), c = issue(s, 123); rc.checkCode(s, 123, c.code, { nowMs: T0 + H }); return (await rc.proofTag(s, 123)) === (await rc.proofTag(s, "123")); });

/* ---------- entering a code ---------- */
await attack("entering", "The right code a second time", async () => { const s = store(), c = issue(s); rc.checkCode(s, "D-1", c.code, { nowMs: T0 + H }); const r = rc.checkCode(s, "D-1", c.code, { nowMs: T0 + H }); return !(r.ok === false && /already used/.test(r.reason)); });
await attack("entering", "Five wrong guesses, then the right code", async () => { const s = store(), c = issue(s); for (let i = 0; i < 5; i++) rc.checkCode(s, "D-1", "000000", { nowMs: T0 + H, by: "dev" }); const r = rc.checkCode(s, "D-1", c.code, { nowMs: T0 + H }); return !(r.ok === false && /locked after too many wrong tries/.test(r.reason) && s.lockouts.length === 1); });
await attack("entering", "A code for a delivery that never had one", async () => { const r = rc.checkCode(store(), "D-9", "123456", { nowMs: T0 }); return !(r.ok === false && /no code for this delivery/.test(r.reason)); });
await attack("entering", "A code one digit short, or with a digit added", async () => { const s = store(), c = issue(s); return !(rc.checkCode(s, "D-1", c.code.slice(0, 5), { nowMs: T0 + H }).ok === false && rc.checkCode(s, "D-1", c.code + "0", { nowMs: T0 + H }).ok === false); });
await attack("entering", "A proof tag asked for a code nobody entered", async () => { const s = store(); issue(s); try { await rc.proofTag(s, "D-1"); return true; } catch (e) { return !/only a code that was entered correctly/.test(e.message); } });
for (const [label, d] of [["5 digits", 5], ["10 digits", 10], ["text", "6"], ["6.5", 6.5]])
  await attack("issuing", `A code of ${label}`, async () => !throws(() => issue(store(), "D-1", { digits: d }), /codes are 6 to 9 digits/));
await attack("issuing", "A code with no recipient contact", async () => !throws(() => issue(store(), "D-1", { to: "" }), /needs the recipient's contact and the handover site/));
await attack("issuing", "A code with no handover site", async () => !throws(() => issue(store(), "D-1", { site: " " }), /needs the recipient's contact and the handover site/));
await attack("issuing", "A store with a weak secret", async () => !throws(() => rc.createStore({ secret: "ab".repeat(32) }), /at least 64 random hex characters/));
await attack("issuing", "The recipient's contact is kept in the store in the clear", async () => { const s = store(); issue(s); return JSON.stringify([...s.codes.values()]).includes("5550100") || !/^ct:[0-9a-f]{32}$/.test(s.codes.get("D-1").to); });
await control("The right code, typed with spaces, is accepted once and recorded", async () => { const s = store(), c = issue(s); const r = rc.checkCode(s, "D-1", c.code.slice(0, 3) + " " + c.code.slice(3), { nowMs: T0 + H, by: "dev-7" }); return r.ok === true && s.confirmed.length === 1 && s.confirmed[0].by === "dev-7"; });

/* ---------- pallets ---------- */
const verify = (payload, sig, supplier) => sig === "signed:" + supplier + ":" + payload;
const reg = (dest = "Shelter A") => { const r = new Map(), p = { code: "PAL-1", supplier: "SUP", contents: "water", weightKg: 500, purchaseOrder: "PO-1", destination: dest };
  pc.registerPallet(r, { ...p, signature: "signed:SUP:" + pc.palletPayload(p) }, { verify }); return r; };
const pick = (r, o = {}) => pc.scan(r, "PAL-1", "pickup", { site: "Depot", time: T0, ...o });
const drop = (r, o = {}) => pc.scan(r, "PAL-1", "drop", { site: "Shelter A", time: T0 + H, ...o });
const is = (v, reason) => v.ok === false && v.flag === true && v.reason === reason;
await attack("broken seal", "Seal broken at pickup: the flag is raised, then the drop goes through as delivered", async () => { const r = reg(); pick(r, { seal: "broken" }); return !is(drop(r), "held_for_review"); });
await attack("broken seal", "Seal broken at pickup: the hold was only in the answer, not kept on the pallet", async () => { const r = reg(); const v = pick(r, { seal: "broken" }); return !(is(v, "seal_broken_at_pickup") && v.hold === true && r.get("PAL-1").hold && r.get("PAL-1").hold.reason === "seal_broken_at_pickup"); });
await attack("broken seal", "Seal broken at the drop: that scan is recorded as the pallet's one drop-off", async () => { const r = reg(); pick(r); const v = drop(r, { seal: "broken" }); return !(is(v, "seal_broken") && v.hold === true && r.get("PAL-1").droppedAt === null); });
await attack("broken seal", "Seal broken at the drop: scanned again as intact a minute later, it counts as delivered with nobody having looked", async () => { const r = reg(); pick(r); drop(r, { seal: "broken" }); return !is(drop(r, { time: T0 + H + 60e3 }), "held_for_review"); });
await attack("broken seal", "A hold lifted with no decision, or by nobody", async () => { const r = reg(); pick(r, { seal: "broken" });
  return !(pc.resolveHold(r, "PAL-1", { by: "office" }).ok === false && pc.resolveHold(r, "PAL-1", { accept: true }).ok === false && pc.resolveHold(r, "PAL-1", { accept: "yes", by: "office" }).ok === false && pc.resolveHold(r, "PAL-1", { accept: true, by: "  " }).ok === false && is(drop(r), "held_for_review")); });
await attack("broken seal", "A pallet rejected at pickup is delivered anyway", async () => { const r = reg(); pick(r, { seal: "broken" }); pc.resolveHold(r, "PAL-1", { accept: false, by: "office" }); return !(is(drop(r), "pallet_rejected") && is(pick(r), "pallet_rejected")); });
await attack("broken seal", "A hold 'resolved' on a pallet that isn't on hold", async () => { const r = reg(); pick(r); return pc.resolveHold(r, "PAL-1", { accept: true, by: "office" }).ok !== false || pc.resolveHold(r, "NOPE", { accept: true, by: "office" }).ok !== false; });
for (const [label, seal] of [["missing", null], ["the text 'ok'", "ok"], ["true", true], ["'INTACT' in capitals", "INTACT"]])
  await attack("broken seal", `A seal state given as ${label} is taken for intact`, async () => { const r = reg(); return !is(pick(r, { seal }), "seal_broken_at_pickup"); });
await control("A person accepts a broken seal at pickup: the trip goes on and the decision is kept", async () => { const r = reg(); pick(r, { seal: "broken" }); const d = pc.resolveHold(r, "PAL-1", { accept: true, by: "office" }); const v = drop(r);
  return d.ok === true && d.reason === "released" && v.ok === true && v.reason === "delivered" && r.get("PAL-1").decisions[0].by === "office"; });
await control("A person accepts a broken seal at the drop: recorded as delivered there, and a second drop is refused", async () => { const r = reg(); pick(r); drop(r, { seal: "broken" }); const d = pc.resolveHold(r, "PAL-1", { accept: true, by: "office" });
  return d.reason === "delivered" && r.get("PAL-1").droppedAt === "shelter a" && is(drop(r, { time: T0 + 2 * H }), "second_dropoff"); });
await control("A person clears a broken-seal drop (a mistaken scan): the pallet can still be dropped properly", async () => { const r = reg(); pick(r); drop(r, { seal: "broken" }); pc.resolveHold(r, "PAL-1", { accept: false, by: "office" }); const v = drop(r, { time: T0 + 2 * H }); return v.ok === true && v.reason === "delivered"; });

await attack("device clock", "The driver's phone clock is set 3 hours ahead, so a 3-minute hop looks like a trip", async () => { const r = reg(); pick(r); return !is(drop(r, { time: T0 + 3 * 60e3, deviceTime: T0 + 3 * H }), "device_clock_mismatch"); });
await attack("device clock", "A phone clock 6 minutes behind", async () => !is(pick(reg(), { deviceTime: T0 - 6 * 60e3 }), "device_clock_mismatch"));
for (const [label, dt] of [["NaN", NaN], ["text", "noon"], ["an object", {}]])
  await attack("device clock", `A phone time given as ${label}`, async () => !is(pick(reg(), { deviceTime: dt }), "device_clock_mismatch"));
await control("A phone clock 4 minutes off is accepted", async () => pick(reg(), { deviceTime: T0 + 4 * 60e3 }).ok === true);
for (const [label, t] of [["NaN", NaN], ["text", String(T0)], ["null", null], ["Infinity", Infinity], ["zero", 0]])
  await attack("times", `A pickup time of ${label} (NaN passes every timing check after it)`, async () => !is(pick(reg(), { time: t }), "bad_time"));
await attack("times", "A drop time of NaN on a real pickup", async () => { const r = reg(); pick(r); return !is(drop(r, { time: NaN }), "bad_time"); });
for (const [label, m] of [["NaN", NaN], ["text", "600000"], ["negative", -1]])
  await attack("times", `The shortest allowed trip given as ${label}`, async () => { const r = reg(); pick(r); return !is(drop(r, { time: T0 + 1000, minTransitMs: m }), "bad_transit_time"); });

await attack("scans", "A drop three minutes after pickup", async () => { const r = reg(); pick(r); return !is(drop(r, { time: T0 + 3 * 60e3 }), "too_fast"); });
await attack("scans", "A drop timed before the pickup", async () => { const r = reg(); pick(r); return !is(drop(r, { time: T0 - H }), "drop_before_pickup"); });
await attack("scans", "A drop with no pickup", async () => !is(drop(reg()), "drop_without_pickup"));
await attack("scans", "A second pickup", async () => { const r = reg(); pick(r); return !is(pick(r, { time: T0 + H }), "second_pickup"); });
await attack("scans", "A second drop-off", async () => { const r = reg(); pick(r); drop(r); const v = drop(r, { time: T0 + 2 * H }); return !(is(v, "second_dropoff") && v.firstSite === "shelter a"); });
await attack("scans", "Dropped back where it was picked up (written a little differently)", async () => { const r = reg(null); pick(r); return !is(drop(r, { site: " DEPOT " }), "dropped_where_picked_up"); });
await attack("scans", "Dropped at a different site than the supplier signed", async () => { const r = reg(); pick(r); const v = drop(r, { site: "Warehouse 9" }); return !(is(v, "wrong_destination") && v.expected === "shelter a"); });
await attack("scans", "A pickup with no site", async () => !is(pick(reg(), { site: "" }), "pickup_without_site"));
await attack("scans", "A drop with no site", async () => { const r = reg(); pick(r); return !is(drop(r, { site: "  " }), "drop_without_site"); });
await attack("scans", "A code nobody registered", async () => !is(pc.scan(reg(), "PAL-999", "pickup", { site: "Depot", time: T0 }), "unknown_code"));
await attack("scans", "An event that is neither pickup nor drop", async () => !is(pc.scan(reg(), "PAL-1", "transfer", { site: "Depot", time: T0 }), "unknown_event"));
const P = { code: "PAL-2", supplier: "SUP", contents: "water", weightKg: 500, purchaseOrder: "PO-1", destination: "Shelter A" };
await attack("registering", "A pallet with no signature check", async () => !throws(() => pc.registerPallet(new Map(), { ...P, signature: "x" }), /every pallet must carry the supplier's signature/));
await attack("registering", "A pallet signed for a different destination", async () => !throws(() => pc.registerPallet(new Map(), { ...P, signature: "signed:SUP:" + pc.palletPayload({ ...P, destination: "Warehouse 9" }) }, { verify }), /signature doesn't match/));
await attack("registering", "A pallet signed for a different weight", async () => !throws(() => pc.registerPallet(new Map(), { ...P, signature: "signed:SUP:" + pc.palletPayload({ ...P, weightKg: 50 }) }, { verify }), /signature doesn't match/));
await attack("registering", "The same pallet code twice (in different letter case)", async () => { const r = reg(); const q = { ...P, code: "pal-1" }; return !throws(() => pc.registerPallet(r, { ...q, signature: "signed:SUP:" + pc.palletPayload(q) }, { verify }), /duplicate pallet code/); });
await attack("registering", "An empty pallet code", async () => { const q = { ...P, code: " " }; return !throws(() => pc.registerPallet(new Map(), { ...q, signature: "signed:SUP:" + pc.palletPayload(q) }, { verify }), /empty pallet code/); });
await attack("registering", "A pallet with no destination where one is required", async () => { const q = { ...P, destination: undefined }; return !throws(() => pc.registerPallet(new Map(), { ...q, signature: "signed:SUP:" + pc.palletPayload(q) }, { verify, requireDestination: true }), /has no destination/); });
await control("A signed pallet is picked up, carried for an hour and delivered where the supplier said", async () => { const r = reg(), a = pick(r), b = drop(r); return a.ok === true && a.supplier === "SUP" && b.ok === true && b.reason === "delivered" && r.get("PAL-1").droppedAt === "shelter a"; });

/* ---------- second part (Dec 25): where the handover really happens ---------- */
await attack("site", "A code issued for Shelter A is typed in at a device that says it is at Depot B, and is accepted", async () => { const s = store(), c = issue(s); return rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 60e3, site: "Depot B" }).ok; });
await attack("site", "The wrong-site try leaves no trace for review", async () => { const s = store(), c = issue(s); rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 60e3, site: "Depot B" });
  return !rc.flags(s, { nowMs: T0 + 120e3 }).some(f => f.reason === "code_tried_at_wrong_site" && f.deliveries.includes("D-1")); });
await attack("site", "Five wrong-site tries lock the real recipient out of their own code", async () => { const s = store(), c = issue(s); for (let i = 0; i < 6; i++) rc.checkCode(s, "D-1", "000000", { nowMs: T0 + 60e3, site: "Depot B" });
  return !rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 120e3, site: "Shelter A" }).ok; });
await control("The same site written differently (capitals, extra spaces, an invisible character) is the same site", async () => { const s = store(), c = issue(s); return rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 60e3, site: " shelter  A\u200B" }).ok; });
await control("Callers that don't say where the device is work as before", async () => { const s = store(), c = issue(s); return rc.checkCode(s, "D-1", c.code, { nowMs: T0 + 60e3 }).ok && !rc.flags(s, { nowMs: T0 + 120e3 }).some(f => f.reason === "code_tried_at_wrong_site"); });

const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-84 code attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
process.exit(t || b ? 1 : 0);
