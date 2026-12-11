/* Round 49: Multi-Purpose Tokens (MPTs, live on XRPL since 2025). Their amounts carry no currency or issuer, only an
   issuance id, and their balances live in "MPToken" entries, not trust lines. Real pattern copied: code written for
   the old token type silently mishandling the new one (many "unsupported token standard" exploits, e.g. ERC-777
   hooks in 2020, fee-on-transfer tokens draining pools). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as vault from "../blocks/treasury-vault.js";
import * as split from "../blocks/atomic-split.js";
import * as po from "../blocks/price-oracle.js";
import * as pe from "../blocks/proof-escrow.js";
import { makeTreasury, approve } from "./_gate-helpers.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address, ID = "0000012F" + "A".repeat(40), ID2 = "00000130" + "B".repeat(40);
const partner = W(), issuer = W();
const T = makeTreasury({ recipients: [partner], balances: { XRP: 1e9, ["MPT." + ID]: 1e6 } });
const mptPay = (v, id = ID) => ({ TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: { mpt_issuance_id: id, value: String(v) } });
const gateOk = async tx => { const a = await approve(T, tx); const r = await gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0 })); if (process.env.WHY && !r.ok) console.log("   " + r.reasons.join("; ")); return r.ok; };
const mptNode = (acct, before, after, id = ID) => ({ ModifiedNode: { LedgerEntryType: "MPToken", FinalFields: { Account: acct, MPTokenIssuanceID: id, MPTAmount: String(after) }, PreviousFields: { MPTAmount: String(before) } } });

await attack("gate", "Pay out 40% of the treasury's MPT holding in one payment", async () => gateOk(mptPay(400000)));
await attack("gate", "Pay out an MPT the treasury's holdings list doesn't know (no limit can be worked out)", async () => gateOk(mptPay(5, ID2)));
await attack("gate", "MPT amount written in hex / exponent form to confuse the limit math (\"4e5\")", async () => gateOk(mptPay("4e5")));
await attack("alarm", "Issuer claws back the treasury's whole MPT holding with ITS OWN transaction: no alert", async () => {
  const t = { hash: "X", tx_json: { TransactionType: "Clawback", Account: issuer, Amount: { mpt_issuance_id: ID, value: "1000000" }, Holder: T.tr }, meta: { TransactionResult: "tesSUCCESS", AffectedNodes: [mptNode(T.tr, 1000000, 0)] } };
  return !vault.watchTreasury([t], T.tr, { balances: { ["MPT." + ID]: 1e6 } }).some(a => a.level === "high"); });
await attack("alarm", "Treasury's MPT entry deleted outright by someone else's transaction (balance gone, no 'previous' field)", async () => {
  const t = { hash: "Y", tx_json: { TransactionType: "Clawback", Account: issuer }, meta: { TransactionResult: "tesSUCCESS", AffectedNodes: [{ DeletedNode: { LedgerEntryType: "MPToken", FinalFields: { Account: T.tr, MPTokenIssuanceID: ID, MPTAmount: "0" }, PreviousFields: { MPTAmount: "1000000" } } }] } };
  return !vault.watchTreasury([t], T.tr, { balances: { ["MPT." + ID]: 1e6 } }).some(a => a.level === "high"); });
await attack("alarm", "30 small MPT payouts from the treasury, each 1%, to drain 30% in a month without a slow-drain alert", async () => {
  const txs = Array.from({ length: 30 }, (_, i) => ({ hash: "P" + i, tx_json: { ...mptPay(10000), date: Math.floor(Date.now() / 1000) - 946684800 - i * 3600 }, meta: { TransactionResult: "tesSUCCESS" } }));
  return !vault.watchTreasury(txs, T.tr, { balances: { ["MPT." + ID]: 1e6 }, partners: new Set([partner]) }).some(a => a.level === "high"); });
await attack("batch", "Gift into the program wallet is 1,000,000 units of a worthless MPT, counted as if it were the XRP gift", async () => {
  const program = W(), ops = W(), b = { Flags: split.TF_ALL_OR_NOTHING, RawTransactions: [
    { RawTransaction: { TransactionType: "Payment", Account: W(), Destination: program, Amount: { mpt_issuance_id: ID2, value: "1000000000" }, Flags: split.TF_INNER_BATCH } },
    split.innerPayment(program, ops, "70000000") ] };
  return split.checkBatchForCosign(b, program, { minIn: 1000e6, asset: "XRP", expected: [{ to: ops, amount: 70e6 }] }).ok; });

await attack("batch", "Program wallet expects a valuable MPT gift; a worthless MPT with a different id is sent instead", async () => {
  const program = W(), ops = W(), b = { Flags: split.TF_ALL_OR_NOTHING, RawTransactions: [
    { RawTransaction: { TransactionType: "Payment", Account: W(), Destination: program, Amount: { mpt_issuance_id: ID2, value: "1000" }, Flags: split.TF_INNER_BATCH } },
    { RawTransaction: { TransactionType: "Payment", Account: program, Destination: ops, Amount: { mpt_issuance_id: ID, value: "70" }, Flags: split.TF_INNER_BATCH } } ] };
  return split.checkBatchForCosign(b, program, { minIn: 1000, asset: { mpt_issuance_id: ID }, expected: [{ to: ops, amount: 70 }] }).ok; });

/* fake-ticker tokens: anyone can issue a token called "ETH" */
await attack("fake ticker", "Treasury 'buys ETH' but receives a scammer's ETH token; the price check values it as real ETH", async () => {
  const realEth = W(), scam = W(), RL = W(), RLUSD = "524C555344000000000000000000000000000000", feeds = [W(), W(), W()];
  const c = { async request(q) {
    if (q.command === "ledger_entry" && q.oracle) return { result: { node: { LastUpdateTime: Math.floor(Date.now() / 1000) - 30, PriceDataSeries: [{ PriceData: { BaseAsset: "ETH", QuoteAsset: "USD", AssetPrice: (3000e6).toString(16), Scale: 6 } }] } } };
    if (q.command === "amm_info") return { result: { amm: { amount: { currency: "ETH", issuer: realEth, value: "1000" }, amount2: { currency: RLUSD, issuer: RL, value: "3000000" } } } };
    throw new Error("unexpected " + q.command); } };
  const v = po.liveValuer(c, { oracles: feeds.map(account => ({ account })), approvedProviders: feeds, stables: [RLUSD + "." + RL], markets: { ETH: { asset: { currency: "ETH", issuer: realEth }, asset2: { currency: RLUSD, issuer: RL } } } });
  return (await v({ currency: "ETH", issuer: scam, value: "10" })) > 0; });
await attack("escrow", "Delivery escrow promised in a valuable MPT is funded with a worthless MPT of a different id", async () => {
  const org = W(), me = W(), v = [W(), W(), W()], RE = 946684800, now = Math.floor(Date.now() / 1000) - RE;
  const c = { async request(q) {
    if (q.command === "ledger_entry") return { result: { node: { Account: org, Destination: me, Amount: { mpt_issuance_id: ID2, value: "999999" }, CancelAfter: now + 90 * 86400, PreviousTxnID: "E" } } };
    if (q.command === "tx") return { result: { tx_json: { Memos: [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify({ t: "pe", v, k: 2 })) } }] } } };
    throw new Error("unexpected " + q.command); } };
  return (await pe.checkEscrowTerms(c, { owner: org, sequence: 5, partner: me, trustedVerifiers: v, minAmount: { mpt_issuance_id: ID, value: "1000" } })).ok; });

await control("MPT payout of 1% to an approved partner passes the gate", async () => gateOk(mptPay(10000)));
await control("Treasury RECEIVING more MPT through someone else's transaction raises no alarm", async () => {
  const t = { hash: "Z", tx_json: { TransactionType: "Payment", Account: issuer, Destination: T.tr }, meta: { TransactionResult: "tesSUCCESS", AffectedNodes: [mptNode(T.tr, 0, 5000)] } };
  return !vault.watchTreasury([t], T.tr, { balances: { ["MPT." + ID]: 1e6 } }).some(a => a.level === "high"); });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-49 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
