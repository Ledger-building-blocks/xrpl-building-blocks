/* Round 39. Real incidents copied:
   - Ronin (Aug 2024): an upgrade left a safety threshold unset/zero, so the bridge accepted withdrawals with no checks.
   - XRPL NFT "free gift" scams: a phishing page asks you to accept an NFT offer that is really a sell offer with a price.
   - Balancer (Nov 2025): rounding in tiny amounts, repeated many times, moved value the rules said couldn't move.
   - Classic XRPL partial-payment trick: a payment that says 1,000 but delivers almost nothing. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as card from "../blocks/donor-card.js";
import * as split from "../blocks/atomic-split.js";
import { makeTreasury, approve } from "./_gate-helpers.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const partner = xrpl.Wallet.generate().address, T = makeTreasury({ recipients: [partner] });
const PCT = p => p / 100 * 1e9 * 1e6;   // treasury holds 1e9 XRP; amounts are drops
const pay = async (drops, limits) => { const a = await approve(T, { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: String(drops) });
  return (await gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0, limits }))).ok; };

/* Ronin Aug 2024: a limit left unset or loosened by a config mistake */
await attack("config", "A service's limits config has perPayout left blank (undefined): a 40% payout goes through", async () => pay(PCT(40), { perPayout: undefined }));
await attack("config", "Limits config typo: perPayout \"0.5\" (a string) or NaN", async () => (await pay(PCT(40), { perPayout: "0.5" })) || (await pay(PCT(40), { perPayout: NaN })));
await attack("config", "Limits config LOOSENED: perPayout 0.9 and per30d 1.0 (one bad deploy on 2 services)", async () => pay(PCT(40), { perPayout: 0.9, per30d: 1 }));
await attack("config", "Disaster votes needed lowered to 1 via config", async () => {
  const a = await approve(T, { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: String(PCT(9)) }, { n: 4, disaster: "FEMA-DR-9999" });
  return (await gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0, disasterVerified: true, limits: { disasterVotes: 1, perPayout: 0.05 } }))).ok && false
    || (await gov.gateCheck(a.x, a.prop, a.votes.slice(0, 4), T.B, T.opts({ postedAtMs: a.t0, disasterVerified: true, limits: { disasterVotes: 1 }, spending: { balances: { XRP: 1e9 }, spent30d: {}, recipients: new Set([partner]) } }))).ok
      && true;   // 9% payout with only 4 votes
});
await attack("config", "Fee cap raised to 100 XRP via config (fee burns the treasury slowly)", async () => {
  const a = await approve(T, { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: "1000000" });
  return (await gov.gateCheck({ ...a.x, Fee: "100000000" }, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0, limits: { maxFeeDrops: 1e8 } }))).ok;
});

/* XRPL NFT scam: fake "accept your donor card" */
const issuer = xrpl.Wallet.generate(), donor = xrpl.Wallet.generate(), scammer = xrpl.Wallet.generate();
const nftId = (iss, taxon = card.TAXON_CARD, seq = 1) => {   // build a real-format NFTokenID: flags, fee, issuer, scrambled taxon, sequence
  const scr = (taxon ^ ((Math.imul(384160001, seq) + 2459) >>> 0)) >>> 0;
  return ("0009" + "0000" + xrpl.decodeAccountID(iss).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "") + scr.toString(16).padStart(8, "0") + seq.toString(16).padStart(8, "0")).toUpperCase(); };
const fakeClient = offer => ({ async request(q) { if (q.command === "ledger_entry") return { result: { node: offer } }; throw new Error("unexpected " + q.command); } });
const offerOf = o => ({ LedgerEntryType: "NFTokenOffer", Flags: 1, Owner: issuer.address, Destination: donor.address, Amount: "0", NFTokenID: nftId(issuer.address), ...o });
const check = o => card.checkCardOffer(fakeClient(offerOf(o)), "AB".repeat(32), { issuer: issuer.address, donor: donor.address }).then(r => r.ok);
await attack("NFT scam", "Phishing page: 'accept your donor card' is a sell offer priced 500 XRP", async () => check({ Amount: "500000000" }));
await attack("NFT scam", "Offer looks free but is priced in a token (500 RLUSD)", async () => check({ Amount: { currency: "USD", issuer: scammer.address, value: "500" } }));
await attack("NFT scam", "Free offer, but from the scammer's account with a look-alike card NFT", async () => check({ Owner: scammer.address, NFTokenID: nftId(scammer.address) }));
await attack("NFT scam", "Official account relays an NFT minted by someone else", async () => check({ NFTokenID: nftId(scammer.address) }));
await attack("NFT scam", "It's a BUY offer (accepting it sells something of yours)", async () => check({ Flags: 0 }));
await attack("NFT scam", "Offer open to anyone / meant for another wallet", async () => (await check({ Destination: undefined })) || (await check({ Destination: scammer.address })));
await attack("NFT scam", "Real card NFT but wrong taxon (receipts can't vote; cards can)", async () => check({ NFTokenID: nftId(issuer.address, 12345) }));

/* Balancer-style rounding */
await attack("rounding", "Tiny gifts round the 7% operations cut UP (0.0715 → ops gets 0.01 = 14%)", async () => {
  const s = split.splitAmounts(0.0715, { reserve: 0.03, ops: 0.07 }); return s.ops / 0.0715 > 0.07 + 1e-9 || s.reserve / 0.0715 > 0.03 + 1e-9;
});
await attack("rounding", "10,000 micro-gifts: total ops+reserve taken exceeds 10% of what was given", async () => {
  let given = 0, took = 0; for (let i = 0; i < 10000; i++) { const g = 0.05 + (i % 50) / 1000; const s = split.splitAmounts(g, { reserve: 0.03, ops: 0.07 }); given += g; took += s.ops + s.reserve; }
  return took > given * 0.10 + 1e-6;
});
/* partial payment gift */
await attack("partial payment", "Batch gift says 1,000 XRP but is a partial payment that delivers 1 drop; program wallet pays the split", async () => {
  const program = xrpl.Wallet.generate().address, ops = xrpl.Wallet.generate().address;
  const b = { Flags: split.TF_ALL_OR_NOTHING, RawTransactions: [ { RawTransaction: { TransactionType: "Payment", Account: scammer.address, Destination: program, Amount: "1000000000", SendMax: "1", Flags: split.TF_INNER_BATCH | 0x00020000 } },
    split.innerPayment(program, ops, "70000000") ] };
  return split.checkBatchForCosign(b, program, { minIn: 1000e6, asset: "1", expected: [{ to: ops, amount: 70e6 }] }).ok;
});

await control("Normal 1% payout passes; tighter limits (perPayout 0.02) are still allowed", async () => (await pay(PCT(1))) && (await pay(PCT(1), { perPayout: 0.02 })) && !(await pay(PCT(3), { perPayout: 0.02 })));
await control("Real free donor card offer from the official issuer passes the check", async () => check({}));
await control("Normal gift split: 100 → 90 / 3 / 7 exactly", async () => { const s = split.splitAmounts(100, { reserve: 0.03, ops: 0.07 }); return s.aid === 90 && s.reserve === 3 && s.ops === 7; });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-39 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
