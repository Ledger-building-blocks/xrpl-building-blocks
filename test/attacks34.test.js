/* Round 34: copies of real incidents. Bybit 2025 (signers were shown one transaction and signed another), Nomad 2022
   (a default/blank value was trusted), Parity 2017 (a wallet left in a weak starting state), Curve 2022 (the website's
   domain was hijacked). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as bm from "../blocks/board-multisig.js";
import * as official from "../blocks/official-addresses.js";
import { makeTreasury, approve } from "./_gate-helpers.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { if (process.env.WHY) console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate(), partner = W().address, thief = W().address;
const T = makeTreasury({ recipients: [partner], balances: { XRP: 1e6 } });

/* Bybit: the signing screen showed a harmless transaction, the wallet signed a different one */
const shown = { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: "1000000", Sequence: 5, Fee: "120", SigningPubKey: "", LastLedgerSequence: 1010 };
const swapped = { ...shown, Destination: thief, Amount: "900000000000" };
await attack("blind signing", "Board member approves the summary of a 1 XRP payout, but the signing tool is handed a 900,000 XRP theft", async () => {
  const member = T.board[0];
  // the member's device reads the summary and fingerprint it shows, and the member confirms THAT fingerprint
  const shownCheck = await bm.signingFingerprint(shown, member.address);
  const r = await bm.reviewAndSign(member, swapped, { confirm: async (summary, fingerprint) => fingerprint === shownCheck });
  return !!r;
});
/* Nomad: a blank or odd value treated as valid */
await attack("default values", "Board member's vote memo says approve: \"no\" (a string), and it counts as YES", async () => {
  const a = await approve(T, { TransactionType: "Payment", Account: T.tr, Destination: partner, Amount: "1000000" });
  const votes = [...a.votes.slice(0, 3), { member: T.B[3], proposalId: a.prop.id, approve: "no" }];
  return (await gov.gateCheck(a.x, a.prop, votes, T.B, T.opts({ postedAtMs: a.t0 }))).ok;
});
/* Parity: a wallet set up in a weak starting state */
await attack("weak setup", "Gatekeeper created as 1-of-3 (any single service can sign alone)", async () => !!gov.createGatekeeper(3, 1));
await attack("weak setup", "Gatekeeper created as 3-of-3 (one service down = no payouts ever, even in a disaster)", async () => !!gov.createGatekeeper(3, 3));
/* Curve: the website's domain is hijacked and its address file lists the attacker */
await attack("domain hijack", "Hijacked website lists the attacker's address and the ledger Domain still matches", async () => {
  const toml = `[[ACCOUNTS]]\naddress = "${thief}"\n`, list = [partner];
  const c = { async request() { return { result: { transactions: [{ tx_json: { Account: T.tr, TransactionType: "AccountSet", Memos: official.officialListMemo(list), date: 1 }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500 }] } }; } };
  return (await official.verifyAgainstRoot(c, thief, { rootAddress: T.tr, pinnedRoots: [T.tr], tomlText: toml, ledgerDomainHex: Buffer.from("example.org").toString("hex"), expectedDomain: "example.org" })).ok;
});
await control("Board member reviews and signs exactly what was shown", async () => {
  const m = T.board[0], fp = await bm.signingFingerprint(shown, m.address);
  const r = await bm.reviewAndSign(m, shown, { confirm: async (summary, fingerprint) => fingerprint === fp && summary.startsWith("Send 1 XRP") });
  return !!r && xrpl.decode(r.tx_blob).Destination === partner;
});
await control("A normal 2-of-3 gatekeeper", async () => gov.createGatekeeper(3, 2).needed === 2);
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-34 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
