/* Round 67: "an error means it didn't happen" in other blocks (the round-66 bug, looked for everywhere).
   - The treasury's lockdown check reads its delegations (Permission Delegation, XLS-75: another account allowed to
     send payments for the treasury). Any error mentioning "type" was read as "this network has no delegations".
   - The donor-card mint retried with different flags after ANY error, including a timeout after the first mint landed.
   Real incidents copied: retries after ambiguous timeouts (exchange double withdrawals); permission grants left on an
   account (the Bybit and WazirX multisig compromises went through delegated or upgraded control). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gate from "../blocks/governance-gate.js";
import * as card from "../blocks/donor-card.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const tr = xrpl.Wallet.generate().address, thief = xrpl.Wallet.generate().address;
const delegation = { LedgerEntryType: "Delegate", Account: tr, Authorize: thief, Permissions: [{ Permission: { PermissionValue: 1 } }] };   // 1 = Payment
function treasury({ delegateError = null, delegateInAll = true }) { return { async request(q) {
  if (q.command === "account_info") return { result: { account_data: { Account: tr, Flags: 0x00100000 }, signer_lists: [] } };
  if (q.command === "account_lines") return { result: { lines: [] } };
  if (q.command === "account_objects" && q.type === "delegate") { if (delegateError) throw new Error(delegateError); return { result: { account_objects: [delegation] } }; }
  if (q.command === "account_objects") return { result: { account_objects: delegateInAll ? [delegation] : [] } };
  throw new Error("unexpected " + q.command); } }; }
const delegationSeen = async c => { const s = await gate.readLockdown(c, tr); return gate.lockdownIssues(s, { officialDomain: "", allowedPreauth: [] }).some(x => /delegat/i.test(x)); };

await attack("lockdown", "The delegation lookup fails with 'Unexpected response type' (a flaky server): read as 'no delegations'", async () =>
  !(await delegationSeen(treasury({ delegateError: "Unexpected response type from server" }))));
await attack("lockdown", "The delegation lookup fails with 'TypeError: fetch failed'", async () =>
  !(await delegationSeen(treasury({ delegateError: "TypeError: fetch failed" }))));
await attack("lockdown", "Delegation lookup unsupported on this server, but the treasury's own objects include a payment delegation", async () =>
  !(await delegationSeen(treasury({ delegateError: "invalidParams" }))));
let mints = 0;
const mintNet = { async autofill(t) { return { ...t, Fee: "12", Sequence: 1, LastLedgerSequence: 99999 }; },
  async submitAndWait(blob) { const tx = xrpl.decode(blob);
    if (tx.TransactionType === "NFTokenMint") { mints++; if (mints === 1) throw new Error("Timeout: transaction not validated after 20 ledgers"); }
    return { result: { validated: true, hash: "H" + mints, meta: { TransactionResult: "tesSUCCESS", nftoken_id: "00".repeat(32), offer_id: "AB".repeat(32) } } }; } };
await attack("double mint", "First card mint lands but the wait times out; the code mints a second card", async () => {
  mints = 0; try { await card.mintCard(mintNet, xrpl.Wallet.generate(), xrpl.Wallet.generate(), { t: "card" }); } catch (_) {} return mints > 1; });

await control("Server without Permission Delegation ('invalidParams') and no delegation objects: lockdown has no delegation problem", async () =>
  !(await delegationSeen(treasury({ delegateError: "invalidParams", delegateInAll: false }))));
await control("Network without mutable NFTs (temINVALID_FLAG): the card is minted once without the flag", async () => {
  let n = 0; const net = { ...mintNet, async submitAndWait(blob) { const tx = xrpl.decode(blob);
    if (tx.TransactionType === "NFTokenMint") { n++; if (tx.Flags & 0x10) return { result: { validated: true, meta: { TransactionResult: "temINVALID_FLAG" } } }; }
    return { result: { validated: true, hash: "H", meta: { TransactionResult: "tesSUCCESS", nftoken_id: "00".repeat(32), offer_id: "AB".repeat(32) } } }; } };
  const r = await card.mintCard(net, xrpl.Wallet.generate(), xrpl.Wallet.generate(), { t: "card" }); return n === 2 && r.mutable === false; });
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-67 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
