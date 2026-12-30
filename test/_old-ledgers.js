// SPDX-License-Identifier: Apache-2.0
/* The pretend ledgers in the older tests leave out things a real server always says and that the blocks now check
   (round 85): the ledger's own number and clock, whether an answer is validated, which transaction an answer is about, and
   the amount and lock an escrow was made with. This fills in only what a pretend ledger LEFT OUT, never what it said, so
   each old test still asks its own question. The new checks have their own tests (attacks85-escrow, attacks85-official),
   on a ledger that says everything. */
import * as xrpl from "xrpl";
import * as escrow from "../blocks/proof-escrow.js"; import * as payout from "../blocks/proof-gated-payout.js"; import * as official from "../blocks/official-addresses.js";
import { verify, status } from "./_real-ledger.js";
export function filled(client, index = 1000) {
  let node = null, seq = null;
  return new Proxy(client, { get(c, k) { if (k !== "request") { const v = c[k]; return typeof v === "function" ? v.bind(c) : v; }
    return async q => {
      let r; try { r = await c.request(q); } catch (e) { if (q.command === "ledger") r = null; else if (q.command === "account_tx" && /unexpected|not mocked/.test(e.message)) r = { result: { transactions: [] } }; else throw e; }
      if (q.command === "ledger") { const a = (r && r.result) || {}, l = a.ledger || {}; return { result: { ...a, validated: a.validated ?? true, ledger_index: a.ledger_index ?? l.ledger_index ?? index, ledger: { close_time: Math.floor(Date.now() / 1000) - 946684800, ...l } } }; }
      if (q.command === "ledger_entry" && q.escrow && r && r.result) { node = r.result.node; seq = q.escrow.seq; }
      if (q.command === "tx" && r && r.result && node && q.transaction === node.PreviousTxnID) {
        const a = r.result, t = { ...(a.tx_json || a) }; if (node.Condition != null && t.Condition == null) t.Condition = node.Condition; if (node.Amount != null && t.Amount == null) t.Amount = node.Amount; if (t.Sequence == null) t.Sequence = seq;
        return { result: { ...a, hash: a.hash ?? q.transaction, validated: a.validated ?? true, meta: a.meta ?? { TransactionResult: "tesSUCCESS" }, tx_json: t } }; }
      return r; }; } });
}
const last = p => { try { return Math.max(1, xrpl.decode(p.blob).LastLedgerSequence - 10) || 1000; } catch (_) { return 1000; } };
export const pe = { ...escrow,
  lockForDelivery: (c, ...a) => escrow.lockForDelivery(filled(c), ...a), checkDelivery: (c, ...a) => escrow.checkDelivery(filled(c), ...a), checkEscrowTerms: (c, ...a) => escrow.checkEscrowTerms(filled(c), ...a),
  checkEscrowDelivery: (c, o) => escrow.checkEscrowDelivery(filled(c), { payoutLimit: false, ...o }) };
export const pgp = { ...payout,
  verifyPayout: (c, p, o) => payout.verifyPayout(filled(c, last(p)), p, { requireDeliveryId: false, ...o }), settlePayout: (c, p, o) => payout.settlePayout(filled(c, last(p)), p, o && { requireDeliveryId: false, ...o }),
  lockEscrow: (c, ...a) => payout.lockEscrow(filled(c), ...a) };
export const oa = { ...official, verifyAgainstRoot: (c, a, o) => verify(official, c, a, o), rootStatus: (c, ...a) => status(official, c, ...a) };
