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
/** Autofill, sign, submit and wait; throws unless the result is tesSUCCESS. */
async function submit(client, wallet, tx) {
  const prepared = await client.autofill(tx);
  // a congested network or a lying server can ask for a huge fee: refuse above the limit instead of paying it
  if (!(Number(prepared.Fee) <= MAX_FEE_DROPS)) throw new Error(`fee ${prepared.Fee} drops is above the ${MAX_FEE_DROPS}-drop limit: the network is congested or the server is misbehaving; try again later`);
  const signed = wallet.sign(prepared);
  let res;
  try { res = await client.submitAndWait(signed.tx_blob); }
  catch (e) {   // a dropped connection after sending: the outcome is unknown, so say so and give the hash to look up
    if (!/\b(tem|tef|tel)[A-Z_]{3,}|LastLedgerSequence/i.test(String(e.message))) { e.unknownOutcome = true; e.hash = signed.hash;
      e.message += ` (transaction ${signed.hash} may or may not have gone through: look it up before retrying)`; }
    throw e;
  }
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
  if (!amountOut || typeof amountOut !== "object" || !amountOut.currency || !amountOut.issuer || !(Number(amountOut.value) > 0)) throw new Error("amountOut must be a token amount { currency, issuer, value > 0 }");
  if (!(Number.isFinite(maxXrp) && maxXrp > 0)) throw new Error("maxXrp must be a positive number");
  if (!acceptAnyPrice) {
    if (!(Number.isFinite(quotedXrp) && quotedXrp > 0)) throw new Error("give quotedXrp (from costFor) so the price can be capped, or pass acceptAnyPrice: true");
    if (!(maxSlippage >= 0 && maxSlippage <= 0.2)) throw new Error("maxSlippage must be between 0 and 20%");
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
  for (const o of r.result.offers || []) {
    const gets = Number((o.taker_gets_funded || o.TakerGets).value), pays = Number(o.taker_pays_funded || o.TakerPays) / 1e6;
    if (!(gets > 0) || !(pays > 0)) continue;
    const take = Math.min(need, gets); xrp += pays * (take / gets); need -= take; if (need <= 1e-12) return +xrp.toFixed(6);
  }
  return null;
}
/** Quote: how much of the token maxXrp buys right now, from the live order book (best offers first). */
export async function quote(client, { token, maxXrp }) {
  const r = await client.request({ command: "book_offers", taker_gets: token, taker_pays: { currency: "XRP" }, limit: 50 });
  let xrpLeft = maxXrp, got = 0;
  for (const o of r.result.offers || []) {
    const gets = Number((o.taker_gets_funded || o.TakerGets).value), pays = Number(o.taker_pays_funded || o.TakerPays) / 1e6;
    if (!gets || !pays) continue;
    const take = Math.min(xrpLeft, pays); got += gets * (take / pays); xrpLeft -= take; if (xrpLeft <= 0) break;
  }
  return { tokenOut: got, filled: xrpLeft <= 1e-9 };
}
