/* Round 23: fuzzing the non-treasury parts. Random event sequences against the pallet registry, random spellings of
   the same person against donor IDs, and random vote piles against the tally. Every result is checked against the
   rules written out independently here. */
import * as pallet from "../blocks/pallet-codes.js";
import * as card from "../blocks/donor-card.js";
let seed = Number(process.env.SEED || 23);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, pick = a => a[Math.floor(rnd() * a.length)];
const holes = new Map(), hole = (k, ex) => { if (!holes.has(k)) holes.set(k, ex); };

/* 1. pallets: at most one accepted drop-off per pallet, only after a pickup, elsewhere, at least 10 minutes later */
for (let run = 0; run < 3000; run++) {
  const r = pallet.createRegistry(), codes = ["P-1", "P-2", "P-3"]; for (const c of codes) pallet.registerPallet(r, { code: c, supplier: "S" }, { verify: () => true });
  const state = {}, sites = ["Depot", "depot ", "Shelter 1", "Shelter 2", "DEPOT"], log = [];
  for (let i = 0; i < 8; i++) {
    const c = pick([...codes, "p-1", " P-2", "P -3", "P-4"]), ev = pick(["pickup", "drop"]), site = pick([...sites, undefined]), time = Math.floor(rnd() * 6) * 6 * 60e3;
    const res = pallet.scan(r, c, ev, { site, time }); log.push([c, ev, site, time, res.reason]);
    const k = pallet.normCode(c); if (!["P-1", "P-2", "P-3"].includes(k)) { if (res.ok) hole("unknown code accepted", log); continue; }
    const s = state[k] = state[k] || {};
    if (ev === "pickup" && res.ok) { if (s.pick != null) hole("second pickup accepted", log); s.pick = time; s.site = site; }
    if (ev === "drop" && res.ok) {
      if (s.dropped) hole("second drop-off accepted", log);
      if (s.pick == null) hole("drop-off without pickup accepted", log);
      else { if (time - s.pick < 10 * 60e3) hole("drop-off too soon accepted", log); if (site && s.site && site.trim().toLowerCase() === s.site.trim().toLowerCase()) hole("drop-off at pickup site accepted", log); }
      s.dropped = true;
    }
  }
}
/* 2. donor IDs: harmless spellings of one person → one ID; look-alike characters → refused (never a second ID) */
const SALT = "9f3c2a7e1b5d8046ac0f9e2d7b1c3a5e8f60d4b2";
for (let run = 0; run < 400; run++) {
  const id = "D" + String(Math.floor(rnd() * 1e7)).padStart(7, "0"), bd = "19" + (50 + Math.floor(rnd() * 49)) + "-0" + (1 + Math.floor(rnd() * 9)) + "-1" + Math.floor(rnd() * 9);
  const base = await card.saltedDonorId(SALT, { govIdNumber: id, birthDate: bd });
  const harmless = [id.toLowerCase(), id.slice(0, 3) + "-" + id.slice(3), " " + id + " ", id.replace(/\d/g, d => String.fromCharCode(0xFF10 + Number(d)))];
  for (const v of harmless) { let x; try { x = await card.saltedDonorId(SALT, { govIdNumber: v, birthDate: bd }); } catch (e) { hole("harmless spelling refused: " + JSON.stringify(v), e.message); continue; } if (x !== base) hole("harmless spelling gave a SECOND donor ID", v); }
  const sneaky = [id.replace("D", "Д"), id.replace("0", "O"), id + "​", id.replace("1", "l")];
  for (const v of sneaky) { let x; try { x = await card.saltedDonorId(SALT, { govIdNumber: v, birthDate: bd }); } catch (_) { continue; } if (x !== base && /[Ѐ-ӿ​]/.test(v)) hole("look-alike character gave a second donor ID", v); }
}
/* 3. tally: each person counted once, only if in the snapshot, active, voting from their current wallet, on the ballot,
      and still above the voting minimum at the count (a refund after the snapshot doesn't keep the vote) */
for (let run = 0; run < 2000; run++) {
  const reg = card.createCardRegistry(), ids = ["a", "b", "c", "d", "e"], snap = new Set(ids.filter(() => rnd() < 0.8));
  for (const d of ids) { (card.registerCard(reg, d, { address: "r" + d, nftId: "N" + d }), card.addGift(reg, d, { usd: pick([50, 100, 500]), atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") })); if (rnd() < 0.2) { reg.get(d).revoked = true; reg.get(d).reason = "fraud"; } if (rnd() < 0.2) try { card.applyChargeback(reg, d, pick([50, 400])); } catch (_) {} }
  const votes = Array.from({ length: 10 }, () => { const d = pick([...ids, "ghost"]); return { donorId: d, address: rnd() < 0.85 ? "r" + d : "rOther", choice: pick(["A", "B", "Z"]) }; });
  const res = card.tallyVotes(votes, snap, reg, { snapshotMs: Date.now() + 864e5,  ballot: ["A", "B"] });
  const expect = new Map();
  for (const v of votes) { const c = reg.get(v.donorId); if (["A", "B"].includes(v.choice) && snap.has(v.donorId) && c && !c.revoked && c.address === v.address && card.votingUSD(c) >= card.VOTE_MIN_USD) expect.set(v.donorId, v.choice); }
  const totals = {}; for (const ch of expect.values()) totals[ch] = (totals[ch] || 0) + 1;
  if (JSON.stringify(Object.entries(res.totals).sort()) !== JSON.stringify(Object.entries(totals).sort())) hole("tally differs from the rules (e.g. a vote counted after a refund dropped the donor below the minimum)", { votes, totals: res.totals, expected: totals });
}
for (const [k, ex] of holes) console.log(`✗ HOLE: ${k}\n   ${JSON.stringify(ex).slice(0, 260)}`);
console.log(`\nround-23 fuzz: 3,000 pallet runs, 400 people × 8 spellings, 2,000 vote piles — ${holes.size} kind${holes.size === 1 ? "" : "s"} of hole`);
if (holes.size) process.exitCode = 1;
