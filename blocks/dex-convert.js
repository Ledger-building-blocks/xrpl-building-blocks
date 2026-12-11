/* Crypto in, stablecoin out (built-in DEX)
   A donor pays XRP and the recipient receives a stablecoin (e.g. RLUSD) in the same Payment, converted on the
   XRP Ledger's own order books. The receiving organization never holds a volatile asset. SendMax caps what the
   donor can spend, so price movement can't overcharge them; if the books can't fill it, nothing happens. */
// SPDX-License-Identifier: Apache-2.0
// Part of XRPL Building Blocks (open tools for transparent organizations on the XRP Ledger). Standalone: copy this one file.
// Needs: npm install xrpl   (tested with xrpl 5.4.0). Works in Node 18+ and modern browsers.
import * as xrpl from "xrpl";

/** Autofill, sign, submit and wait; throws unless the result is tesSUCCESS. */
async function submit(client, wallet, tx) {
  const prepared = await client.autofill(tx);
  const signed = wallet.sign(prepared);
  const res = await client.submitAndWait(signed.tx_blob);
  const code = res.result.meta.TransactionResult;
  if (code !== "tesSUCCESS") throw new Error(code);
  return res.result;
}
/** amountOut: { currency, issuer, value } the recipient must receive; maxXrp: most XRP the donor will spend. */
export async function payXrpReceiveToken(client, donorWallet, { destination, amountOut, maxXrp, memo }) {
  const tx = { TransactionType: "Payment", Account: donorWallet.address, Destination: destination, Amount: amountOut, SendMax: xrpl.xrpToDrops(String(maxXrp)) };
  if (memo) tx.Memos = [{ Memo: { MemoData: xrpl.convertStringToHex(memo) } }];
  const r = await submit(client, donorWallet, tx);
  const delivered = r.meta.delivered_amount;
  return { hash: r.hash, delivered };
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
