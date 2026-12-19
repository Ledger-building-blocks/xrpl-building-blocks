// SPDX-License-Identifier: Apache-2.0
/* Round 78: the lying-server guard again (blocks/ledger-quorum.js), after it was put to work in more add-ons.
   Two gaps were found: the same server given twice counted as two servers (so one liar could "agree with itself"),
   and questions about a server itself (server_info, fee) were compared field by field, so two honest servers running
   different software versions were treated as disagreeing. One server that lies, hides things or runs behind must not
   be able to mislead the software. Real cases this copies: apps pointed at an attacker's server, a hacked or broken
   public node, a node that is behind or keeps only recent history. "BLOCKED" is good: the lie didn't get through. */
import { quorumClient } from "../blocks/ledger-quorum.js";

const results = [], controls = [];
async function attack(name, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓" : "✗"} ${v.padEnd(12)} [lying server] ${name}`); }
async function control(name, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); }
  controls.push(ok); console.log(`${ok ? "✓" : "✗"} ${ok ? "WORKS" : "BROKEN"}       [honest] ${name}`); }

/* a tiny pretend server holding one account, one object, a few transactions */
const H = "AB".repeat(32);
function server(over = {}) {
  const s = { validated: 1000, network: 1, balance: "50000000", flags: 0, objects: [{ LedgerEntryType: "Escrow", Amount: "1000000", index: "E1" }],
    txs: [{ hash: H, validated: true, meta: { TransactionResult: "tesSUCCESS" }, tx_json: { Account: "rA", TransactionType: "Payment" } }],
    txResult: "tesSUCCESS", txValidated: true, seen: [], ...over };
  s.request = async q => { s.seen.push(q);
    if (s.down) throw new Error("connection lost");
    switch (q.command) {
      case "ledger": return { result: { ledger_index: typeof q.ledger_index === "number" ? q.ledger_index : s.validated, validated: true } };
      case "server_info": return { result: { info: { network_id: s.network, build_version: s.build || "2.3.0", complete_ledgers: s.complete || "1-1000" } } };
      case "fee": return { result: { drops: { open_ledger_fee: s.fee || "10" } } };
      case "account_info": if (s.noAccount) { const e = new Error("Account not found."); e.data = { error: "actNotFound" }; throw e; }
        return { result: { account_data: { Account: q.account, Balance: s.balance, Flags: s.flags, Sequence: 5 }, ledger_index: q.ledger_index, validated: true } };
      case "account_objects": return { result: { account: q.account, account_objects: s.objects, ledger_index: q.ledger_index, validated: true } };
      case "account_tx": return { result: { account: q.account, transactions: s.txs, ledger_index_max: q.ledger_index_max, validated: true } };
      case "tx": if (s.noTx) throw new Error("txnNotFound"); return { result: { validated: true, hash: q.transaction, validated: s.txValidated, meta: { TransactionResult: s.txResult } } };
      default: throw new Error("not mocked: " + q.command);
    } };
  s.submitAndWait = async () => ({ result: { validated: true, hash: s.submitHash === undefined ? H : s.submitHash, validated: true, meta: { TransactionResult: s.submitResult || "tesSUCCESS" } } });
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
await attack("The first server says a payment succeeded; the second says it failed", async () => (await Q({}, { txResult: "tecNO_DST" }).submitAndWait("blob")).result);
await attack("The first server says a payment succeeded; the second has never seen it", async () => (await Q({}, { noTx: true }).submitAndWait("blob")).result);
await attack("The second server knows the payment but hasn't validated it", async () => (await Q({}, { txValidated: false }).submitAndWait("blob")).result);
await attack("The first server returns a result with no transaction hash to check", async () => (await Q({ submitHash: null }, {}).submitAndWait("blob")).result);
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
await control("A payment every server confirms goes through, and a failed one is reported as failed by all", async () => {
  const ok = (await Q({}, {}).submitAndWait("blob")).result.meta.TransactionResult === "tesSUCCESS";
  const failed = (await Q({ submitResult: "tecNO_DST" }, { txResult: "tecNO_DST" }).submitAndWait("blob")).result.meta.TransactionResult === "tecNO_DST"; return ok && failed; });
await control("The ledger number it reports is the newest one every server has validated", async () => (await quorumClient([server({ validated: 1000 }), server({ validated: 997 })]).getLedgerIndex()) === 997);

const got = results.filter(r => r !== "BLOCKED").length, ok = controls.filter(Boolean).length;
console.log(`\n${results.length} round-78 attacks: ${results.length - got} blocked, ${got} got through · ${controls.length} honest checks: ${ok} work`);
process.exit(got || ok < controls.length ? 1 : 0);
