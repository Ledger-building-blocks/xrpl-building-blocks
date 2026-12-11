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
   `to` is the recipient's contact (phone) as a salted hash, never the number itself; `site` is where it's handed over.
   The store is a plain object; keep it in your database. */
const C = globalThis.crypto;
const secureInt = (lo, hi) => { const r = new Uint32Array(1), span = hi - lo, lim = Math.floor(0x100000000 / span) * span; do C.getRandomValues(r); while (r[0] >= lim); return lo + (r[0] % span); };
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
export const MAX_TRIES = 5, CODE_TTL_MS = 72 * 3600e3, LOCKOUT_FLAG = { perDay: 3 };
/* Sites and contacts are compared in one form: invisible characters removed, case and extra spaces ignored, so one
   pantry can't be split into "different" sites by spelling ("Eastside Pantry", "eastside  pantry", "Eastside\u200B…"). */
const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}]/gu;
export const normSite = x => String(x ?? "").normalize("NFKC").replace(INVISIBLE, "").trim().toLowerCase().replace(/\s+/g, " ");
export const normContact = x => String(x ?? "").normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, "").toLowerCase();
export function createStore() { const k = new Uint8Array(32); C.getRandomValues(k); return { secret: hex(k), codes: new Map(), lockouts: [], confirmed: [] }; }
/** Make the code for one delivery. Send `code` to the RECIPIENT only (never to the driver). */
export function issueCode(store, deliveryId, { nowMs = Date.now(), ttlMs = CODE_TTL_MS, digits = 6, to, site } = {}) {
  if (!deliveryId) throw new Error("issueCode needs the delivery id");
  to = normContact(to); site = normSite(site);
  if (!to || !site) throw new Error("issueCode needs the recipient's contact (salted hash) and the handover site, so fabricated rosters can be spotted");
  if (store.codes.has(deliveryId)) throw new Error("this delivery already has a code");
  if (!(Number.isInteger(digits) && digits >= 6 && digits <= 9)) throw new Error("codes are 6 to 9 digits");
  if (!(ttlMs > 0 && ttlMs <= CODE_TTL_MS)) throw new Error(`codes expire within ${CODE_TTL_MS / 3600e3} hours`);
  const code = String(secureInt(10 ** (digits - 1), 10 ** digits));
  store.codes.set(deliveryId, { code, expiresMs: nowMs + ttlMs, tries: 0, locked: false, used: false, to: String(to), site: String(site), issuedMs: nowMs });
  return { code, expiresMs: nowMs + ttlMs };
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
/** Driver typed `entered` for `deliveryId`. by: the driver or device id (used to spot guessing across deliveries). */
export function checkCode(store, deliveryId, entered, { nowMs = Date.now(), by = "unknown" } = {}) {
  const e = store.codes.get(deliveryId);
  if (!e) return { ok: false, reason: "no code for this delivery" };
  if (e.used) return { ok: false, reason: "this code was already used" };
  if (e.locked) return { ok: false, reason: "locked after too many wrong tries: call the office" };
  if (nowMs > e.expiresMs) return { ok: false, reason: "code expired: issue a new one" };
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
  const e = store.codes.get(deliveryId); if (!e || !e.used) throw new Error("only a code that was entered correctly gets a proof tag");
  const key = await C.subtle.importKey("raw", Uint8Array.from(store.secret.match(/../g).map(h => parseInt(h, 16))), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await C.subtle.sign("HMAC", key, new TextEncoder().encode(deliveryId + "|" + e.code))).slice(0, 32);
}
