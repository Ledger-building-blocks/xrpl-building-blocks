/* Round 55: random-input stress test (fuzzing) of the code added in rounds 38-54. Thousands of random inputs; every
   result is checked against a rule written separately here (an "invariant"). Any input that breaks one is a hole. */
import * as xrpl from "xrpl";
import * as rc from "../blocks/recipient-codes.js";
import * as pal from "../blocks/pallet-codes.js";
import * as card from "../blocks/donor-card.js";
import * as pod from "../blocks/proof-of-delivery.js";
import * as split from "../blocks/atomic-split.js";
import * as po from "../blocks/price-oracle.js";
let seed = Number(process.env.SEED || 55); const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = a => a[Math.floor(R() * a.length)], int = (a, b) => a + Math.floor(R() * (b - a + 1));
const broken = []; const check = (area, cond, what) => { if (!cond && broken.filter(b => b.area === area).length < 3) broken.push({ area, what }); };
const N = Number(process.env.N || 3000);

/* 1. recipient codes: random issue/check sequences */
for (let run = 0; run < 200; run++) {
  const s = rc.createStore(), t0 = Date.now() - 10 * 86400e3, ids = ["A", "B", "C"], codes = {}, model = {};
  for (const id of ids) { const at = t0 + int(0, 5) * 86400e3; codes[id] = rc.issueCode(s, id, { nowMs: at, to: "c" + id, site: "S" }).code; model[id] = { tries: 0, used: false, exp: at + rc.CODE_TTL_MS }; }
  for (let k = 0; k < 30; k++) {
    const id = pick([...ids, "Z"]), now = t0 + int(0, 9) * 86400e3, right = R() < 0.3, typed = right && codes[id] ? pick([codes[id], " " + codes[id] + " ", codes[id].split("").join(" ")]) : String(int(100000, 999999));
    const r = rc.checkCode(s, id, typed, { nowMs: now, by: "d" }), m = model[id];
    if (!m) { check("codes", !r.ok, "unknown delivery accepted"); continue; }
    const shouldOk = !m.used && m.tries < rc.MAX_TRIES && now <= m.exp && typed.replace(/\s+/g, "") === codes[id];
    check("codes", r.ok === shouldOk, `delivery ${id}: ok=${r.ok}, expected ${shouldOk} (tries ${m.tries}, used ${m.used})`);
    if (m.used || m.tries >= rc.MAX_TRIES || now > m.exp) continue;
    if (r.ok) m.used = true; else m.tries++;
  }
  check("codes", s.confirmed.length === Object.values(model).filter(m => m.used).length, "confirmation log out of step with what was accepted");
}

/* 2. pallets: random scan sequences against an independent model */
for (let run = 0; run < 300; run++) {
  const reg = pal.createRegistry(), dest = pick([null, "Shelter A", "Shelter B"]), t0 = Date.now() - 86400e3;
  pal.registerPallet(reg, { code: "P1", supplier: "S", contents: "rice", weightKg: 1, purchaseOrder: "PO", destination: dest, signature: "s" }, { verify: () => true });
  let picked = null, dropped = false;
  for (let k = 0; k < 6; k++) {
    const ev = pick(["pickup", "drop"]), site = pick(["Depot", "Shelter A", "shelter  a", "Shelter B", ""]), time = t0 + int(0, 300) * 60e3, seal = pick(["intact", "intact", "broken"]);
    const dt = pick([null, time, time + int(-20, 20) * 60e3]);
    const r = pal.scan(reg, pick(["P1", "p1", " P1 "]), ev, { site, seal, time, deviceTime: dt });
    const norm = x => x.trim().toLowerCase().replace(/\s+/g, " ");
    if (r.ok && ev === "drop") {
      check("pallets", !!picked, "drop accepted without a pickup");
      check("pallets", !dropped, "second drop accepted");
      check("pallets", seal === "intact", "drop with a broken seal accepted");
      check("pallets", !!site.trim(), "drop with no site accepted");
      check("pallets", !picked || time - picked.time >= 10 * 60e3, "drop faster than the minimum trip accepted");
      check("pallets", !picked || norm(site) !== norm(picked.site), "drop at the pickup site accepted");
      check("pallets", !dest || norm(site) === norm(dest), `drop at ${site} accepted for a pallet bound for ${dest}`);
      check("pallets", dt == null || Math.abs(dt - time) <= 5 * 60e3, "drop with a phone clock far off accepted");
      dropped = true;
    }
    if (r.ok && ev === "pickup") { check("pallets", !picked, "second pickup accepted"); check("pallets", dt == null || Math.abs(dt - time) <= 5 * 60e3, "pickup with a phone clock far off accepted"); check("pallets", !!site.trim() && seal === "intact", "pickup with no site or a broken seal accepted"); picked = { site, time }; }
    if (!r.ok && ev === "pickup" && r.reason === "seal_broken_at_pickup") { check("pallets", !picked && !!site.trim(), "broken-seal pickup recorded twice or without a site"); picked = { site, time }; }   // recorded but held (round 63)
  }
}

/* 3. card offers: random changes to a valid offer, judged by an independent rule */
const iss = xrpl.Wallet.generate().address, donor = xrpl.Wallet.generate().address, other = xrpl.Wallet.generate().address;
const idFor = (who, taxon, seq) => { const scr = (taxon ^ ((Math.imul(384160001, seq) + 2459) >>> 0)) >>> 0; return ("0009" + "0000" + xrpl.decodeAccountID(who).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "") + scr.toString(16).padStart(8, "0") + seq.toString(16).padStart(8, "0")).toUpperCase(); };
for (let i = 0; i < N / 3; i++) {
  const nftBy = pick([iss, iss, other]), taxon = pick([card.TAXON_CARD, card.TAXON_RECEIPT, 7001, 12345]), seq = int(0, 2 ** 31);
  const o = { LedgerEntryType: pick(["NFTokenOffer", "NFTokenOffer", "Check"]), Flags: pick([1, 1, 0, 3]), Owner: pick([iss, iss, other]), Destination: pick([donor, donor, other, undefined]),
    Amount: pick(["0", "0", "1", "500000000", { currency: "USD", issuer: other, value: "0" }]), NFTokenID: pick([idFor(nftBy, taxon, seq), idFor(nftBy, taxon, seq), "XYZ"]) };
  const r = await card.checkCardOffer({ async request() { return { result: { node: o } }; } }, "AB".repeat(32), { issuer: iss, donor });
  const good = o.LedgerEntryType === "NFTokenOffer" && (o.Flags & 1) && o.Amount === "0" && o.Owner === iss && o.Destination === donor && o.NFTokenID !== "XYZ" && nftBy === iss && [card.TAXON_CARD, card.TAXON_RECEIPT].includes(taxon);
  check("card offers", r.ok === !!good, `offer ${JSON.stringify({ ...o, NFTokenID: o.NFTokenID.slice(0, 12) })}: ok=${r.ok}, expected ${!!good}`);
}

/* 4. photo fingerprints: distance rules */
for (let i = 0; i < N; i++) {
  const g = Array.from({ length: 64 }, () => int(0, 255)), f = pod.photoFingerprint(g), f2 = pod.photoFingerprint(Array.from({ length: 64 }, () => int(0, 255)));
  const mir = pod.photoFingerprint(g.map((_, k) => g[Math.floor(k / 8) * 8 + 7 - (k % 8)]));
  const d = pod.fingerprintDistance(f, f2);
  check("fingerprints", pod.fingerprintDistance(f, f) === 0 && pod.fingerprintDistance(f, mir) === 0, "a photo or its mirror image isn't distance 0 from itself");
  check("fingerprints", d === pod.fingerprintDistance(f2, f) && d >= 0 && d <= 64, "distance not symmetric or out of range");
  const dotted = parseInt(f.slice(0, 8), 16).toString(16) + "." + parseInt(f.slice(8), 16).toString(16);
  check("fingerprints", pod.fingerprintDistance(dotted, f) === 0, "the page's high.low form doesn't match its own fingerprint");
}

/* 5. gift splits: never more than the stated shares, never negative, adds up */
for (let i = 0; i < N; i++) {
  const total = pick([R() * 10, R() * 1e6, int(1, 100), 0.01, 0.0715]), sh = { reserve: pick([0.03, 0.05, R() * 0.2]), ops: pick([0.07, 0.03, R() * 0.2]) };
  let s; try { s = split.splitAmounts(total, sh); } catch (_) { continue; }
  check("splits", s.reserve >= 0 && s.ops >= 0 && s.aid >= 0, `negative part for ${total}`);
  check("splits", s.reserve <= total * sh.reserve + 1e-9 && s.ops <= total * sh.ops + 1e-9, `a cut rounded UP for ${total} (${JSON.stringify(s)})`);
  check("splits", Math.abs(s.aid + s.reserve + s.ops - total) < 1e-6, `parts don't add up for ${total}`);
}

/* 6. live prices: never a NaN, negative or wrong-issuer value */
const feeds = [1, 2, 3].map(() => xrpl.Wallet.generate().address), RLH = "524C555344000000000000000000000000000000", RLI = xrpl.Wallet.generate().address;
for (let i = 0; i < 300; i++) {
  const p = pick([0.5, 2, 0, -1, 1e-9]), m = p * pick([1, 1.02, 1.2, 0, 1e9]);
  const c = { async request(q) { if (q.command === "ledger_entry") return { result: { node: { LastUpdateTime: Math.floor(Date.now() / 1000) - pick([30, 30, 9999]), PriceDataSeries: [{ PriceData: { BaseAsset: "XRP", QuoteAsset: "USD", AssetPrice: Math.max(0, Math.round(p * 1e6)).toString(16), Scale: 6 } }] } } };
    if (q.command === "amm_info") return { result: { amm: { amount: "1000000000000", amount2: { currency: RLH, issuer: RLI, value: String(1e6 * m) } } } }; throw new Error("x"); } };
  const v = po.liveValuer(c, { oracles: feeds.map(account => ({ account })), approvedProviders: feeds, stables: [RLH + "." + RLI], markets: { XRP: { asset: { currency: "XRP" }, asset2: { currency: RLH, issuer: RLI } } } });
  const amt = pick(["1000000", "0", "-5", "1e3", { currency: RLH, issuer: RLI, value: pick(["5", "-1", "NaN", "1e400"]) }, { currency: RLH, issuer: xrpl.Wallet.generate().address, value: "5" }]);
  let out; try { out = await v(amt); } catch (_) { continue; }
  check("prices", Number.isFinite(out) && out >= 0, `value ${out} for ${JSON.stringify(amt)}`);
  check("prices", !(typeof amt === "object" && amt.issuer !== RLI), "a look-alike stablecoin was valued");
  if (typeof amt === "string" && out > 0) check("prices", Math.abs(m - p) <= 0.05 * p, `XRP valued while feeds (${p}) and market (${m}) disagree`);
}

for (const b of broken) console.log(`✗ GOT THROUGH  [${b.area}] ${b.what}`);
console.log(`\nround 55 fuzz: ${broken.length ? broken.length + " broken rule(s)" : "every rule held"} (seed ${process.env.SEED || 55})`);
if (broken.length) process.exitCode = 1;
