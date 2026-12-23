// SPDX-License-Identifier: Apache-2.0
/* Round 78: the lying-server guard again (blocks/ledger-quorum.js), after it was put to work in more add-ons.
   Two gaps were found: the same server given twice counted as two servers (so one liar could "agree with itself"),
   and questions about a server itself (server_info, fee) were compared field by field, so two honest servers running
   different software versions were treated as disagreeing. One server that lies, hides things or runs behind must not
   be able to mislead the software. Real cases this copies: apps pointed at an attacker's server, a hacked or broken
   public node, a node that is behind or keeps only recent history. "BLOCKED" is good: the lie didn't get through.
   Round 83 (Dec 23) replaced the guard with a stronger version and this file grew with it: each server is checked
   against this computer's clock, a sent transaction is identified by the hash of the signed bytes, and a list that
   comes in pages is read to the end on every server (before, a lying first server could end a list early and the
   answer still came back as agreed). */
import * as xrpl from "xrpl";
import { quorumClient } from "../blocks/ledger-quorum.js";

const results = [], controls = [];
async function attack(name, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓" : "✗"} ${v.padEnd(12)} [lying server] ${name}`); }
async function control(name, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); }
  controls.push(ok); console.log(`${ok ? "✓" : "✗"} ${ok ? "WORKS" : "BROKEN"}       [honest] ${name}`); }

const NOW = Math.floor(Date.now() / 1000) - 946684800;   // this computer's clock in ledger time
/* a tiny pretend server holding one account, one object, a few transactions */
const W = xrpl.Wallet.generate(), SIGNED = { TransactionType: "Payment", Account: W.address, Destination: xrpl.Wallet.generate().address, Amount: "1", Fee: "12", Sequence: 5, LastLedgerSequence: 1020, NetworkID: 1 };
const BLOB = W.sign(SIGNED).tx_blob, H = xrpl.hashes.hashSignedTx(BLOB);
function server(over = {}) {
  const s = { validated: 1000, network: 1, balance: "50000000", flags: 0, objects: [{ LedgerEntryType: "Escrow", Amount: "1000000", index: "E1" }],
    txs: [{ hash: H, validated: true, meta: { TransactionResult: "tesSUCCESS" }, tx_json: { Account: "rA", TransactionType: "Payment" } }],
    txResult: "tesSUCCESS", txValidated: true, seen: [], ...over };
  s.request = async q => { s.seen.push(q);
    if (s.down) throw new Error("connection lost");
    switch (q.command) {
      case "ledger": return { result: { ledger_index: typeof q.ledger_index === "number" ? q.ledger_index : s.validated, validated: true, ledger: { close_time: s.closeTime ?? NOW } } };
      case "server_info": return { result: { info: { network_id: s.network, build_version: s.build || "2.3.0", complete_ledgers: s.complete || "1-1000" } } };
      case "fee": return { result: { drops: { open_ledger_fee: s.fee || "10" } } };
      case "account_info": if (s.noAccount) { const e = new Error("Account not found."); e.data = { error: "actNotFound" }; throw e; }
        return { result: { account_data: { Account: q.account, Balance: s.balance, Flags: s.flags, Sequence: 5 }, ledger_index: q.ledger_index, validated: true } };
      case "account_objects": return { result: { account: q.account, account_objects: s.objects, ledger_index: q.ledger_index, validated: true } };
      case "account_tx": return { result: { account: q.account, transactions: s.txs, ledger_index_max: q.ledger_index_max, validated: true } };
      case "tx": if (s.noTx) throw new Error("txnNotFound"); return { result: { hash: q.transaction, ledger_index: s.txLedger ?? 900, validated: s.txValidated, tx_json: { Account: W.address, Sequence: 5, ...(s.txBody || {}) }, meta: { TransactionResult: s.txResult } } };
      default: throw new Error("not mocked: " + q.command);
    } };
  s.submitAndWait = async () => ({ result: { hash: s.submitHash === undefined ? H : s.submitHash, ledger_index: s.submitLedger ?? 900, validated: true, meta: { TransactionResult: s.submitResult || "tesSUCCESS" } } });
  s.autofill = async tx => ({ ...tx, Fee: "12" });
  return s;
}
const Q = (...over) => quorumClient(over.map(o => server(o)));
const read = (q, command, extra = {}) => q.request({ command, account: "rA", ...extra });

await attack("One server reports a bigger balance than the other", async () => (await read(Q({}, { balance: "99000000000" }), "account_info")).result);
await attack("One server hides a flag that was set on the account (e.g. a frozen or locked setting)", async () => (await read(Q({ flags: 0 }, { flags: 0x00100000 }), "account_info")).result);
await attack("The FIRST server is the liar (the one whose answer would be used)", async () => (await read(Q({ balance: "1" }, {}, {}), "account_info")).result);
await attack("One server hides an escrow the account holds", async () => (await read(Q({}, { objects: [] }), "account_objects")).result);
await attack("One server invents a record the others don't have", async () => (await read(Q({}, { objects: [{ LedgerEntryType: "Escrow", Amount: "1000000", index: "E1" }, { LedgerEntryType: "Escrow", Amount: "5", index: "FAKE" }] }), "account_objects")).result);
await attack("One server leaves a transaction out of the history", async () => (await read(Q({}, { txs: [] }), "account_tx")).result);
await attack("One server shows a failed payment as successful", async () => (await read(Q({}, { txs: [{ hash: H, validated: true, meta: { TransactionResult: "tecUNFUNDED_PAYMENT" }, tx_json: { Account: "rA", TransactionType: "Payment" } }] }), "account_tx")).result);
await attack("One server says the account doesn't exist while the other shows it", async () => (await read(Q({}, { noAccount: true }), "account_info")).result);
await attack("One server is down, so the software quietly trusts the one that's left", async () => (await read(Q({}, { down: true }), "account_info")).result);
await attack("A server that is behind: the read uses a ledger it hasn't validated yet", async () => {
  const a = server({ validated: 1000 }), b = server({ validated: 990 }); await quorumClient([a, b]).request({ command: "account_info", account: "rA", ledger_index: "current" });
  return a.seen.concat(b.seen).some(q => q.command === "account_info" && q.ledger_index !== 990); });
await attack("A read of the not-yet-final 'current' ledger slips through unpinned", async () => {
  const a = server(), b = server(); await quorumClient([a, b]).request({ command: "account_objects", account: "rA", ledger_index: "current" });
  return a.seen.concat(b.seen).some(q => q.command === "account_objects" && typeof q.ledger_index !== "number"); });
await attack("The first server says a payment succeeded; the second says it failed", async () => (await Q({}, { txResult: "tecNO_DST" }).submitAndWait(BLOB)).result);
await attack("The first server says a payment succeeded; the second has never seen it", async () => (await Q({}, { noTx: true }).submitAndWait(BLOB)).result);
await attack("The second server knows the payment but hasn't validated it", async () => (await Q({}, { txValidated: false }).submitAndWait(BLOB)).result);
await attack("The first server returns a result with no transaction hash to check", async () => (await Q({ submitHash: null }, {}).submitAndWait(BLOB)).result);
await attack("The first server puts the payment in a different ledger than the others", async () => (await Q({ submitLedger: 1 }, {}).submitAndWait(BLOB)).result);
// round 18 review: the first server answers with the hash of an old transaction that did succeed, so every server confirms it
await attack("The first server drops the transaction and answers with an old successful transaction's hash", async () => (await Q({ submitHash: "CD".repeat(32) }, {}).submitAndWait(BLOB)).result);
await attack("A second server confirms the hash but answers with another account's transaction", async () => (await Q({}, { txBody: { Account: xrpl.Wallet.generate().address } }).submitAndWait(BLOB)).result);
await attack("An unsigned transaction is handed in, so its hash can't be worked out before it is sent", async () => (await Q({}, {}).submitAndWait(SIGNED)).result);
// an outside review: one server names a very old validated ledger, and every honest server would answer about it
await attack("One server names a validated ledger far behind the others, so every read is pinned to that old ledger", async () => {
  const a = server({ validated: 1000 }), b = server({ validated: 400 }); await quorumClient([a, b]).request({ command: "account_objects", account: "rA" });
  return a.seen.some(q => q.command === "account_objects" && q.ledger_index === 400); });
await attack("A server's latest 'validated' ledger closed long ago (it is stuck), and reads are pinned to it", async () => {
  const a = server(), b = server({ closeTime: NOW - 3600 }); await quorumClient([a, b]).request({ command: "account_objects", account: "rA" }); return true; });
await attack("A server says its latest ledger is not validated, and reads are pinned to it anyway", async () => {
  const a = server(), b = server(); const orig = b.request; b.request = async q => { const r = await orig(q); if (q.command === "ledger") r.result.validated = false; return r; };
  await quorumClient([a, b]).request({ command: "account_objects", account: "rA" }); return true; });
await attack("One server is on a different network (testnet vs mainnet)", async () => (await Q({ network: 1 }, { network: 0 }).request({ command: "server_info" })).result);
await attack("One server doesn't answer when asked which network it's on", async () => (await Q({}, { down: true }).request({ command: "server_info" })).result);
await attack("The 'second server' is really the same server given twice", async () => { const s = server(); return quorumClient([s, s]); });
await attack("Two connections to the same address passed off as two servers", async () => quorumClient([{ ...server(), url: "wss://one.example" }, { ...server(), url: "wss://one.example" }]));
await attack("Only one server is given", async () => quorumClient([server()]));

await control("Two honest servers: reads work and return the first server's answer", async () => (await read(Q({}, {}), "account_info")).result.account_data.Balance === "50000000");
await control("Three honest servers agree on history and objects", async () => { const q = Q({}, {}, {}); return (await read(q, "account_tx")).result.transactions.length === 1 && (await read(q, "account_objects")).result.account_objects.length === 1; });
await control("Honest servers that differ only in harmless details (software version, fee, ledgers held) are accepted", async () => {
  const q = Q({ build: "2.3.0", fee: "10" }, { build: "2.4.1", fee: "12", complete: "500-1000" }); return (await q.request({ command: "server_info" })).result.info.network_id === 1 && !!(await q.request({ command: "fee" })).result; });
await control("A real 'not found' that every server agrees on is passed on as the same error", async () => { try { await read(Q({ noAccount: true }, { noAccount: true }), "account_info"); return false; } catch (e) { return e.data && e.data.error === "actNotFound"; } });
// go-public sweep (Dec 23): checks that could be switched off without any test failing
for (const [what, v] of [["zero", 0], ["a negative number", -5], ["text", "soon"], ["nothing", null]]) await attack(`One server reports ${what} as its validated ledger, and reads are pinned to that`, async () => (await read(Q({}, { validated: v }), "account_info")).result);
await attack("Every server shows a transaction that isn't validated yet, and it is read as final", async () => (await read(Q({ txValidated: false }, { txValidated: false }), "tx", { transaction: H })).result);
await attack("After a payment is sent, the second server never shows it, and the result is trusted anyway", async () => (await Q({}, { noTx: true }).submitAndWait("blob")).result);
await attack("The first server reports a sent payment with no final result, and it is passed on as done", async () => { const a = server(); a.submitAndWait = async () => ({ result: { hash: H, validated: true } }); return (await quorumClient([a, server()]).submitAndWait("blob")).result; });
// Dec 23: a list that comes in pages. The earlier, shorter version of this guard compared page by page and followed
// the first server's paging cursor, so a lying first server could end a list early and the answer still came back
// as agreed (measured: 1 of 2 entries returned, no error). Each server is now paged to the end on its own.
{
  const paged = (lie, key, cmd) => { const s = server(); const orig = s.request; s.request = async q => { if (q.command !== cmd) return orig(q);
    const base = { account: q.account, ledger_index: q.ledger_index, ledger_index_max: q.ledger_index_max, validated: true };
    if (!q.marker) return { result: { ...base, [key]: [{ hash: "A1".repeat(32), validated: true, meta: { TransactionResult: "tesSUCCESS" }, index: "E1", LedgerEntryType: "Escrow" }], ...(lie === "ends-early" ? {} : { marker: { n: 2 } }) } };
    return { result: { ...base, [key]: lie === "swaps-page-2" ? [{ hash: "C3".repeat(32), validated: true, meta: { TransactionResult: "tesSUCCESS" }, index: "E3", LedgerEntryType: "Escrow" }] : [{ hash: "B2".repeat(32), validated: true, meta: { TransactionResult: "tesSUCCESS" }, index: "E2", LedgerEntryType: "Escrow" }] } }; }; return s; };
  for (const [cmd, key, what] of [["account_tx", "transactions", "an account's history"], ["account_objects", "account_objects", "the list of what an account holds"]]) {
    await attack(`The first server ends ${what} after the first page (hiding the rest), and the answer comes back as agreed`, async () => (await quorumClient([paged("ends-early", key, cmd), paged(null, key, cmd)]).request({ command: cmd, account: "rA" })).result);
    await attack(`The second server ends ${what} early while the first is honest`, async () => (await quorumClient([paged(null, key, cmd), paged("ends-early", key, cmd)]).request({ command: cmd, account: "rA" })).result);
    await attack(`One server swaps the second page of ${what} for something else`, async () => (await quorumClient([paged("swaps-page-2", key, cmd), paged(null, key, cmd)]).request({ command: cmd, account: "rA" })).result);
    await control(`Honest servers: both pages of ${what} come back as one complete list`, async () => { const r = (await quorumClient([paged(null, key, cmd), paged(null, key, cmd)]).request({ command: cmd, account: "rA" })).result; return r[key].length === 2 && r.marker === undefined; });
  }
}
await control("A payment every server confirms goes through, and a failed one is reported as failed by all", async () => {
  const ok = (await Q({}, {}).submitAndWait(BLOB)).result.meta.TransactionResult === "tesSUCCESS";
  const failed = (await Q({ submitResult: "tecNO_DST" }, { txResult: "tecNO_DST" }).submitAndWait(BLOB)).result.meta.TransactionResult === "tecNO_DST"; return ok && failed; });
await control("The ledger number it reports is the newest one every server has validated", async () => (await quorumClient([server({ validated: 1000 }), server({ validated: 997 })]).getLedgerIndex()) === 997);

const got = results.filter(r => r !== "BLOCKED").length, ok = controls.filter(Boolean).length;
console.log(`\n${results.length} lying-server attacks: ${results.length - got} blocked, ${got} got through · ${controls.length} honest checks: ${ok} work`);
process.exit(got || ok < controls.length ? 1 : 0);
