// SPDX-License-Identifier: Apache-2.0
// Part of XRPL Building Blocks (open tools for transparent organizations on the XRP Ledger). Standalone: copy this one file. No dependencies.
/* Recipient one-time codes (server side)
   The recipient gets a short code (by text or a printed card); the driver must type it before "Deliver" goes through.
   This file is the part that must run on YOUR server, never on the driver's phone:
   - codes come from the system's secure random generator
   - 5 wrong tries locks that delivery's code (a 6-digit code can't be guessed by trying them all)
   - many lockouts from the same driver or device in a day is flagged (guessing spread across many deliveries)
   - each code works once, only for its own delivery, and expires (default 72 hours)
   - the tag written into the on-ledger proof is keyed with a server secret, so nobody can work the code out from it
   - fabricated rosters are flagged (Feeding Our Future, Minnesota, ~$250M: made-up children, impossible meal counts):
     one contact receiving codes for many deliveries, one device (or one site, whatever devices it uses) confirming faster than real handovers allow, a brand-new site
     claiming a big volume, the same
     recipient at several sites in a day, and a site whose daily count suddenly jumps far above its own normal
   `to` is the recipient's contact (phone); the store only ever keeps a keyed tag of it. `site` is where it's handed over.
   The store is a plain object; keep it in your database, and keep its secret somewhere else (see contact privacy below). */
const C = globalThis.crypto;
const secureInt = (lo, hi) => { const r = new Uint32Array(1), span = hi - lo, lim = Math.floor(0x100000000 / span) * span; do C.getRandomValues(r); while (r[0] >= lim); return lo + (r[0] % span); };
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
export const MAX_TRIES = 5, CODE_TTL_MS = 72 * 3600e3, LOCKOUT_FLAG = { perDay: 3 };
/* Sites and contacts are compared in one form: invisible characters removed, case and extra spaces ignored, so one
   pantry can't be split into "different" sites by spelling ("Eastside Pantry", "eastside  pantry", "Eastside\u200B…"). */
const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}]/gu;
export const normSite = x => String(x ?? "").normalize("NFKC").replace(INVISIBLE, "").trim().toLowerCase().replace(/\s+/g, " ");
export const normContact = x => String(x ?? "").normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, "").toLowerCase();
/* ---- contact privacy ----
   A phone number has few possibilities (about 10 billion in the US), so a plain hash of it can be reversed by trying
   them all. The store therefore never keeps a contact as given: it keeps a tag keyed with the store's secret (HMAC),
   and the secret is hidden from JSON.stringify(store), so saving the store as-is doesn't save the key next to the
   data. Keep the secret apart from the database (an environment variable or a key vault) and pass it back with
   createStore({ secret }) after a restart. contactTag(store, phone) gives the same tag, to look up a flagged contact. */
const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
function sha256(msg) {   // small synchronous SHA-256 (Uint8Array in, Uint8Array out), so issueCode can stay synchronous
  const l = msg.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n); m.set(msg); m[l] = 0x80;
  const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8 >>> 0); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]), w = new Uint32Array(64), r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) w[i] = (w[i-16] + (r(w[i-15],7) ^ r(w[i-15],18) ^ (w[i-15] >>> 3)) + w[i-7] + (r(w[i-2],17) ^ r(w[i-2],19) ^ (w[i-2] >>> 10))) >>> 0;
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) { const t1 = (h + (r(e,6) ^ r(e,11) ^ r(e,25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0, t2 = ((r(a,2) ^ r(a,13) ^ r(a,22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0; }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32), ov = new DataView(out.buffer); for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]); return out;
}
function hmac(keyHex, text) {
  let key = Uint8Array.from(keyHex.match(/../g).map(x => parseInt(x, 16))); if (key.length > 64) key = sha256(key);
  const k = new Uint8Array(64); k.set(key); const enc = new TextEncoder().encode(text);
  const ip = new Uint8Array(64 + enc.length), op = new Uint8Array(96);
  for (let i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; } ip.set(enc, 64); op.set(sha256(ip), 64);
  return hex(sha256(op));
}
/** The keyed tag the store keeps for a contact (same normalization as everywhere else). */
export const contactTag = (store, contact) => "ct:" + hmac(store.secret, "contact|" + normContact(contact)).slice(0, 32);
/** A secret must be long AND varied: "aaaa…" or "1234…" is refused. */
export function strongSecret(s) { s = String(s || ""); return /^[0-9a-fA-F]{64,}$/.test(s) && new Set(s.toLowerCase()).size >= 10; }
export function createStore({ secret } = {}) {
  if (secret == null) { const k = new Uint8Array(32); C.getRandomValues(k); secret = hex(k); }
  if (!strongSecret(secret)) throw new Error("the store secret must be at least 64 random hex characters");
  const store = { codes: new Map(), lockouts: [], confirmed: [] };
  Object.defineProperty(store, "secret", { value: secret.toLowerCase(), enumerable: false });   // not written out by JSON.stringify / spread
  return store;
}
/** Make the code for one delivery. Send `code` to the RECIPIENT only (never to the driver). */
/* Outside review (Dec 24): two holes here. A delivery id of 123 and one of "123" were two different keys, so one
   delivery could hold two live codes. And times given as text passed the range checks ("1000" > 0 is true) and were
   then JOINED instead of added (nowMs + ttlMs), putting the expiry thousands of years out. Now the id is one text key,
   and every time must be a real number. */
export const deliveryKey = d => typeof d === "number" ? (Number.isSafeInteger(d) && d >= 0 ? String(d) : "") : typeof d === "string" ? d.normalize("NFKC").replace(INVISIBLE, "").trim() : "";
const realTime = t => typeof t === "number" && Number.isFinite(t) && t > 0;
export function issueCode(store, deliveryId, { nowMs = Date.now(), ttlMs = CODE_TTL_MS, digits = 6, to, site } = {}) {
  deliveryId = deliveryKey(deliveryId);
  if (!deliveryId) throw new Error("issueCode needs the delivery id");
  if (!realTime(nowMs)) throw new Error("the time (nowMs) must be a number");
  to = normContact(to); site = normSite(site);
  if (!to || !site) throw new Error("issueCode needs the recipient's contact and the handover site, so fabricated rosters can be spotted");
  to = contactTag(store, to);   // never keep the contact itself, or an unkeyed hash of it
  if (store.codes.has(deliveryId)) throw new Error("this delivery already has a code");
  if (!(Number.isInteger(digits) && digits >= 6 && digits <= 9)) throw new Error("codes are 6 to 9 digits");
  if (!(typeof ttlMs === "number" && ttlMs > 0 && ttlMs <= CODE_TTL_MS)) throw new Error(`codes expire within ${CODE_TTL_MS / 3600e3} hours`);
  const code = String(secureInt(10 ** (digits - 1), 10 ** digits));
  store.codes.set(deliveryId, { code, expiresMs: nowMs + ttlMs, tries: 0, locked: false, used: false, to: String(to), site: String(site), issuedMs: nowMs });
  return { code, expiresMs: nowMs + ttlMs };
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
/** Driver typed `entered` for `deliveryId`. by: the driver or device id (used to spot guessing across deliveries). */
export function checkCode(store, deliveryId, entered, { nowMs = Date.now(), by = "unknown", site } = {}) {
  deliveryId = deliveryKey(deliveryId);
  const e = store.codes.get(deliveryId);
  if (!e) return { ok: false, reason: "no code for this delivery" };
  // outside review (Dec 24): the check never asked WHERE the handover was happening, so every confirmation was counted
  // at the site the code was issued for, and the site alarms never saw the real place. Pass { site } (where the
  // device is) and a code issued for another site is refused, and recorded for review; it doesn't use up a try.
  if (site !== undefined && normSite(site) !== e.site) { (store.wrongSite = store.wrongSite || []).push({ deliveryId, by, atMs: nowMs, issuedFor: e.site, triedAt: normSite(site) }); if (store.wrongSite.length > 10000) store.wrongSite.shift(); return { ok: false, reason: "this code was issued for a different site" }; }
  if (e.used) return { ok: false, reason: "this code was already used" };
  if (e.locked) return { ok: false, reason: "locked after too many wrong tries: call the office" };
  // written so that a time that isn't a real number, or a stored expiry that isn't one (or lies beyond the longest a
  // code may live), is "expired": NaN compares false with everything, and "nowMs > expiry" used to let it through
  if (!(realTime(nowMs) && realTime(e.expiresMs) && realTime(e.issuedMs) && nowMs <= e.expiresMs && e.expiresMs - e.issuedMs <= CODE_TTL_MS)) return { ok: false, reason: "code expired: issue a new one" };
  const typed = String(entered ?? "").normalize("NFKC").replace(/\s+/g, "");
  if (same(typed, e.code)) { e.used = true; (store.confirmed = store.confirmed || []).push({ deliveryId, by, atMs: nowMs, to: e.to, site: e.site }); return { ok: true, reason: "code matches" }; }
  e.tries++;
  if (e.tries >= MAX_TRIES) { e.locked = true; store.lockouts.push({ deliveryId, by, atMs: nowMs }); return { ok: false, reason: "wrong code: now locked" }; }
  return { ok: false, reason: `wrong code (${MAX_TRIES - e.tries} tries left)` };
}
/** Review list. Lockouts: guessing spread across deliveries. The rest catch made-up recipients (each is "needs review":
    a shelter coordinator may honestly collect for residents, so a person decides):
    - one_contact_many_deliveries: one contact got codes for more than contactWeekMax deliveries in 7 days
    - too_many_confirmations_per_hour: one device confirmed more than perHourMax handovers in an hour
    - same_recipient_many_sites: one contact was served at more than sitesPerDay sites in 24 hours
    - site_volume_spike: a site's last 24 hours are over spikeFactor times its usual day (and over spikeMin)
    - new_site_high_volume: a site with under 3 days of history handled more than newSiteMax in the last 24 hours
    - site_too_many_per_hour: one site confirmed more than sitePerHourMax handovers in an hour, whatever devices it used */
export function flags(store, { nowMs = Date.now(), contactWeekMax = 6, perHourMax = 40, sitesPerDay = 2, spikeFactor = 4, spikeMin = 50, newSiteMax = 50, sitePerHourMax = 40 } = {}) {
  const out = [], recent = store.lockouts.filter(l => nowMs - l.atMs < 86400e3), by = Object.create(null);   // no built-in names: a device called "constructor" can't break this
  for (const l of recent) (by[l.by] = by[l.by] || []).push(l.deliveryId);
  out.push(...Object.entries(by).filter(([, ids]) => ids.length >= LOCKOUT_FLAG.perDay).map(([who, ids]) => ({ reason: "many_lockouts", by: who, count: ids.length, deliveries: ids })));
  const elsewhere = (store.wrongSite || []).filter(x => nowMs - x.atMs < 86400e3);   // codes tried at a site they weren't issued for
  if (elsewhere.length) out.push({ reason: "code_tried_at_wrong_site", count: elsewhere.length, deliveries: [...new Set(elsewhere.map(x => x.deliveryId))] });
  const group = (arr, key) => arr.reduce((m, x) => ((m[key(x)] = m[key(x)] || []).push(x), m), Object.create(null));
  const issued = [...store.codes.entries()].map(([id, e]) => ({ id, ...e })).filter(e => nowMs - e.issuedMs < 7 * 86400e3);
  for (const [to, list] of Object.entries(group(issued, e => e.to))) if (list.length > contactWeekMax)
    out.push({ reason: "one_contact_many_deliveries", to, count: list.length, deliveries: list.map(e => e.id) });
  const conf = store.confirmed || [];
  for (const [dev, list] of Object.entries(group(conf, c => c.by))) { const t = list.map(c => c.atMs).sort((a, b) => a - b);
    for (let i = 0, j = 0; j < t.length; j++) { while (t[j] - t[i] > 3600e3) i++; if (j - i + 1 > perHourMax) { out.push({ reason: "too_many_confirmations_per_hour", by: dev, count: j - i + 1 }); break; } } }
  for (const [to, list] of Object.entries(group(conf, c => c.to))) { const t = [...list].sort((a, b) => a.atMs - b.atMs), inWin = new Map();   // one pass: sites in the sliding 24 hours
    for (let i = 0, j = 0; j < t.length; j++) { inWin.set(t[j].site, (inWin.get(t[j].site) || 0) + 1);
      while (t[j].atMs - t[i].atMs >= 86400e3) { const n = inWin.get(t[i].site) - 1; if (n) inWin.set(t[i].site, n); else inWin.delete(t[i].site); i++; }
      if (inWin.size > sitesPerDay) { out.push({ reason: "same_recipient_many_sites", to, sites: [...inWin.keys()] }); break; } } }
  for (const [site, list] of Object.entries(group(conf, c => c.site))) {
    const last = list.filter(c => nowMs - c.atMs < 86400e3).length, days = Array.from({ length: 14 }, (_, d) => list.filter(c => nowMs - c.atMs >= (d + 1) * 86400e3 && nowMs - c.atMs < (d + 2) * 86400e3).length).filter(n => n > 0).sort((a, b) => a - b);
    const usual = days.length ? days[days.length >> 1] : 0;
    if (last > spikeMin && last > spikeFactor * Math.max(usual, 1) && days.length >= 3) out.push({ reason: "site_volume_spike", site, last24h: last, usualDay: usual });
    if (days.length < 3 && last > newSiteMax) out.push({ reason: "new_site_high_volume", site, last24h: last, daysOfHistory: days.length });   // no normal yet: a cap instead
    const t = list.map(c => c.atMs).sort((a, b) => a - b);   // per site, so changing device ids can't hide the rate
    for (let i = 0, j = 0; j < t.length; j++) { while (t[j] - t[i] > 3600e3) i++; if (j - i + 1 > sitePerHourMax) { out.push({ reason: "site_too_many_per_hour", site, count: j - i + 1 }); break; } }
  }
  return out;
}
/** Tag for the on-ledger proof: shows the code was checked, without revealing it (keyed with the server secret). */
export async function proofTag(store, deliveryId) {
  deliveryId = deliveryKey(deliveryId);
  const e = store.codes.get(deliveryId); if (!e || !e.used) throw new Error("only a code that was entered correctly gets a proof tag");
  const key = await C.subtle.importKey("raw", Uint8Array.from(store.secret.match(/../g).map(h => parseInt(h, 16))), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await C.subtle.sign("HMAC", key, new TextEncoder().encode(deliveryId + "|" + e.code))).slice(0, 32);
}
