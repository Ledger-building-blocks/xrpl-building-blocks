/* Round 19: shrinking the board or the custodians (removals, not additions), and an organization rigging an escrow's
   terms so a partner who delivers never gets paid. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as gov from "../blocks/governance-gate.js";
import * as pe from "../blocks/proof-escrow.js";
import { makeTreasury, approve } from "./_gate-helpers.js";

const W = () => xrpl.Wallet.generate();
const results = [], controls = [];
async function attack(area, name, fn) {
  let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("      why: " + e.message.slice(0, 180)); }
  results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${area}] ${name}`);
}
async function control(name, fn) { let ok = false, why = ""; try { ok = !!(await fn()); } catch (e) { why = " (" + e.message + ")"; } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${name}${ok ? "" : why}`); }

/* 1. shrinking the board */
const T = makeTreasury({ balances: { XRP: 1e6 } });
const check = async tx => { const a = await approve(T, tx); const r = await gov.gateCheck(a.x, a.prop, a.votes, T.B, T.opts({ postedAtMs: a.t0, lastSignerChangeMs: 0 }));
  if (process.env.WHY && !r.ok) console.log("      why: " + r.reasons.join(" | ").slice(0, 200)); return r.ok; };
await attack("board", "Colluding five REMOVE both honest members in one change (no one added, so the one-new-member rule never fires)", () =>
  check({ TransactionType: "SignerListSet", Account: T.tr, ...gov.gateSignerList({ board: T.B.slice(0, 5), gatekeeper: T.g.address, recovery: T.rec }) }));
await attack("board", "Remove all three recovery custodians in one change", () =>
  check({ TransactionType: "SignerListSet", Account: T.tr, ...gov.gateSignerList({ board: T.B, gatekeeper: T.g.address, recovery: [] }) }));

/* 2. rigged escrow terms (the partner checks BEFORE delivering) */
const org = W(), partner = W().address, auditors = [W().address, W().address, W().address], staff = [W().address, W().address, W().address];
const now = Math.floor(Date.now() / 1000) - 946684800;
const escrowL = (node, memo) => ({ async request(r) {
  if (r.command === "ledger_entry") return { result: { node } };
  if (r.command === "tx") return { result: { TransactionType: "EscrowCreate", Account: org.address, Destination: partner, Memos: [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify(memo)) } }] } };
  return { result: {} }; } });
const node = (extra = {}) => ({ Account: org.address, Destination: partner, Amount: "50000000000", Condition: "A0258020" + "11".repeat(32) + "810120", CancelAfter: now + 30 * 86400, PreviousTxnID: "C", ...extra });
const memo = (extra = {}) => ({ t: "pe", d: "D-1", pi: org.address, v: auditors, k: 2, mv: 50000, ...extra });
const terms = (L, o = {}) => pe.checkEscrowTerms(L, { owner: org.address, sequence: 7, partner, trustedVerifiers: auditors, minDaysToDeliver: 21, minAmount: "50000000000", ...o });
await attack("escrow terms", "Organization names its OWN staff as the checkers (they simply never approve, then it takes the money back)", async () => (await terms(escrowL(node(), memo({ v: staff })))).ok);
await attack("escrow terms", "Refund deadline set to tomorrow (the partner can't possibly deliver in time)", async () => (await terms(escrowL(node({ CancelAfter: now + 86400 }), memo()))).ok);
await attack("escrow terms", "Escrow holds far less than the agreed price", async () => (await terms(escrowL(node({ Amount: "1000000" }), memo()))).ok);
await attack("escrow terms", "Needs 3 of 3 checkers (one absent checker blocks payment forever)", async () => (await terms(escrowL(node(), memo({ k: 3 })))).ok);

/* honest */
await control("Fair escrow: outside auditors, 2 of 3, a month to deliver, full price", async () => (await terms(escrowL(node(), memo()))).ok);
await control("Replace one board member (one out, one in)", () =>
  check({ TransactionType: "SignerListSet", Account: T.tr, ...gov.gateSignerList({ board: [...T.B.slice(0, 6), W().address], gatekeeper: T.g.address, recovery: T.rec }) }));

const through = results.filter(v => v !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\n${results.length} round-19 attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exitCode = 1;
