/* Round 70: unscrambling contacts and IDs. Real incidents copied:
   - "Hashed" phone numbers reversed by trying every number (the 2021 Facebook 533M phone-number leak; researchers
     showing hashed phone numbers in contact-discovery systems can be brute-forced in hours).
   - A database backup that included the key next to the data it protected.
   - Weak, patterned secrets ("aaaa…") that make every salted ID guessable. "BLOCKED" is good. */
import { createHash } from "crypto";
import * as rc from "../blocks/recipient-codes.js";
import * as card from "../blocks/donor-card.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const phone = "4145550199", sha = x => createHash("sha256").update(x).digest("hex");
const leak = store => JSON.parse(JSON.stringify({ ...store, codes: [...store.codes.values()] }));   // what a database backup would hold

await attack("database leak", "A recipient's phone number given as the contact is stored as-is: a leaked backup lists every phone", async () => {
  const s = rc.createStore(); rc.issueCode(s, "D-1", { to: "+1 (414) 555-0199", site: "Eastside" });
  return JSON.stringify(leak(s)).replace(/\D/g, "").includes(phone); });
await attack("brute force", "Contacts given as a plain SHA-256 of the phone: the attacker tries every number in the area code and matches them", async () => {
  const s = rc.createStore(); rc.issueCode(s, "D-2", { to: sha(phone), site: "Eastside" });
  const stored = new Set(leak(s).codes.map(e => e.to));
  for (let n = 4145550000; n < 4145551000; n++) if (stored.has(sha(String(n))) || stored.has(rc.normContact(sha(String(n))))) return true;   // a real attack tries all 10 billion
  return false; });
await attack("key next to the data", "Saving the store as JSON also saves the secret that protects the codes and contacts", async () => {
  const s = rc.createStore(); return /[0-9a-f]{64}/.test(JSON.stringify(leak(s))); });
await attack("weak secret", "The store's secret is 'aaaa…' (or any easy pattern), so every keyed tag can be recomputed", async () => {
  if (typeof rc.strongSecret !== "function") return true;   // old version: no way to give or check a secret
  rc.createStore({ secret: "a".repeat(64) }); return true; });
await attack("weak secret", "The donor-ID salt is 40 copies of one letter: anyone can rebuild every donor's ID from a name and birth date", async () =>
  typeof (await card.saltedDonorId("x".repeat(40), { legalName: "Ann Lee", birthDate: "1980-01-02", govIdLast4: "1234" })) === "string");

await control("The same contact written two ways still counts as one person (flags still work)", () => {
  const s = rc.createStore(); for (let i = 0; i < 8; i++) rc.issueCode(s, "X" + i, { to: i % 2 ? "+1 414 555 0199" : "+14145550199", site: "Eastside", nowMs: Date.now() - i * 3600e3 });
  return rc.flags(s).some(f => f.reason === "one_contact_many_deliveries"); });
await control("After a restart, the secret passed back in gives the same tags", () => {
  const a = rc.createStore(), b = rc.createStore({ secret: a.secret }); return rc.contactTag(a, "+14145550199") === rc.contactTag(b, "414-555-0199".replace(/-/g, "").replace(/^/, "+1")); });
await control("A random 64-hex secret and a random salt are accepted", async () => {
  rc.createStore({ secret: "8c1f0e7a2d9b4c6e3f5a1b8d0c7e2f9a4b6d1c3e5f7a9b0d2c4e6f8a1b3c5d7e" });
  return typeof (await card.saltedDonorId("Qm7#xT2!vL9@pR4$wZ6^kB8&nC1*hF3e", { legalName: "Ann Lee", birthDate: "1980-01-02", govIdLast4: "1234" })) === "string"; });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-70 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
