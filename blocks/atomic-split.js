/* Atomic gift split (Batch, XLS-56)
   A gift and its whole split (e.g. 90% aid / 3% reserve / 7% operations) settle as ONE all-or-nothing Batch:
   either every payment lands or none do, so the split is provable rather than promised.
   Multi-account: the donor (or on-ramp) signs the outer Batch; the program wallet co-signs via BatchSigners.
   Falls back to separate payments only when the network refuses Batch before applying anything. */
// SPDX-License-Identifier: Apache-2.0
// Part of XRPL Building Blocks (open tools for transparent organizations on the XRP Ledger). Standalone: copy this one file.
// Needs: npm install xrpl   (tested with xrpl 5.4.0). Works in Node 18+ and modern browsers.
import * as xrpl from "xrpl";

/** Most a transaction may pay in fees (0.5 XRP); normal fees are about 0.00001 XRP. */
export const MAX_FEE_DROPS = 500000;
/* An error from a submit is only a claim about what happened. Before anyone retries a payment, the validated ledger is
   asked about this exact transaction. Found there: that result is the answer, whatever the error said (the xrpl
   library reports "LastLedgerSequence passed" without looking the transaction up, and it can have landed in the very
   last ledger it was allowed in). Not found, and a validated ledger is already past its last ledger: it can never
   apply (e.notApplied). Anything else is unknown,
   and says so with the hash to look up. */
async function afterError(client, hash, lastLedger, e) {
  const look = async () => { try { const t = await client.request({ command: "tx", transaction: hash });
    if (t && t.result && t.result.validated === true && t.result.meta && typeof t.result.meta.TransactionResult === "string") return { result: { ...t.result, hash } }; } catch (x) { if (/txnNotFound/i.test(String(x && x.data && x.data.error) + " " + String(x && x.message))) return null; } return { unsure: true }; };   // a failed lookup is not "not found" (round 85)
  const found = await look(); if (found && found.result) return found;
  // "malformed" (tem) is one server's word, and it could have passed the transaction on before saying it. So the answer is
  // waited for: once the last ledger it was allowed in has gone by (about a minute), the ledger itself says (round 85)
  const refused = /(^|[^A-Za-z])tem[A-Z_]{3,}\b/.test(String(e.message)), wait = () => typeof client.pause === "function" ? client.pause(3000) : new Promise(r => setTimeout(r, 3000));
  let passed = false;
  for (let i = 0; ; i++) {
    try { const l = await client.request({ command: "ledger", ledger_index: "validated" }), idx = Number(l.result.ledger_index ?? (l.result.ledger && l.result.ledger.ledger_index));
      passed = l.result.validated === true && Number.isSafeInteger(lastLedger) && Number.isSafeInteger(idx) && idx > lastLedger; } catch (_) { /* can't tell */ }
    if (passed || !refused || i >= 60) break;
    await wait();
  }
  if (passed) { const late = await look(); if (late && late.result) return late; if (!late) { e.notApplied = true; throw e; } }
  e.unknownOutcome = true; e.hash = hash;
  e.message += ` (transaction ${hash} may or may not have gone through: look it up before retrying)`; throw e;
}
/** Autofill, sign, submit and wait; throws unless the result is tesSUCCESS. */
async function submit(client, wallet, tx) {
  const prepared = await client.autofill(tx);
  // a congested network or a lying server can ask for a huge fee: refuse above the limit instead of paying it
  if (!(/^\d{1,12}$/.test(String(prepared.Fee)) && Number(prepared.Fee) <= MAX_FEE_DROPS)) throw new Error(`fee ${prepared.Fee} drops is above the ${MAX_FEE_DROPS}-drop limit: the network is congested or the server is misbehaving; try again later`);
  const signed = wallet.sign(prepared);
  let res;
  try { res = await client.submitAndWait(signed.tx_blob); }
  catch (e) { res = await afterError(client, signed.hash, prepared.LastLedgerSequence, e); }   // an error is only a claim: ask the validated ledger
  if (!res || !res.result || res.result.validated !== true || !res.result.meta) {   // not from a validated ledger: not final
    const e = new Error(`transaction ${signed.hash} has no validated result yet (it may or may not have gone through: look it up before retrying)`); e.unknownOutcome = true; e.hash = signed.hash; throw e; }
  const code = res.result.meta.TransactionResult;
  if (code !== "tesSUCCESS") throw new Error(code);
  return res.result;
}
export const TF_INNER_BATCH = 0x40000000, TF_ALL_OR_NOTHING = 0x00010000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function innerPayment(from, to, amount, memo, extra = {}) {
  const tx = { TransactionType: "Payment", Account: from, Destination: to, Amount: amount, Flags: TF_INNER_BATCH, ...extra };
  if (memo) tx.Memos = [{ Memo: { MemoData: xrpl.convertStringToHex(memo) } }];
  return { RawTransaction: tx };
}
/** Amounts for a split. shares: { reserve: 0.03, ops: 0.07 } — the rest is aid and stays in the program wallet. */
export function splitAmounts(total, shares) {
  const ok = v => typeof v === "number" && Number.isFinite(v) && v >= 0;
  // outside review (Dec 24): a total of 1e999 (Infinity) passed "total > 0" and came back as { NaN, Infinity }
  if (!(typeof total === "number" && Number.isFinite(total) && total > 0)) throw new Error("the total to split must be a plain number above zero");
  if (!shares || !ok(shares.reserve) || !ok(shares.ops) || shares.reserve + shares.ops > 1) throw new Error("split shares must be 0 or more and add up to at most 100%");
  // round the reserve and operations cuts DOWN (never up), so rounding can only ever favour aid (Balancer, Nov 2025:
  // tiny rounding steps repeated many times moved value the rules said couldn't move)
  const down = v => Math.floor(v * 100 + 1e-9) / 100;
  const reserve = down(total * shares.reserve), ops = down(total * shares.ops);
  return { aid: Math.round((total - reserve - ops) * 1e8) / 1e8, reserve, ops };
}
/* A co-signer must check what it signs. Someone else (a donor, an on-ramp) builds the Batch; before the program wallet
   co-signs, every inner transaction FROM the program wallet must be a plain payment to an allowed address, and the
   total it sends can't exceed what the split says. Otherwise a "gift" could hide a payment to a thief. */
// XRP (a string), a trust-line token (currency + issuer) or an MPT (issuance id only): an MPT must match by its id, or
// any MPT would "match" any other (neither has a currency or issuer to compare)
const sameAsset = (a, b) => typeof a === "string" || a === "XRP" ? typeof b === "string"
  : !!(b && typeof b === "object") && (a.mpt_issuance_id != null || b.mpt_issuance_id != null
    ? typeof a.mpt_issuance_id === "string" && a.mpt_issuance_id === b.mpt_issuance_id
    : typeof a.currency === "string" && a.currency === b.currency && a.issuer === b.issuer);
// Outside review (Dec 24): amounts were read with Number(), so "abc" or a missing value became NaN, and NaN compares
// false with everything: the "gift is too small" test never fired and the co-signer said yes to no gift at all. A
// negative "gift" also cancelled a real one. Now an amount is a plain positive number or it is NaN, and NaN is refused.
const amt = a => typeof a === "string" ? (/^\d{1,17}$/.test(a) ? Number(a) : NaN)
  : a && typeof a === "object" && typeof a.value === "string" && /^\d+(\.\d+)?$/.test(a.value) ? Number(a.value) : NaN;
const plain = v => typeof v === "number" && Number.isFinite(v) && v > 0;
/* rules: {
     minIn:    the gift the co-signer must RECEIVE in this same Batch (amount in the asset's units), required
     asset:    a sample amount of the one asset allowed (XRP drops string, or {currency, issuer}), required
     expected: exactly the payments the co-signer may send, [{ to, amount }] (amount in the asset's units), required
   }  The Batch must be all-or-nothing, so the co-signer never pays out unless the gift lands in the same instant. */
export function checkBatchForCosign(batch, cosigner, rules) {
  const reasons = [], { minIn, asset, expected } = rules || {};
  if (minIn == null || asset == null || !Array.isArray(expected)) return { ok: false, reasons: ["co-sign rules must state the incoming gift, the asset and the exact payouts"] };
  const min = typeof minIn === "string" && /^\d+(\.\d+)?$/.test(minIn) ? Number(minIn) : minIn;
  if (!plain(min)) return { ok: false, reasons: ["co-sign rules: the gift the co-signer must receive (minIn) must be a plain number above zero"] };
  if (expected.some(e => !e || typeof e.to !== "string" || !plain(typeof e.amount === "string" && /^\d+(\.\d+)?$/.test(e.amount) ? Number(e.amount) : e.amount))) return { ok: false, reasons: ["co-sign rules: every expected payout needs an address and a plain amount above zero"] };
  if (!batch || typeof batch !== "object" || !Array.isArray(batch.RawTransactions) || !batch.RawTransactions.length) return { ok: false, reasons: ["the Batch carries no transactions"] };
  if (((Number.isInteger(batch.Flags) ? batch.Flags : 0) & 0x000F0000) !== TF_ALL_OR_NOTHING) reasons.push("the Batch must be all-or-nothing");
  let gotIn = 0; const left = expected.map(e => ({ ...e }));
  for (const r of batch.RawTransactions) {
    const t = r && r.RawTransaction;
    if (!t || typeof t !== "object") { reasons.push("an entry in the Batch isn't a transaction"); continue; }
    if (t.Account !== cosigner) {
      // anything from another account must be a plain gift to the co-signer: no side transactions riding along
      // (the Feb 2026 batch bug used extra inner transactions from a newly created account)
      if (t.TransactionType === "Payment" && t.Destination === cosigner && sameAsset(asset, t.Amount) && !t.SendMax && !t.Paths && !t.DeliverMin && !(((t.Flags || 0) & ~TF_INNER_BATCH) !== 0)) {
        if (plain(amt(t.Amount))) gotIn += amt(t.Amount); else reasons.push(`a gift from ${t.Account} has an amount that isn't a plain number above zero`); }
      else reasons.push(`a ${t.TransactionType} from ${t.Account} rides along in the batch: only gifts to the co-signer are allowed`);
      continue;
    }
    if (t.TransactionType !== "Payment") { reasons.push(`${t.TransactionType} from the co-signer isn't allowed`); continue; }
    if (!sameAsset(asset, t.Amount)) { reasons.push("payment in a different asset than the gift"); continue; }
    if (t.SendMax || t.Paths || t.DeliverMin || t.DestinationTag != null) reasons.push("extra payment fields (SendMax, Paths, DeliverMin, DestinationTag) aren't allowed");
    if (((t.Flags || 0) & ~TF_INNER_BATCH) !== 0) reasons.push("payment flags other than the batch flag aren't allowed");
    const i = left.findIndex(e => e.to === t.Destination && Math.abs(Number(e.amount) - amt(t.Amount)) < 1e-9);
    if (!plain(amt(t.Amount))) reasons.push(`a payout to ${t.Destination} has an amount that isn't a plain number above zero`);
    else if (i < 0) reasons.push(`unexpected payout: ${amt(t.Amount)} to ${t.Destination}`); else left.splice(i, 1);
  }
  if (left.length) reasons.push(`missing expected payout(s) to ${left.map(e => e.to).join(", ")}`);
  // written so that anything that isn't a real "enough" (NaN included) is a refusal
  if (!(gotIn + 1e-9 >= min)) reasons.push(`the gift into the co-signer is ${gotIn}, less than the required ${min}`);
  return { ok: reasons.length === 0, reasons };
}
/** Submit inner payments as one Batch. outer signs; coSigners are the other accounts with inner transactions.
    cosignRules: { [coSignerAddress]: { allowedDestinations, maxOut } } — checked before each co-signer signs. */
export async function submitBatch(client, outer, inners, coSigners = [], cosignRules = null) {
  for (const s of coSigners) {
    const rules = cosignRules && cosignRules[s.address];
    if (!rules) throw new Error(`no co-sign rules for ${s.address}: a co-signer must check what it signs`);
    const v = checkBatchForCosign({ Flags: TF_ALL_OR_NOTHING, RawTransactions: inners }, s.address, rules);   // the same mode submitBatch uses below
    if (!v.ok) throw new Error("co-signer refused: " + v.reasons.join("; "));
  }
  let tx;
  try {
    tx = await client.autofill({ TransactionType: "Batch", Account: outer.address, Flags: TF_ALL_OR_NOTHING, RawTransactions: inners }, coSigners.length);
    const sigs = [];
    for (const s of coSigners) { const copy = JSON.parse(JSON.stringify(tx)); xrpl.signMultiBatch(s, copy); sigs.push(...copy.BatchSigners); }
    if (sigs.length) tx.BatchSigners = sigs;
  } catch (e) { e.fallbackSafe = true; throw e; }
  const signed = outer.sign(tx);
  let res;
  try { res = await client.submitAndWait(signed.tx_blob); }
  // Only "this batch can never apply" allows the plain-payment fallback: the validated ledger was asked and the
  // batch isn't there and its last ledger has passed, or it was malformed (tem), or the network doesn't support
  // batches. An error message alone is never enough: if the batch did apply, sending the payments again pays twice.
  catch (e) {
    if (/\bnotSupported\b/.test(String(e.message))) { e.fallbackSafe = true; throw e; }
    try { res = await afterError(client, signed.hash, tx.LastLedgerSequence, e); } catch (x) { if (x.notApplied) x.fallbackSafe = true; throw x; }
  }
  // an answer that isn't from a validated ledger isn't final: the batch may still apply, so sending the payments again is NOT safe
  if (!res || !res.result || res.result.validated !== true || !res.result.meta) { const e = new Error(`batch ${signed.hash} has no validated result yet (it may or may not have gone through: look it up before retrying)`); e.unknownOutcome = true; e.hash = signed.hash; throw e; }
  if (res.result.meta.TransactionResult !== "tesSUCCESS") { const e = new Error(res.result.meta.TransactionResult); e.fallbackSafe = true; throw e; }
  // the outer Batch succeeding doesn't prove the inner payments did — check each
  const innerHashes = tx.RawTransactions.map(r => xrpl.hashes.hashSignedTx(r.RawTransaction));
  const codes = [];
  for (const h of innerHashes) {
    let t = null;
    for (let i = 0; i < 6 && !t; i++) { try { const r = await client.request({ command: "tx", transaction: h }); if (r.result.validated) t = r.result; } catch (_) {} if (!t) await sleep(1000); }
    if (!t) throw new Error("Batch submitted but inner payments not confirmed yet — check before retrying");
    codes.push(t.meta.TransactionResult);
  }
  const applied = codes.filter(c => c === "tesSUCCESS").length;
  if (applied === codes.length) return { hash: res.result.hash, innerHashes };
  // the fallback may only run if NOTHING applied; a partly applied Batch (the Feb 2026 amendment bug) must never be
  // re-sent, or the parts that did land would be paid twice
  if (applied === 0) { const e = new Error("Batch rolled back: " + codes.join(", ")); e.fallbackSafe = true; throw e; }
  throw new Error(`Batch partly applied (${codes.join(", ")}): do NOT retry; settle the missing payments by hand`);
}
/** Gift in → reserve share out → operations share out, atomically when possible. Returns { hash, batched }. */
export async function settleGift(client, { source, program, reserveAddr, opsAddr, amount, shares, makeAmount, memo }) {
  const s = splitAmounts(amount, shares);
  const inners = [innerPayment(source.address, program.address, makeAmount(amount), memo || "Gift")];
  if (s.reserve > 0) inners.push(innerPayment(program.address, reserveAddr, makeAmount(s.reserve), "Reserve share"));
  if (s.ops > 0) inners.push(innerPayment(program.address, opsAddr, makeAmount(s.ops), "Operations share"));
  const unit = v => amt(makeAmount(v));
  const expected = []; if (s.reserve > 0) expected.push({ to: reserveAddr, amount: unit(s.reserve) }); if (s.ops > 0) expected.push({ to: opsAddr, amount: unit(s.ops) });
  const rules = { [program.address]: { minIn: unit(amount), asset: makeAmount(amount), expected } };
  try { const b = await submitBatch(client, source, inners, [program], rules); return { hash: b.hash, batched: true, ...s }; }
  catch (e) { if (!e.fallbackSafe) throw e; }
  const plain = i => { const t = { ...i.RawTransaction }; delete t.Flags; return t; };
  const first = await submit(client, source, plain(inners[0]));
  for (const i of inners.slice(1)) await submit(client, program, plain(i));
  return { hash: first.hash, batched: false, ...s };
}
