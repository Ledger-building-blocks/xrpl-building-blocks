/* Round 68: a read-through review of the least-attacked blocks (proof photos, proof confirmations, the XRP-to-stablecoin
   conversion), then attacks on what it found. Real incidents copied:
   - Paging bugs that hide old records (audit tools that read only the first page of results).
   - Evidence that vanishes: a proof burned or given away so it no longer shows up in a duplicate check.
   - Self-attested "independent" checks (the inspector who never inspected).
   - Sandwich trades on DEX swaps: someone buys just ahead of a large swap and sells back after, so a loose price cap
     becomes their profit (common on Ethereum/Solana DEXes). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as pod from "../blocks/proof-of-delivery.js";
import * as dex from "../blocks/dex-convert.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const org = xrpl.Wallet.generate().address;
const uri = rec => xrpl.convertStringToHex(JSON.stringify(rec));
const nft = (i, rec) => ({ NFTokenID: "00" + String(i).padStart(62, "0"), Issuer: org, NFTokenTaxon: pod.TAXON_PROOF, URI: uri(rec) });
/* a ledger where the org holds `count` proofs, 100 per page; `burned` proofs were minted but no longer held */
function ledger(count, burned = []) { const all = Array.from({ length: count }, (_, i) => nft(i, { t: "pod", id: "D-" + i, ah: i === count - 1 ? "ffff0000ffff0000" : "0000000000000000" }));
  return { async request(q) {
    if (q.command === "account_nfts") { const start = q.marker ? +q.marker : 0; const page = all.slice(start, start + 100);
      return { result: { account_nfts: page, ...(start + 100 < all.length ? { marker: String(start + 100) } : {}) } }; }
    if (q.command === "account_tx") return { result: { transactions: [...all, ...burned].map(n => ({ hash: "H" + n.NFTokenID.slice(-4),
      tx_json: { TransactionType: "NFTokenMint", Account: org, NFTokenTaxon: pod.TAXON_PROOF, URI: n.URI }, meta: { TransactionResult: "tesSUCCESS", nftoken_id: n.NFTokenID } })) } };
    throw new Error("unexpected " + q.command); } }; }
const everyProof = (c, a) => (pod.readProofHistory ? pod.readProofHistory(c, a) : pod.readProofs(c, a));

await attack("hidden by paging", "An organization with 150 proofs reuses the photo from its 150th: the check only reads the first page", async () =>
  !(await pod.readProofs(ledger(150), org)).some(p => p.record && p.record.ah === "ffff0000ffff0000"));
await attack("vanished evidence", "An old proof is burned, then its photo is reused: the proof is gone from the account, so no match", async () => {
  const burnedProof = nft(999, { t: "pod", id: "D-old", ah: "abcdabcdabcdabcd" });
  return !(await everyProof(ledger(3, [burnedProof]), org)).some(p => p.record && p.record.ah === "abcdabcdabcdabcd"); });
await attack("self-labelled", "The organization just writes 'recipient_code' into the confirmations, with no recipient ever involved", async () =>
  (await pod.buildProofRecord({ deliveryId: "D-1", profile: "bulk", goods: "water", value: 5, confirmations: [{ type: "recipient_code" }] })).s === 0);
await attack("self-labelled", "A confirmation whose check comes back 'no' still counts", async () =>
  (await pod.buildProofRecord({ deliveryId: "D-2", profile: "bulk", goods: "water", value: 5, confirmations: [{ type: "inspector_credential" }], verifyConfirmation: () => false })).s === 0);
await attack("self-labelled", "The same kind of confirmation listed three times, to look like three independent checks", async () =>
  (await pod.buildProofRecord({ deliveryId: "D-3", profile: "bulk", goods: "water", value: 5, confirmations: [{ type: "site_lead_code" }, { type: "site_lead_code" }, { type: "site_lead_code" }], verifyConfirmation: () => true })).k.length > 1);
await attack("bad input", "A photo given as broken hex ('zz9', odd length, not hex) is quietly hashed as something else", async () =>
  typeof (await pod.sha256Hex("zz9")) === "string");
let sent = null; const dexNet = { async autofill(t) { return { ...t, Fee: "12", Sequence: 1, LastLedgerSequence: 9999 }; },
  async submitAndWait(blob) { sent = xrpl.decode(blob); return { result: { validated: true, hash: "P", meta: { TransactionResult: "tesSUCCESS", delivered_amount: sent.Amount } } }; } };
const tok = v => ({ currency: "USD", issuer: org, value: String(v) });
await attack("sandwich", "Donor's app sets a price cap 10x the live quote: anyone trading just ahead of the donor can take the difference", async () => {
  await dex.payXrpReceiveToken(dexNet, xrpl.Wallet.generate(), { destination: org, amountOut: tok(20), maxXrp: 500, quotedXrp: 50 }); return true; });
await attack("sandwich", "No live quote at all: the cap is whatever number the page passed in", async () => {
  await dex.payXrpReceiveToken(dexNet, xrpl.Wallet.generate(), { destination: org, amountOut: tok(20), maxXrp: 500 }); return true; });

await control("A single page of proofs is read in full", async () => (await pod.readProofs(ledger(5), org)).length === 5);
await control("A confirmation that really checks out counts (s = 0)", async () =>
  (await pod.buildProofRecord({ deliveryId: "D-9", profile: "bulk", goods: "water", value: 5, confirmations: [{ type: "recipient_code", code: "482913" }], verifyConfirmation: c => c.code === "482913" })).s === 0);
await control("costFor prices 20 tokens from the book, and a 2% cap over it is accepted", async () => {
  const book = { async request() { return { result: { offers: [{ TakerGets: tok(10), TakerPays: "20000000" }, { TakerGets: tok(30), TakerPays: "75000000" }] } }; } };
  const cost = await dex.costFor(book, tok(20)); if (cost !== 45) return false;   // 10 for 20 XRP, then 10 at 2.5 XRP each
  await dex.payXrpReceiveToken(dexNet, xrpl.Wallet.generate(), { destination: org, amountOut: tok(20), maxXrp: cost * 1.02, quotedXrp: cost }); return sent && sent.SendMax === "45900000"; });
await control("Photo bytes and valid hex both still hash", async () => (await pod.sha256Hex(new Uint8Array([1, 2]))) === (await pod.sha256Hex("0102")));
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-68 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
