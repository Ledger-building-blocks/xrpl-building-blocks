// SPDX-License-Identifier: Apache-2.0
/* Round 85: five AIs read this file side by side (Dec 30, 2026). Every claim was tried on the code as it was, and one was
   settled on the real ledger (it was wrong). The ones that worked are here. "BLOCKED" is good. */
import * as xrpl from "xrpl"; import * as oa from "../blocks/official-addresses.js"; import { quorumClient } from "../blocks/ledger-quorum.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "GOT THROUGH"; console.log("   crashed: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const A = () => xrpl.Wallet.generate().address, ROOT = A(), GOOD = A(), OLD = A(), SITE = "charity.example", hex = s => xrpl.convertStringToHex(s);
const CUR = 100000000, NOW = () => Math.floor(Date.now() / 1000) - 946684800, DAY = 86400, board = Array.from({ length: 7 }, A);
const toml = a => `[[ACCOUNTS]]\naddress = "${a}"\n`;
/* a pretend ledger. lie(q, honest answer) lets one server answer differently */
function server({ domains = { [GOOD]: SITE, [OLD]: SITE }, net = 0, ageDays = 700, seq = 40, lists = [[500, [GOOD]]], url = "wss://a.test", lie = null, late = 0 } = {}) {
  const entry = (tx, li, meta = {}) => ({ tx_json: { date: NOW() - 100, ledger_index: li, ...tx }, hash: li.toString(16).padStart(64, "0").toUpperCase(), ledger_index: li, validated: true, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 1, ...meta } });
  const hist = [...lists].sort((a, b) => b[0] - a[0]).map(([li, l]) => entry({ TransactionType: "AccountSet", Account: ROOT, Memos: oa.officialListMemo(l) }, li)); hist.push(entry({ TransactionType: "Payment", Account: OLD, Destination: ROOT, date: NOW() - ageDays * DAY }, 5));
  const real = q => {
    if (q.command === "server_info") return { result: { info: { network_id: net } } };
    if (q.command === "ledger") return { result: { validated: true, ledger_index: CUR, ledger: { ledger_index: CUR, close_time: NOW() - late } } };
    if (q.command === "account_info") { if (q.account === ROOT) return { result: { validated: true, account_data: { Account: ROOT, Flags: 0x00100000, Sequence: seq } } };
      if (!(q.account in domains)) throw Object.assign(new Error("actNotFound"), { data: { error: "actNotFound" } }); return { result: { validated: true, account_data: { Account: q.account, Flags: 0, Sequence: 1, ...(domains[q.account] ? { Domain: hex(domains[q.account]) } : {}) } } }; }
    if (q.command === "account_objects") return { result: { validated: true, account_objects: [{ LedgerEntryType: "SignerList", SignerQuorum: 4, SignerEntries: board.map(a => ({ SignerEntry: { Account: a, SignerWeight: 1 } })) }] } };
    if (q.command === "account_tx") { const l = q.forward ? [...hist].reverse() : hist; return { result: { validated: true, transactions: structuredClone(l.slice(0, q.limit)), ...(l.length > q.limit && q.forward ? { marker: { at: 1 } } : {}) } }; }
    throw new Error("not mocked " + q.command); };
  return { url, request: async q => { if (q.marker && q.command === "account_tx") return { result: { validated: true, transactions: structuredClone([...hist].reverse().slice(1)) } }; const r = structuredClone(real(q)); return lie ? lie(q, r) ?? r : r; } }; }
const check = (c, address = GOOD, o = {}) => oa.verifyAgainstRoot(c, address, { rootAddress: ROOT, pinnedRoots: [ROOT], tomlText: toml(address), ledgerDomainHex: hex(SITE), expectedDomain: SITE, ...o });
const only = (r, re) => r.ok === false && r.problems.some(p => re.test(p));

await attack("domain", "The page itself says what the account's Domain is; on the ledger the account names another website", async () => !only(await check(server({ domains: { [GOOD]: "thief.example" } })), /Domain on the ledger is "thief\.example"/));
await attack("domain", "The same, with an account that names no website at all", async () => !only(await check(server({ domains: { [GOOD]: "" } })), /Domain on the ledger is "\(none\)"/));
await attack("domain", "The same, with an account that doesn't exist", async () => (await check(server({ domains: {} }))).ok);
await attack("network", "The app thinks it's on the main network, but its server is on Testnet, where the organization listed test addresses", async () => !only(await check(server({ net: 1 })), /server is on network 1, not main/));
await attack("network", "The server doesn't say which network it is on", async () => (await check(server({ net: null }))).ok);
await attack("network", "A network name the check doesn't know is waved through", async () => (await check(server(), GOOD, { network: "main net", tomlText: toml(GOOD) + 'network = "main net"\n' })).ok);
await attack("root age", "The root was deleted and made again last week; its old history makes it look two years old", async () => !only(await check(server({ seq: CUR - 7 * 21600 })), /only \d days old/));
await attack("root age", "This device's clock runs 100 days ahead of the ledger: a root made this week looks old", async () => (await check(server({ ageDays: 107, late: 100 * DAY }))).ok);
for (const cmd of ["account_info", "account_objects", "account_tx"])
  await attack("not final", `The root's ${cmd} answer isn't from a validated ledger`, async () => (await check(server({ lie: (q, r) => { if (q.command === cmd && q.account === ROOT) { r.result.validated = false; for (const t of r.result.transactions || []) t.validated = false; } } }))).ok);
await attack("website file", "Text inside a long description is read as an account the organization lists", async () => oa.parseTomlAccounts(`[METADATA]\ndescription = """\n[[ACCOUNTS]]\naddress = "${OLD}"\n"""\n`).length > 0);
await control("Entries before and after a long description are still read", async () => { const l = oa.parseTomlAccounts(`${toml(GOOD)}desc = """one line"""\n[METADATA]\nabout = '''\n[[ACCOUNTS]]\naddress = "x"\n'''\n[[ACCOUNTS]]\naddress = "${OLD}"\n`).map(a => a.address); return l.length === 2 && l[0] === GOOD && l[1] === OLD; });
/* one lying server: it hides the list that took an address off, or makes up a list */
const hide = (q, r) => { if (q.command === "account_tx" && q.account === ROOT) r.result.transactions = r.result.transactions.filter(t => t.ledger_index !== 900); };
const two = [[500, [GOOD, OLD]], [900, [GOOD]]];
await attack("lying server", "One server hides the newest list, so an address that was taken off counts again: asked of two servers", async () => (await check(quorumClient([server({ lists: two, lie: hide }), server({ lists: two, url: "wss://b.test" })]), OLD)).ok);
await control("Asked of two honest servers, the real address is accepted and the one taken off is not", async () => { const q = quorumClient([server({ lists: two }), server({ lists: two, url: "wss://b.test" })]); return (await check(q)).ok && only(await check(q, OLD), /isn't in the official list/); });
await control("One honest server: the real address is accepted, without the page saying what the Domain is", async () => (await check(server(), GOOD, { ledgerDomainHex: undefined })).ok);
await control("On Testnet, an address listed for Testnet is accepted", async () => (await check(server({ net: 1 }), GOOD, { network: "testnet", tomlText: toml(GOOD) + 'network = "testnet"\n' })).ok);

const got = results.filter(r => r !== "BLOCKED").length, bad = controls.filter(c => !c).length;
console.log(`\n${results.length} round-85 attacks: ${results.length - got} blocked, ${got} got through · ${controls.length} honest checks: ${controls.length - bad} work`);
if (got || bad) process.exit(1);
