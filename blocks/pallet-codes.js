/* Single-use pallet codes
   Each pallet carries a unique code signed by the supplier (tied to purchase order, contents, weight, destination).
   Rules: scanned once at pickup and once at drop-off. Any other pattern is flagged:
   unknown code, bad supplier signature, drop-off without pickup, second pickup, second drop-off (even with identical
   contents, because a real second pallet has its own code), drop-off at the pickup site, drop-off timed before the
   pickup or faster than any real trip, drop-off anywhere but the signed destination, a phone clock that disagrees
   with the server's, broken seal (at pickup or drop-off), a pickup or drop-off with no site, any scan that isn't a pickup or a drop-off.
   Codes are compared in one form (trimmed, upper case, no spaces, no invisible characters).
   Pure logic, no network: store the registry wherever you like and anchor scan events on the ledger if desired. */
export function createRegistry() { return new Map(); }
/* Invisible characters (zero-width spaces, direction marks, soft hyphens, …) are removed before anything is compared,
   so two codes or two site names that look the same to a person are the same to the check ("Trojan Source", 2021). */
const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}]/gu;
export const normCode = c => String(c || "").normalize("NFKC").replace(INVISIBLE, "").trim().toUpperCase().replace(/\s+/g, "");
/** What the supplier signs for each pallet. */
export const palletPayload = p => JSON.stringify(p.destination != null ? [p.code, p.contents, p.weightKg, p.purchaseOrder, normSite(p.destination)] : [p.code, p.contents, p.weightKg, p.purchaseOrder]);
/** Sites are compared in one form (lower case, single spaces), so "Shelter  A " and "shelter a" are the same place. */
export const normSite = s => String(s || "").normalize("NFKC").replace(INVISIBLE, "").trim().toLowerCase().replace(/\s+/g, " ");
/** Supplier registers a pallet. verify(payload, signature, supplierPublicKey) is REQUIRED: an unsigned or
    wrongly signed pallet is refused, so a delivery partner can't invent its own pallets. */
/* destination: where this pallet must end up. It's part of what the supplier signs, so nobody can change it later, and
   a drop-off anywhere else is flagged (Ethiopia 2023: real food aid, delivered to the wrong places). */
export function registerPallet(reg, { code, supplier, contents, weightKg, purchaseOrder, destination, signature }, { verify, requireDestination = false } = {}) {
  if (typeof verify !== "function") throw new Error("pass { verify }: every pallet must carry the supplier's signature");
  if (requireDestination && !normSite(destination)) throw new Error("this pallet has no destination: every pallet must say where it's going");
  if (!verify(palletPayload({ code, contents, weightKg, purchaseOrder, destination }), signature, supplier)) throw new Error("supplier signature doesn't match this pallet");
  const k = normCode(code);
  if (!k) throw new Error("empty pallet code");
  if (reg.has(k)) throw new Error("duplicate pallet code: " + k);
  reg.set(k, { supplier, contents, weightKg, purchaseOrder, destination: destination != null ? normSite(destination) : null, signature, pickedUp: null, pickupSite: null, droppedAt: null, hold: null });
}
/** event: "pickup" | "drop". Returns { ok, flag, reason }. minTransitMs: the fastest a real trip can be (default 10 min).
    time: when YOUR SERVER received the scan (its own clock). deviceTime: what the driver's phone claimed; if the two
    differ by more than 5 minutes the scan is flagged (a phone clock set ahead can make a 3-minute hop look like a trip). */
/* Outside review (Dec 24): a broken seal used to be flagged and then forgotten. After a broken-seal pickup the drop
   went through as "delivered"; and a broken-seal drop was recorded as THE drop-off, so one bad scan used up the
   pallet's only drop. Now a broken seal puts the pallet on hold: nothing more happens to it until a person decides
   (resolveHold). Times must be real numbers: a time of NaN used to pass every timing check. */
export function scan(reg, code, event, { site, seal = "intact", time = Date.now(), deviceTime = null, minTransitMs = 10 * 60e3 } = {}) {
  const p = reg.get(normCode(code));
  if (!p) return { ok: false, flag: true, reason: "unknown_code" };
  if (!(typeof time === "number" && Number.isFinite(time) && time > 0)) return { ok: false, flag: true, reason: "bad_time" };
  if (!(typeof minTransitMs === "number" && minTransitMs >= 0)) return { ok: false, flag: true, reason: "bad_transit_time" };
  if (p.rejected) return { ok: false, flag: true, reason: "pallet_rejected" };
  if (p.hold) return { ok: false, flag: true, reason: "held_for_review", hold: true, since: p.hold.reason };
  if (deviceTime != null && !(Math.abs(Number(deviceTime) - time) <= 5 * 60e3)) return { ok: false, flag: true, reason: "device_clock_mismatch" };
  if (event !== "pickup" && event !== "drop") return { ok: false, flag: true, reason: "unknown_event" };   // only the two real scans count
  if (event === "pickup") {
    if (p.pickedUp != null) return { ok: false, flag: true, reason: "second_pickup" };
    if (!normSite(site)) return { ok: false, flag: true, reason: "pickup_without_site" };   // otherwise a drop back at the depot can't be caught
    p.pickedUp = time; p.pickupSite = normSite(site);
    if (seal !== "intact") { p.hold = { reason: "seal_broken_at_pickup", site: normSite(site), time }; return { ok: false, flag: true, reason: "seal_broken_at_pickup", hold: true }; }   // tracked, and held until a person decides
    return { ok: true, flag: false, reason: "picked_up", supplier: p.supplier };
  }
  if (p.pickedUp == null) return { ok: false, flag: true, reason: "drop_without_pickup" };
  if (p.droppedAt) return { ok: false, flag: true, reason: "second_dropoff", firstSite: p.droppedAt };
  if (!normSite(site)) return { ok: false, flag: true, reason: "drop_without_site" };
  if (time < p.pickedUp) return { ok: false, flag: true, reason: "drop_before_pickup" };
  if (p.pickupSite && normSite(site) === normSite(p.pickupSite)) return { ok: false, flag: true, reason: "dropped_where_picked_up" };
  if (p.destination && normSite(site) !== p.destination) return { ok: false, flag: true, reason: "wrong_destination", expected: p.destination };
  if (!(time - p.pickedUp >= minTransitMs)) return { ok: false, flag: true, reason: "too_fast" };
  // a broken seal at the drop is held, NOT recorded as the drop-off
  if (seal !== "intact") { p.hold = { reason: "seal_broken", site: normSite(site), time }; return { ok: false, flag: true, reason: "seal_broken", hold: true }; }
  p.droppedAt = normSite(site);
  return { ok: true, flag: false, reason: "delivered" };
}
/** A person's decision on a held pallet. by: who decided (required, kept on the pallet).
    accept: true  → a broken seal at pickup: the trip may go on. A broken seal at the drop: recorded as delivered there.
    accept: false → at pickup: the pallet is rejected for good. At the drop: the hold is lifted and it can be scanned again. */
export function resolveHold(reg, code, { accept, by } = {}) {
  const p = reg.get(normCode(code));
  if (!p || !p.hold) return { ok: false, reason: "this pallet isn't on hold" };
  if (typeof accept !== "boolean" || typeof by !== "string" || !by.trim()) return { ok: false, reason: "a decision needs accept: true or false, and who decided" };
  const h = p.hold; p.hold = null; (p.decisions = p.decisions || []).push({ ...h, accept, by: by.trim() });
  if (h.reason === "seal_broken" && accept) p.droppedAt = h.site;
  if (h.reason === "seal_broken_at_pickup" && !accept) p.rejected = true;
  return { ok: true, reason: accept ? (h.reason === "seal_broken" ? "delivered" : "released") : (h.reason === "seal_broken" ? "drop_cleared" : "rejected") };
}
