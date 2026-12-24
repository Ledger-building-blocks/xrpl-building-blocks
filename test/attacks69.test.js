/* Round 69: a lying server. Every block asks one XRPL server about the ledger and believes the answer. Real incidents:
   - Hijacked or malicious RPC endpoints feeding wallets false data (the 2022 Ankr/Polygon RPC compromise, BGP hijacks
     that redirected crypto users to attacker servers such as the 2018 MyEtherWallet DNS/BGP attack).
   - Reading the not-yet-final "current" ledger: a transaction that looks applied there can still fail or vanish.
   The defence is ledger-quorum.js: ask two or more independent servers, pinned to the same validated ledger.
   "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as oa from "../blocks/official-addresses.js";
import * as gate from "../blocks/governance-gate.js";
import * as lq from "../blocks/ledger-quorum.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address, RE = 946684800, DAY = 86400e3;
const root = W(), real = W(), thief = W(), tr = W(), funder = W(), signers = [W(), W(), W(), W(), W()];
// round 83: the guard now checks each server against this computer's clock and identifies a sent transaction by the
// hash of its signed bytes, so the fake servers report a current ledger time and the test sends a really signed payment
const NOW = Math.floor(Date.now() / 1000) - 946684800, SENDER = xrpl.Wallet.generate();
const BLOB = SENDER.sign({ TransactionType: "Payment", Account: SENDER.address, Destination: xrpl.Wallet.generate().address, Amount: "1", Fee: "12", Sequence: 5, LastLedgerSequence: 120 }).tx_blob, BLOB_HASH = xrpl.hashes.hashSignedTx(BLOB);
/* a fake server; `lie` rewrites its answers. `validated`: the ledger it reports as validated (can lag by one) */
function server({ list = [real], validated = 100, lie = null, txResult = "tesSUCCESS" } = {}) {
  const ans = q => {
    if (q.command === "ledger") return { validated: true, ledger_index: typeof q.ledger_index === "number" ? q.ledger_index : validated, ledger: { ledger_index: validated, close_time: NOW } };
    if (q.command === "account_info") {
      return { account_data: { Account: q.account, Flags: 0x00100000 }, warnings: ["server " + validated] }; }
    if (q.command === "account_objects" && q.account === root) return { account_objects: [{ LedgerEntryType: "SignerList", SignerQuorum: 3, SignerEntries: signers.map(a => ({ SignerEntry: { Account: a, SignerWeight: 1 } })) }] };
    if (q.command === "account_objects") return { account_objects: [] };
    if (q.command === "account_lines") return { lines: [] };
    if (q.command === "account_tx") { const created = { tx_json: { TransactionType: "Payment", Account: funder, Destination: q.account, date: 1000000 }, meta: { TransactionResult: "tesSUCCESS" }, hash: "C" };
      const lst = { tx_json: { TransactionType: "AccountSet", Account: q.account, Memos: oa.officialListMemo(list), date: 1000100 }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500, hash: "L" };
      return { transactions: q.forward ? [created, lst] : [lst, created], marker: undefined }; }
    if (q.command === "tx") return { validated: true, ledger_index: 90, tx_json: { Account: SENDER.address, Sequence: 5 }, meta: { TransactionResult: txResult }, hash: q.transaction };
    throw new Error("unexpected " + q.command); };
  return { async request(q) { let r = ans(q); if (lie) r = lie(q, r); return { result: r }; },
    async autofill(t) { return t; },
    async submitAndWait() { return { result: { validated: true, hash: BLOB_HASH, ledger_index: 90, meta: { TransactionResult: "tesSUCCESS" } } }; } };
}
const liar = () => server({ list: [real, thief] });   // claims the organization's root published the thief's address
const pick = (...servers) => (typeof lq.quorumClient === "function" ? lq.quorumClient(servers) : servers[0]);   // before this round, apps used one server
const hex = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const verify = (c, addr) => oa.verifyAgainstRoot(c, addr, { rootAddress: root, pinnedRoots: [root], tomlText: `[[ACCOUNTS]]\naddress = "${addr}"`, ledgerDomainHex: hex("example.org"), expectedDomain: "example.org", rootRules: { ...oa.ROOT_RULES, minAgeDays: 0 } }).then(r => { if (process.env.WHY && !r.ok) console.log("   problems:", r.problems); return r.ok; });

await attack("lying server", "The app's server claims the organization's root published the thief's address as official", () => verify(pick(liar(), server()), thief));
await attack("lying server", "A payout fails (tecPATH_DRY) but the app's server reports tesSUCCESS", async () => {
  const c = pick(server(), server({ txResult: "tecPATH_DRY" })); const r = await c.submitAndWait(BLOB); return r.result.meta.TransactionResult === "tesSUCCESS"; });
await attack("lying server", "The server hides a payment delegation from the treasury's lockdown check", async () => {
  const del = { LedgerEntryType: "Delegate", Account: tr, Authorize: thief };
  const honest = server(); const h = honest.request; honest.request = async q => (q.command === "account_objects" && q.account === tr) ? { result: { account_objects: [del] } } : h(q);
  const lyingSrv = server(); const l = lyingSrv.request; lyingSrv.request = async q => (q.command === "account_objects" && q.account === tr) ? (q.type === "delegate" ? { result: { account_objects: [] } } : { result: { account_objects: [] } }) : l(q);
  const s = await gate.readLockdown(pick(lyingSrv, honest), tr); return !gate.lockdownIssues(s, { officialDomain: "", allowedPreauth: [] }).some(x => /delegat/i.test(x)); });
await attack("not-yet-final ledger", "A proof shows up only in the not-yet-validated ledger (it could still fail), and is read as real", async () => {
  const pod = await import("../blocks/proof-of-delivery.js");
  const nft = { NFTokenID: "00".repeat(32), Issuer: root, NFTokenTaxon: pod.TAXON_PROOF, URI: xrpl.convertStringToHex(JSON.stringify({ t: "pod", id: "D-1" })) };
  const c = { async request(q) { return { result: { account_nfts: q.ledger_index === "validated" ? [] : [nft] } }; } };
  return (await pod.readProofs(c, root)).length > 0; });
await control("Two honest servers agree: the real address is accepted", () => verify(lq.quorumClient([server(), server()]), real));
await control("Two honest servers one ledger apart (100 and 101): reads are pinned to 100 and still agree", () => verify(lq.quorumClient([server({ validated: 100 }), server({ validated: 101 })]), real));
await control("A payout that really succeeded is confirmed by both servers", async () => (await lq.quorumClient([server(), server()]).submitAndWait(BLOB)).result.meta.TransactionResult === "tesSUCCESS");
await control("One server alone is refused (a quorum needs at least two)", async () => { try { lq.quorumClient([server()]); return false; } catch (_) { return true; } });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-69 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
