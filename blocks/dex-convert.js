/* Crypto in, stablecoin out (built-in DEX)
   A donor pays XRP and the recipient receives a stablecoin (e.g. RLUSD) in the same Payment, converted on the
   XRP Ledger's own order books. The receiving organization never holds a volatile asset. SendMax caps what the
   donor can spend, and that cap must sit close to a live quote, so price movement (or someone trading just ahead
   of the donor) can't overcharge them; if the books can't fill it, nothing happens. */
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
/** amountOut: { currency, issuer, value } the recipient must receive; maxXrp: most XRP the donor will spend.
    quotedXrp: what amountOut costs right now (costFor() below). maxXrp may be at most maxSlippage above it, so
    someone who trades just ahead of the donor (or a typo in maxXrp) can't take more than that. To skip the check
    you must say so: acceptAnyPrice: true. */
export async function payXrpReceiveToken(client, donorWallet, { destination, amountOut, maxXrp, quotedXrp, maxSlippage = 0.02, acceptAnyPrice = false, memo }) {
  if (!destination) throw new Error("no destination");
  if (!amountOut || typeof amountOut !== "object" || !amountOut.currency || !amountOut.issuer || !(typeof amountOut.value === "string" && /^\d+(\.\d+)?$/.test(amountOut.value) && Number.isFinite(Number(amountOut.value)) && Number(amountOut.value) > 0)) throw new Error("amountOut must be a token amount { currency, issuer, value > 0 }");
  if (!(Number.isFinite(maxXrp) && maxXrp > 0)) throw new Error("maxXrp must be a positive number");
  if (!acceptAnyPrice) {
    if (!(Number.isFinite(quotedXrp) && quotedXrp > 0)) throw new Error("give quotedXrp (from costFor) so the price can be capped, or pass acceptAnyPrice: true");
    if (!(typeof maxSlippage === "number" && maxSlippage >= 0 && maxSlippage <= 0.2)) throw new Error("maxSlippage must be between 0 and 20%");
    if (maxXrp > quotedXrp * (1 + maxSlippage) + 1e-9) throw new Error(`maxXrp ${maxXrp} is more than ${Math.round(maxSlippage * 100)}% above the quoted ${quotedXrp}: lower it`);
  }
  const tx = { TransactionType: "Payment", Account: donorWallet.address, Destination: destination, Amount: amountOut, SendMax: xrpl.xrpToDrops(maxXrp.toFixed(6)) };
  if (memo) tx.Memos = [{ Memo: { MemoData: xrpl.convertStringToHex(memo) } }];
  const r = await submit(client, donorWallet, tx);
  const delivered = r.meta.delivered_amount;
  return { hash: r.hash, delivered };
}
/** What amountOut costs in XRP right now on the order book (best offers first), or null if the book can't fill it. */
export async function costFor(client, amountOut) {
  const token = { currency: amountOut.currency, issuer: amountOut.issuer };
  const r = await client.request({ command: "book_offers", taker_gets: token, taker_pays: { currency: "XRP" }, limit: 100 });
  let need = Number(amountOut.value), xrp = 0;
  if (!(Number.isFinite(need) && need > 0)) return null;
  for (const o of r.result.offers || []) {
    const gets = Number((o.taker_gets_funded || o.TakerGets).value), pays = Number(o.taker_pays_funded || o.TakerPays) / 1e6;
    // outside review (Dec 24): an offer whose size reads as Infinity used to price the whole amount at 0 XRP
    if (!(Number.isFinite(gets) && gets > 0) || !(Number.isFinite(pays) && pays > 0)) continue;
    const take = Math.min(need, gets); xrp += pays * (take / gets); need -= take; if (need <= 1e-12) return +xrp.toFixed(6);
  }
  return null;
}
/** Quote: how much of the token maxXrp buys right now, from the live order book (best offers first). */
export async function quote(client, { token, maxXrp }) {
  const r = await client.request({ command: "book_offers", taker_gets: token, taker_pays: { currency: "XRP" }, limit: 50 });
  if (!(typeof maxXrp === "number" && Number.isFinite(maxXrp) && maxXrp > 0)) throw new Error("maxXrp must be a positive number");
  let xrpLeft = maxXrp, got = 0;
  for (const o of r.result.offers || []) {
    const gets = Number((o.taker_gets_funded || o.TakerGets).value), pays = Number(o.taker_pays_funded || o.TakerPays) / 1e6;
    if (!(Number.isFinite(gets) && gets > 0) || !(Number.isFinite(pays) && pays > 0)) continue;
    const take = Math.min(xrpLeft, pays); got += gets * (take / pays); xrpLeft -= take; if (xrpLeft <= 0) break;
  }
  return { tokenOut: got, filled: xrpLeft <= 1e-9 };
}
