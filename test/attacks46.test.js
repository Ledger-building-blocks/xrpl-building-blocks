/* Round 46: donation-address swaps. Real incidents copied:
   - Squarespace DNS hijacks (July 2024): Compound, Celer and others lost control of their domain names; attackers
     replaced the whole site. Here the attacker controls the website (toml, page, and whatever root it names).
   - Homograph phishing: a look-alike domain (Cyrillic "а" for Latin "a") hosting a perfect copy. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as oa from "../blocks/official-addresses.js";
import { verify } from "./_real-ledger.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address, RE = 946684800, DAY = 86400e3;
const hexOf = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
/* fake ledger of root accounts: age, whether the master key is off, signers, and their published list */
function ledger(roots) { return { async request(q) {
  const r = roots[q.account]; if (!r) throw new Error("actNotFound");
  if (q.command === "account_info") return { result: { account_data: { Account: q.account, Flags: r.masterOff ? 0x00100000 : 0 } } };
  if (q.command === "account_objects") return { result: { account_objects: r.signers ? [{ LedgerEntryType: "SignerList", SignerQuorum: r.quorum || 2, SignerEntries: r.signers.map(s => ({ SignerEntry: { Account: s, SignerWeight: 1 } })) }] : [] } };
  if (q.command === "account_tx") {
    const created = { tx_json: { TransactionType: "Payment", Account: W(), Destination: q.account, Amount: "20000000", date: Math.floor((Date.now() - r.ageDays * DAY) / 1000) - RE }, meta: { TransactionResult: "tesSUCCESS" }, hash: "C" };
    const list = { tx_json: { TransactionType: "AccountSet", Account: q.account, Memos: oa.officialListMemo(r.list), date: Math.floor(Date.now() / 1000) - RE }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500, hash: "L" };
    return { result: { transactions: q.forward ? [created, list] : [list, created] } }; }
  throw new Error("unexpected " + q.command); } }; }
const site = "example.org", real = { root: W(), donate: W() }, thief = { root: W(), donate: W() };
const toml = addrs => "[[ACCOUNTS]]\n" + addrs.map(a => `address = "${a}"`).join("\n[[ACCOUNTS]]\n");
const roots = { [real.root]: { ageDays: 700, masterOff: true, signers: [W(), W(), W(), W(), W(), W(), W()], quorum: 4, list: [real.donate] } };
const check = (addr, root, extra = {}, R = roots) => verify(oa, ledger(R), addr, { rootAddress: root, pinnedRoots: [root], tomlText: toml([addr]), ledgerDomainHex: hexOf(site), expectedDomain: site, ...extra }).then(r => r.ok);

await attack("DNS hijack", "Hijacked site names a brand-new single-key 'root' that lists the thief's address", async () =>
  check(thief.donate, thief.root, {}, { ...roots, [thief.root]: { ageDays: 0.1, list: [thief.donate] } }));
await attack("DNS hijack", "Same, but the thief's root has a 3-of-3 signer list of his own keys and master key off (made today)", async () =>
  check(thief.donate, thief.root, {}, { ...roots, [thief.root]: { ageDays: 0.1, masterOff: true, signers: [W(), W(), W()], quorum: 3, list: [thief.donate] } }));
await attack("DNS hijack", "Thief's root is old but is still a plain single-key account", async () =>
  check(thief.donate, thief.root, {}, { ...roots, [thief.root]: { ageDays: 400, list: [thief.donate] } }));
await attack("DNS hijack", "Patient attacker: a 1-year-old multisig root, but the app pinned the real root", async () =>
  check(thief.donate, thief.root, { pinnedRoots: [real.root] }, { ...roots, [thief.root]: { ageDays: 400, masterOff: true, signers: [W(), W(), W()], quorum: 2, list: [thief.donate] } }));
await attack("DNS hijack", "Thief's address with the REAL root (root list doesn't include it)", async () => check(thief.donate, real.root));
await attack("homograph", "Look-alike domain 'exаmple.org' (Cyrillic а): copy site, thief's root, Domain set to the look-alike", async () => {
  const fake = "exаmple.org", R = { ...roots, [thief.root]: { ageDays: 0.1, list: [thief.donate] } };
  return verify(oa, ledger(R), thief.donate, { rootAddress: thief.root, pinnedRoots: [thief.root], tomlText: toml([thief.donate]), ledgerDomainHex: hexOf(fake), expectedDomain: fake }).then(r => r.ok); });

await control("Real donation address, real (old, 4-of-7, master off) root: accepted", async () => check(real.donate, real.root));
await control("Real root pinned by the app: accepted", async () => check(real.donate, real.root, { pinnedRoots: [real.root] }));
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-46 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
