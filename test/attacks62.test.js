/* Round 62: official addresses, second pass. The attacker is patient and well funded: his "root" is old, multisig and
   has its master key off, so only the remaining rules can stop him. Real incidents copied:
   - Whole-script homographs (2017 "аррӏе.com" demo, IDN phishing since): a domain written ENTIRELY in Cyrillic or
     full-width letters that looks Latin, so a "mixed alphabets" check sees nothing mixed.
   - Squarespace DNS hijacks (July 2024): an app that never built the real root in trusts whatever root the site names.
   - Single-key control hidden behind a multisig front: a RegularKey left on the account, or one signer whose weight
     alone meets the quorum (the Ronin/Harmony lesson: "5 of 9" that is really "1"). "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as oa from "../blocks/official-addresses.js";
import { verify } from "./_real-ledger.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address, RE = 946684800, DAY = 86400e3;
const hexOf = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
function ledger(roots) { return { async request(q) {
  const r = roots[q.account]; if (!r) throw new Error("actNotFound");
  if (q.command === "account_info") return { result: { account_data: { Account: q.account, Flags: r.masterOff ? 0x00100000 : 0, ...(r.regularKey ? { RegularKey: r.regularKey } : {}) } } };
  if (q.command === "account_objects") return { result: { account_objects: r.signers ? [{ LedgerEntryType: "SignerList", SignerQuorum: r.quorum || 2, SignerEntries: r.signers.map((s, i) => ({ SignerEntry: { Account: s, SignerWeight: (r.weights || [])[i] || 1 } })) }] : [] } };
  if (q.command === "account_tx") {
    const created = { tx_json: { TransactionType: "Payment", Account: W(), Destination: q.account, Amount: "20000000", date: Math.floor((Date.now() - r.ageDays * DAY) / 1000) - RE }, meta: { TransactionResult: "tesSUCCESS" }, hash: "C" };
    const list = { tx_json: { TransactionType: "AccountSet", Account: q.account, Memos: oa.officialListMemo(r.list), date: Math.floor(Date.now() / 1000) - RE }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500, hash: "L" };
    return { result: { transactions: q.forward ? [created, list] : [list, created] } }; }
  throw new Error("unexpected " + q.command); } }; }
const site = "example.org", real = { root: W(), donate: W() }, thief = { root: W(), donate: W() };
const toml = a => `[[ACCOUNTS]]\naddress = "${a}"`;
const seven = () => [W(), W(), W(), W(), W(), W(), W()];
const goodRoot = list => ({ ageDays: 700, masterOff: true, signers: seven(), quorum: 4, list });
const R = { [real.root]: goodRoot([real.donate]), [thief.root]: goodRoot([thief.donate]) };   // the thief's root is old and multisig too
const run = (addr, root, domain, extra = {}, roots = R) => verify(oa, ledger(roots), addr, { rootAddress: root, tomlText: toml(addr), ledgerDomainHex: hexOf(domain), expectedDomain: domain, ...extra }).then(r => r.ok);

await attack("homograph", "Domain written entirely in Cyrillic letters that look Latin ('рау.org' for 'pay.org'): nothing is 'mixed'", () =>
  run(thief.donate, thief.root, "рау.org", { pinnedRoots: [thief.root] }));
await attack("homograph", "Full-width letters ('ｅｘａｍｐｌｅ.org') that only become plain Latin after normalizing", () =>
  run(thief.donate, thief.root, "ｅｘａｍｐｌｅ.org", { pinnedRoots: [thief.root] }));
await attack("DNS hijack", "App never built in the real root; the hijacked site names the thief's old multisig root", () =>
  run(thief.donate, thief.root, site));
await attack("DNS hijack", "pinnedRoots passed as a string instead of a list", () =>
  run(thief.donate, thief.root, site, { pinnedRoots: thief.root.slice(0, 20) + real.root }));
await attack("hidden single key", "Pinned root has its master key off but a RegularKey that can sign alone, and rewrites the list", () =>
  run(thief.donate, real.root, site, { pinnedRoots: [real.root] }, { ...R, [real.root]: { ...goodRoot([thief.donate]), regularKey: W() } }));
await attack("hidden single key", "Pinned root's signer list is 7 names, but one signer's weight alone meets the quorum", () =>
  run(thief.donate, real.root, site, { pinnedRoots: [real.root] }, { ...R, [real.root]: { ...goodRoot([thief.donate]), weights: [4, 1, 1, 1, 1, 1, 1] } }));
await attack("hidden single key", "Two signers whose weights together meet the quorum when the rules ask for 3", () =>
  verify(oa, ledger({ ...R, [real.root]: { ...goodRoot([thief.donate]), weights: [2, 2, 1, 1, 1, 1, 1] } }), thief.donate,
    { rootAddress: real.root, pinnedRoots: [real.root], tomlText: toml(thief.donate), ledgerDomainHex: hexOf(site), expectedDomain: site, rootRules: { ...oa.ROOT_RULES, minQuorum: 3 } }).then(r => r.ok));

await control("Real address, real pinned root (4-of-7, equal weights): accepted", () => run(real.donate, real.root, site, { pinnedRoots: [real.root] }));
await control("Uneven weights that still need 2+ people (3,2,2,1 with quorum 4): accepted", () =>
  run(real.donate, real.root, site, { pinnedRoots: [real.root] }, { ...R, [real.root]: { ...goodRoot([real.donate]), signers: [W(), W(), W(), W()], weights: [3, 2, 2, 1] } }));
await control("Plain ASCII domain with hyphens and digits ('aid-2026.example.org'): not called a look-alike", () => !oa.mixedScriptDomain("aid-2026.example.org"));
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-62 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
