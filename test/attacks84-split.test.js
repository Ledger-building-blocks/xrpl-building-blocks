/* Round 84: the first outside review by a second AI (Dec 24, 2026), gift splits and token conversion.
   What got through: the co-signer's check compared amounts with "<", and an amount that isn't a number (text, missing,
   1e999) compares false with everything, so the "gift too small" test never fired and the program wallet agreed to pay
   out against no valid gift. A negative "gift" cancelled a real one. A total of 1e999 split into { NaN, Infinity }.
   A NaN minimum in the rules switched the gift requirement off. The ledger refuses malformed amounts, so no money
   moved, but the co-signer's whole job is to say no before it signs.
   The review's mutation sweep then found that this add-on's own tests didn't notice when most single checks were
   switched off (the gift minimum among them), and that the conversion block had no test here at all.
   This class is old: Wormhole (Feb 2022) and Nomad (Aug 2022) both accepted "proof" that was never really checked.
   Each attack must be refused FOR ITS OWN REASON. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as split from "../blocks/atomic-split.js";
import * as dex from "../blocks/dex-convert.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "GOT THROUGH"; console.log("   crashed: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address, donor = W(), program = W(), reserve = W(), ops = W(), thief = W();
const P = (from, to, amount, extra = {}) => split.innerPayment(from, to, amount, null, extra);
const XRP = "1", USD = { currency: "USD", issuer: W() }, usd = v => ({ ...USD, value: String(v) });
const rules = (x = {}) => ({ minIn: 1000e6, asset: XRP, expected: [{ to: reserve, amount: 30e6 }, { to: ops, amount: 70e6 }], ...x });
const batch = (inners, Flags = split.TF_ALL_OR_NOTHING) => ({ Flags, RawTransactions: inners });
const honest = (gift = "1000000000") => [P(donor, program, gift), P(program, reserve, "30000000"), P(program, ops, "70000000")];
const check = (inners, r = rules(), flags) => split.checkBatchForCosign(batch(inners, flags), program, r);
// refused, and for this reason
const no = (v, re) => v.ok === false && v.reasons.some(x => re.test(x));
const giftBad = /amount that isn't a plain number above zero/, tooSmall = /the gift into the co-signer is .* less than the required/;

/* ---------- the gift isn't a real amount ---------- */
for (const [label, a] of [["text", "abc"], ["missing", undefined], ["1e999", "1e999"], ["an empty string", ""], ["a negative number", "-1000000000"], ["zero", "0"], ["a decimal number of drops", "1000000000.5"], ["hex", "0x3B9ACA00"], ["a number instead of text", 1000000000], ["null", null], ["a list", ["1000000000"]]])
  await attack("no real gift", `Gift amount given as ${label}: the co-signer agrees to pay out`, async () => !(check([P(donor, program, a), ...honest().slice(1)]).ok === false));
await attack("no real gift", "No gift in the Batch at all", async () => !no(check(honest().slice(1)), tooSmall));
await attack("no real gift", "A real gift of 1000 with a second 'gift' of minus 950 riding along", async () =>
  !no(check([P(donor, program, "1000000000"), P(thief, program, "-950000000"), ...honest().slice(1)]), giftBad));
await attack("no real gift", "A token gift whose value is text", async () =>
  !no(check([P(donor, program, { ...USD, value: "lots" }), P(program, reserve, usd(30)), P(program, ops, usd(70))], rules({ minIn: 1000, asset: USD, expected: [{ to: reserve, amount: 30 }, { to: ops, amount: 70 }] })), giftBad));
await attack("no real gift", "A token gift whose value is 1e999", async () =>
  !no(check([P(donor, program, { ...USD, value: "1e999" }), P(program, reserve, usd(30)), P(program, ops, usd(70))], rules({ minIn: 1000, asset: USD, expected: [{ to: reserve, amount: 30 }, { to: ops, amount: 70 }] })), giftBad));
await attack("no real gift", "A gift one drop short of the minimum", async () => !no(check(honest("999999999")), tooSmall));
await attack("no real gift", "The gift is paid in a different asset than the rules name", async () => !no(check([P(donor, program, usd(1000)), ...honest().slice(1)]), /rides along|less than the required/));
await attack("no real gift", "The gift goes to someone other than the co-signer", async () => !no(check([P(donor, thief, "1000000000"), ...honest().slice(1)]), /rides along in the batch/));
await attack("no real gift", "The gift is a partial payment (it can deliver far less than it says)", async () => !no(check([P(donor, program, "1000000000", { Flags: split.TF_INNER_BATCH | 0x00020000 }), ...honest().slice(1)]), /rides along in the batch/));
await attack("no real gift", "The gift carries a SendMax in another asset", async () => !no(check([P(donor, program, "1000000000", { SendMax: usd(1) }), ...honest().slice(1)]), /rides along in the batch/));

/* ---------- the rules themselves ---------- */
for (const [label, m] of [["NaN", NaN], ["zero", 0], ["negative", -5], ["Infinity", Infinity], ["text", "plenty"], ["true", true], ["a list", [1000e6]]])
  await attack("rules", `A minimum gift of ${label} switches the gift requirement off`, async () => !no(check(honest().slice(1), rules({ minIn: m })), /minIn\) must be a plain number above zero/));
await attack("rules", "No minimum gift stated", async () => !no(check(honest(), rules({ minIn: undefined })), /must state the incoming gift/));
await attack("rules", "No asset stated", async () => !no(check(honest(), rules({ asset: undefined })), /must state the incoming gift/));
await attack("rules", "No expected payouts stated", async () => !no(check(honest(), rules({ expected: undefined })), /must state the incoming gift/));
for (const [label, e] of [["NaN", NaN], ["negative", -30e6], ["zero", 0], ["Infinity", Infinity], ["missing", undefined]])
  await attack("rules", `An expected payout of ${label}`, async () => !no(check(honest(), rules({ expected: [{ to: reserve, amount: e }, { to: ops, amount: 70e6 }] })), /every expected payout needs an address and a plain amount/));
await attack("rules", "An expected payout with no address", async () => !no(check(honest(), rules({ expected: [{ amount: 30e6 }, { to: ops, amount: 70e6 }] })), /every expected payout needs an address/));
await attack("rules", "No rules at all", async () => !no(split.checkBatchForCosign(batch(honest()), program, null), /must state the incoming gift/));

/* ---------- what the co-signer is asked to send ---------- */
await attack("payouts", "A third payout to a thief added next to the real two", async () => !no(check([...honest(), P(program, thief, "5000000")]), /unexpected payout: 5000000 to /));
await attack("payouts", "One payout redirected to a thief", async () => !no(check([honest()[0], P(program, thief, "30000000"), honest()[2]]), /unexpected payout/));
await attack("payouts", "One payout one drop larger than the rules say", async () => !no(check([honest()[0], P(program, reserve, "30000001"), honest()[2]]), /unexpected payout/));
await attack("payouts", "The same expected payout sent twice", async () => !no(check([...honest(), P(program, reserve, "30000000")]), /unexpected payout/));
await attack("payouts", "A payout left out (the program keeps a cut it owes)", async () => !no(check(honest().slice(0, 2)), /missing expected payout/));
await attack("payouts", "A payout whose amount is text", async () => !no(check([honest()[0], P(program, reserve, "thirty"), honest()[2]]), /payout to .* has an amount that isn't a plain number/));
await attack("payouts", "A payout in a different asset", async () => !no(check([honest()[0], P(program, reserve, usd(30)), honest()[2]]), /payment in a different asset than the gift/));
await attack("payouts", "A payout with a SendMax (it can spend more than it delivers)", async () => !no(check([honest()[0], P(program, reserve, "30000000", { SendMax: "90000000" }), honest()[2]]), /extra payment fields/));
await attack("payouts", "A payout with a destination tag (at a hosted address it picks whose balance is credited)", async () => !no(check([honest()[0], P(program, reserve, "30000000", { DestinationTag: 0 }), honest()[2]]), /extra payment fields/));
await attack("payouts", "A payout marked as a partial payment", async () => !no(check([honest()[0], P(program, reserve, "30000000", { Flags: split.TF_INNER_BATCH | 0x00020000 }), honest()[2]]), /payment flags other than the batch flag/));
await attack("payouts", "A trust line set from the co-signer hidden among the payouts", async () => !no(check([...honest(), { RawTransaction: { TransactionType: "TrustSet", Account: program, LimitAmount: usd(1e9), Flags: split.TF_INNER_BATCH } }]), /TrustSet from the co-signer isn't allowed/));
await attack("payouts", "A key change for the co-signer hidden among the payouts", async () => !no(check([...honest(), { RawTransaction: { TransactionType: "SetRegularKey", Account: program, RegularKey: thief, Flags: split.TF_INNER_BATCH } }]), /SetRegularKey from the co-signer isn't allowed/));
await attack("payouts", "An extra transaction from a third account riding along", async () => !no(check([...honest(), { RawTransaction: { TransactionType: "OfferCreate", Account: thief, TakerGets: "1", TakerPays: usd(1), Flags: split.TF_INNER_BATCH } }]), /OfferCreate from .* rides along/));
await attack("payouts", "An MPT payout checked against a different MPT", async () => { const A = { mpt_issuance_id: "00".repeat(24) }, B = { mpt_issuance_id: "11".repeat(24) };
  return !no(check([P(donor, program, { ...A, value: "1000" }), P(program, reserve, { ...B, value: "30" }), P(program, ops, { ...A, value: "70" })], rules({ minIn: 1000, asset: A, expected: [{ to: reserve, amount: 30 }, { to: ops, amount: 70 }] })), /payment in a different asset/); });

/* ---------- the Batch itself ---------- */
for (const [label, f] of [["'only one must succeed'", 0x00020000], ["'until one fails'", 0x00040000], ["'independent'", 0x00080000], ["no mode", 0], ["all-or-nothing AND independent", 0x00090000], ["text", "65536"]])
  await attack("batch mode", `The Batch runs in ${label} mode: the payouts can go out without the gift`, async () => !no(check(honest(), rules(), f), /must be all-or-nothing/));
await attack("batch mode", "A Batch with no transactions", async () => !no(check([]), /carries no transactions/));
await attack("batch mode", "An entry that isn't a transaction", async () => !no(check([...honest(), {}]), /isn't a transaction/));
await attack("batch mode", "No Batch", async () => !no(split.checkBatchForCosign(null, program, rules()), /carries no transactions/));
await control("The honest Batch (gift of 1000, 30 to reserve, 70 to operations) is accepted", async () => { const v = check(honest()); return v.ok === true && v.reasons.length === 0; });
await control("A larger gift than the minimum is accepted", async () => check(honest("5000000000")).ok === true);
await control("Two donors together reaching the minimum are accepted", async () => check([P(donor, program, "600000000"), P(W(), program, "400000000"), ...honest().slice(1)]).ok === true);
await control("The same split in a token is accepted", async () => check([P(donor, program, usd(1000)), P(program, reserve, usd(30)), P(program, ops, usd(70))], rules({ minIn: 1000, asset: USD, expected: [{ to: reserve, amount: 30 }, { to: ops, amount: 70 }] })).ok === true);
await control("Rules written as plain text numbers are read the same", async () => check(honest(), rules({ minIn: "1000000000", expected: [{ to: reserve, amount: "30000000" }, { to: ops, amount: "70000000" }] })).ok === true);

/* ---------- submitBatch asks the co-signer's rules before anyone signs ---------- */
const pw = xrpl.Wallet.generate(), dw = xrpl.Wallet.generate();
const dead = { autofill: async () => { throw new Error("reached the network"); } };
const sb = async (inners, r) => { try { await split.submitBatch(dead, dw, inners, [pw], r); return "sent"; } catch (e) { return e.message; } };
const mine = () => [P(dw.address, pw.address, "1000000000"), P(pw.address, reserve, "30000000"), P(pw.address, ops, "70000000")];
await attack("submit", "A co-signer with no rules is asked to sign", async () => !/no co-sign rules for/.test(await sb(mine(), null)));
await attack("submit", "Rules are given for some other account, not for this co-signer", async () => !/no co-sign rules for/.test(await sb(mine(), { [thief]: rules() })));
await attack("submit", "A thief's payout is added and the co-signer is asked to sign", async () => !/^co-signer refused: .*unexpected payout/.test(await sb([...mine(), P(pw.address, thief, "5000000")], { [pw.address]: rules() })));
await attack("submit", "The gift is text and the co-signer is asked to sign", async () => !/^co-signer refused: .*isn't a plain number above zero/.test(await sb([P(dw.address, pw.address, "abc"), ...mine().slice(1)], { [pw.address]: rules() })));
await control("With honest rules the co-signer agrees, and only then is the network asked", async () => (await sb(mine(), { [pw.address]: rules() })) === "reached the network");

/* ---------- working out the split ---------- */
const bad = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
for (const [label, t] of [["1e999 (Infinity)", 1e999], ["NaN", NaN], ["zero", 0], ["negative", -100], ["text", "100"], ["missing", undefined]])
  await attack("split", `A total of ${label}`, async () => !bad(() => split.splitAmounts(t, { reserve: 0.03, ops: 0.07 }), /total to split must be a plain number above zero/));
for (const [label, sh] of [["a negative reserve share", { reserve: -0.5, ops: 0.07 }], ["shares adding up to 110%", { reserve: 0.6, ops: 0.5 }], ["a share of NaN", { reserve: NaN, ops: 0.07 }], ["a share given as text", { reserve: "0.03", ops: 0.07 }], ["a share of Infinity", { reserve: Infinity, ops: 0 }], ["no shares", undefined]])
  await attack("split", `A split with ${label}`, async () => !bad(() => split.splitAmounts(100, sh), /split shares must be 0 or more and add up to at most 100%/));
await attack("split", "Rounding: 10,000 tiny gifts of 0.33 never give reserve or operations a cent more than their share of the whole", async () => {
  let r = 0, o = 0, a = 0; for (let i = 0; i < 10000; i++) { const s = split.splitAmounts(0.33, { reserve: 0.03, ops: 0.07 }); r += s.reserve; o += s.ops; a += s.aid; }
  return !(r <= 3300 * 0.03 + 1e-6 && o <= 3300 * 0.07 + 1e-6 && Math.abs(r + o + a - 3300) < 1e-4); });
await attack("split", "Rounding: the three parts of one split add up to more than the gift", async () => {
  for (const t of [0.01, 0.07, 1.005, 33.335, 99.99, 1234.565, 1e9 + 0.01]) { const s = split.splitAmounts(t, { reserve: 0.03, ops: 0.07 }); if (s.reserve + s.ops + s.aid > t + 1e-6 || s.aid < 0 || s.reserve > t * 0.03 + 1e-9 || s.ops > t * 0.07 + 1e-9) return true; } return false; });
await control("100 splits into 3 reserve, 7 operations, 90 aid", async () => { const s = split.splitAmounts(100, { reserve: 0.03, ops: 0.07 }); return s.reserve === 3 && s.ops === 7 && s.aid === 90; });
await control("A split with nothing held back gives everything to aid", async () => { const s = split.splitAmounts(50, { reserve: 0, ops: 0 }); return s.reserve === 0 && s.ops === 0 && s.aid === 50; });

/* ---------- converting XRP to a token on the way ---------- */
const dWallet = xrpl.Wallet.generate(), charity = W();
function market({ offers = [], fee = "12", result = null } = {}) { const sent = [];
  return { sent, autofill: async tx => ({ Fee: fee, Sequence: 3, LastLedgerSequence: 500, ...tx }),
    submitAndWait: async blob => { sent.push(xrpl.decode(blob)); return result || { result: { hash: xrpl.hashes.hashSignedTx(blob), validated: true, meta: { TransactionResult: "tesSUCCESS", delivered_amount: usd(10) } } }; },
    request: async q => { if (q.command === "book_offers") return { result: { offers } }; throw new Error("not mocked " + q.command); } }; }
const offer = (tok, xrp) => ({ TakerGets: usd(tok), TakerPays: String(Math.round(xrp * 1e6)) });
const buy = async (c, o = {}) => { try { await dex.payXrpReceiveToken(c, dWallet, { destination: charity, amountOut: usd(10), maxXrp: 5.05, quotedXrp: 5, ...o }); return "sent"; } catch (e) { return e.message; } };
await attack("convert", "No quoted price given: the donor's spending cap is whatever was typed", async () => { const c = market(); return !(/give quotedXrp/.test(await buy(c, { quotedXrp: undefined, maxXrp: 500 })) && c.sent.length === 0); });
await attack("convert", "A cap of twice the quoted price (someone trading just ahead takes the difference)", async () => { const c = market(); return !(/more than 2% above the quoted 5/.test(await buy(c, { maxXrp: 10 })) && c.sent.length === 0); });
await attack("convert", "A cap just over the allowed 2%", async () => { const c = market(); return !(/more than 2% above/.test(await buy(c, { maxXrp: 5.11 })) && c.sent.length === 0); });
await attack("convert", "Slippage of 90% asked for", async () => { const c = market(); return !(/maxSlippage must be between 0 and 20%/.test(await buy(c, { maxSlippage: 0.9, maxXrp: 9 })) && c.sent.length === 0); });
for (const [label, sl] of [["negative", -1], ["NaN", NaN], ["text", "0.5"]])
  await attack("convert", `Slippage given as ${label}`, async () => { const c = market(); return !(/maxSlippage must be between/.test(await buy(c, { maxSlippage: sl })) && c.sent.length === 0); });
for (const [label, q] of [["zero", 0], ["NaN", NaN], ["negative", -5], ["Infinity", Infinity], ["text", "5"]])
  await attack("convert", `A quoted price of ${label}`, async () => { const c = market(); return !(/give quotedXrp/.test(await buy(c, { quotedXrp: q })) && c.sent.length === 0); });
for (const [label, m] of [["NaN", NaN], ["zero", 0], ["negative", -1], ["Infinity", Infinity], ["text", "5"]])
  await attack("convert", `A spending cap of ${label}`, async () => { const c = market(); return !(/maxXrp must be a positive number/.test(await buy(c, { maxXrp: m })) && c.sent.length === 0); });
for (const [label, a] of [["1e999", usd("1e999")], ["text", usd("ten")], ["zero", usd(0)], ["negative", usd(-10)], ["a number instead of text", { ...USD, value: 10 }], ["XRP instead of a token", "10000000"], ["a token with no issuer", { currency: "USD", value: "10" }]])
  await attack("convert", `An amount to deliver given as ${label}`, async () => { const c = market(); return !(/amountOut must be a token amount/.test(await buy(c, { amountOut: a })) && c.sent.length === 0); });
await attack("convert", "No destination", async () => { const c = market(); return !(/no destination/.test(await buy(c, { destination: "" })) && c.sent.length === 0); });
await attack("convert", "The server asks for a 500 XRP fee", async () => { const c = market({ fee: "500000000" }); return !(/above the 500000-drop limit/.test(await buy(c)) && c.sent.length === 0); });
await attack("convert", "The server asks for a fee of -100", async () => { const c = market({ fee: "-100" }); return !(/above the 500000-drop limit/.test(await buy(c)) && c.sent.length === 0); });
await attack("convert", "The payment failed on the ledger and is reported as done", async () => { const c = market({ result: { result: { hash: "A".repeat(64), validated: true, meta: { TransactionResult: "tecPATH_PARTIAL" } } } }); return !/tecPATH_PARTIAL/.test(await buy(c)); });
await attack("convert", "The server answers before the payment is in a validated ledger", async () => { const c = market({ result: { result: { hash: "A".repeat(64), validated: false, meta: { TransactionResult: "tesSUCCESS" } } } }); return !/no validated result yet/.test(await buy(c)); });
await attack("convert", "Opting out of the price cap also drops the donor's own spending cap from the payment", async () => { const c = market(); await buy(c, { acceptAnyPrice: true, quotedXrp: undefined, maxXrp: 7 }); return !(c.sent.length === 1 && c.sent[0].SendMax === "7000000"); });
await control("A purchase within 2% of the quote is sent, capped by SendMax, delivering exactly the token asked for", async () => { const c = market(); const r = await buy(c);
  const t = c.sent[0]; return r === "sent" && t.SendMax === "5050000" && t.Amount.value === "10" && t.Amount.issuer === USD.issuer && t.Destination === charity && !(t.Flags & 0x00020000); });
await attack("price", "An offer whose size reads as Infinity prices the whole amount at nothing", async () => (await dex.costFor(market({ offers: [{ TakerGets: { ...USD, value: "1e999" }, TakerPays: "1" }] }), usd(10))) !== null);
await attack("price", "An offer with a negative price lowers the quote", async () => (await dex.costFor(market({ offers: [{ TakerGets: usd(5), TakerPays: "-9000000" }, offer(10, 5)] }), usd(10))) !== 5);
await attack("price", "A book too thin to fill the order still gives a price", async () => (await dex.costFor(market({ offers: [offer(4, 2)] }), usd(10))) !== null);
await attack("price", "An unfunded offer is counted at its full size", async () => (await dex.costFor(market({ offers: [{ ...offer(10, 1), taker_gets_funded: usd(0), taker_pays_funded: "0" }, offer(10, 5)] }), usd(10))) !== 5);
await attack("price", "A price asked for an amount of 1e999", async () => (await dex.costFor(market({ offers: [offer(10, 5)] }), usd("1e999"))) !== null);
await attack("price", "A quote asked for a cap of NaN", async () => { try { await dex.quote(market({ offers: [offer(10, 5)] }), { token: USD, maxXrp: NaN }); return true; } catch (e) { return !/maxXrp must be a positive number/.test(e.message); } });
await control("Two offers are walked best first: 10 tokens cost 4 + 3 = 7 XRP", async () => (await dex.costFor(market({ offers: [offer(5, 3 - 1 + 2), offer(10, 6)] }), usd(10))) === 7);
await control("A quote says how much 5 XRP buys and whether the book could fill it", async () => { const q = await dex.quote(market({ offers: [offer(10, 5)] }), { token: USD, maxXrp: 5 }), thin = await dex.quote(market({ offers: [offer(4, 2)] }), { token: USD, maxXrp: 5 });
  return Math.abs(q.tokenOut - 10) < 1e-9 && q.filled === true && Math.abs(thin.tokenOut - 4) < 1e-9 && thin.filled === false; });

/* ---------- sending: what counts as done, and when it is safe to fall back to plain payments ---------- */
const fast = async fn => { const realT = globalThis.setTimeout; globalThis.setTimeout = (f, ms) => realT(f, Math.min(ms || 0, 1)); try { return await fn(); } finally { globalThis.setTimeout = realT; } };
const src = xrpl.Wallet.generate(), rel = xrpl.Wallet.generate();
/* batch: what the server does with the Batch; plainFee / plainResult: what it does with the plain payments after */
function net({ batch, inner = null, plainFee = "12", plainResult = null } = {}) { const plainSent = []; let seq = 20;
  return { plainSent,
    autofill: async t => ({ Fee: t.TransactionType === "Batch" ? "40" : plainFee, Sequence: seq++, LastLedgerSequence: 900, ...t }),
    submitAndWait: async blob => { const d = xrpl.decode(blob);
      if (d.TransactionType === "Batch") { const r = await batch(d, blob); return r; }
      plainSent.push(d); return plainResult ? plainResult(d, blob) : { result: { hash: xrpl.hashes.hashSignedTx(blob), validated: true, meta: { TransactionResult: "tesSUCCESS" } } }; },
    request: async q => { if (q.command === "tx" && inner) return inner(q.transaction); if (q.command === "ledger") return { result: { validated: true, ledger_index: 100 } }; throw new Error("txnNotFound"); } }; }
const gift = c => fast(() => split.settleGift(c, { source: src, program: rel, reserveAddr: reserve, opsAddr: ops, amount: 1000, shares: { reserve: 0.03, ops: 0.07 }, makeAmount: v => String(Math.round(v * 1e6)) }));
const unsupported = async () => { throw new Error("notSupported"); };
const okBatch = async (d, blob) => ({ result: { hash: xrpl.hashes.hashSignedTx(blob), validated: true, meta: { TransactionResult: "tesSUCCESS" } } });
const tried = async c => { try { const r = await gift(c); return { r }; } catch (e) { return { e }; } };
await control("On a network without batches, the gift and its two shares go out as three plain payments", async () => { const c = net({ batch: unsupported }), { r } = await tried(c);
  return !!r && r.batched === false && c.plainSent.length === 3 && c.plainSent[0].Destination === rel.address && c.plainSent[1].Amount === "30000000" && c.plainSent[2].Amount === "70000000" && c.plainSent.every(t => t.Flags === undefined || !(t.Flags & 0x40000000)); });
await attack("fallback", "An ordinary network error on the Batch is treated like 'batches not supported': the payments are sent again one by one", async () => {
  const c = net({ batch: async () => { throw new Error("socket hang up"); } }), { e } = await tried(c); return !(e && e.unknownOutcome === true && c.plainSent.length === 0); });
await attack("fallback", "The Batch succeeded, but its inner payments can't be found yet: reported as done", async () => { const c = net({ batch: okBatch }), { e } = await tried(c);
  return !(e && /inner payments not confirmed yet/.test(e.message) && c.plainSent.length === 0); });
await attack("fallback", "The Batch landed with one inner payment applied and two not: the payments are sent again", async () => { let n = 0;
  const c = net({ batch: okBatch, inner: async () => ({ result: { validated: true, meta: { TransactionResult: n++ === 0 ? "tesSUCCESS" : "tecUNFUNDED_PAYMENT" } } }) }), { e } = await tried(c);
  return !(e && /partly applied .*do NOT retry/.test(e.message) && !e.fallbackSafe && c.plainSent.length === 0); });
await control("A Batch where nothing applied is safe to send as plain payments", async () => {
  const c = net({ batch: okBatch, inner: async () => ({ result: { validated: true, meta: { TransactionResult: "tecUNFUNDED_PAYMENT" } } }) }), { r } = await tried(c); return !!r && r.batched === false && c.plainSent.length === 3; });
await control("A Batch whose three inner payments all applied is done, and nothing is sent twice", async () => {
  const c = net({ batch: okBatch, inner: async () => ({ result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } }) }), { r } = await tried(c); return !!r && r.batched === true && c.plainSent.length === 0; });
for (const [label, f] of [["500 XRP", "500000000"], ["-100", "-100"], ["1e3", "1e3"]])
  await attack("fallback", `Plain-payment fallback: the server asks for a fee of ${label}`, async () => { const c = net({ batch: unsupported, plainFee: f }), { e } = await tried(c);
    return !(e && /above the 500000-drop limit/.test(e.message) && c.plainSent.length === 0); });
await attack("fallback", "Plain-payment fallback: the gift is answered from a ledger that isn't validated, and the shares are paid out anyway", async () => {
  const c = net({ batch: unsupported, plainResult: (d, blob) => ({ result: { hash: xrpl.hashes.hashSignedTx(blob), validated: false, meta: { TransactionResult: "tesSUCCESS" } } }) }), { e } = await tried(c);
  return !(e && e.unknownOutcome === true && /no validated result yet/.test(e.message) && c.plainSent.length === 1); });
await attack("fallback", "Plain-payment fallback: the gift FAILED on the ledger, and the shares are paid out anyway", async () => {
  const c = net({ batch: unsupported, plainResult: (d, blob) => ({ result: { hash: xrpl.hashes.hashSignedTx(blob), validated: true, meta: { TransactionResult: "tecUNFUNDED_PAYMENT" } } }) }), { e } = await tried(c);
  return !(e && /tecUNFUNDED_PAYMENT/.test(e.message) && c.plainSent.length === 1); });
await attack("price", "A quote counts an offer whose size reads as Infinity", async () => { const q = await dex.quote(market({ offers: [{ TakerGets: { ...USD, value: "1e999" }, TakerPays: "1000000" }, offer(10, 5)] }), { token: USD, maxXrp: 5 }); return !(Math.abs(q.tokenOut - 10) < 1e-9); });

const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-84 split attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
process.exit(t || b ? 1 : 0);
