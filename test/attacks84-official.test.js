/* Round 84: the first outside review by a second AI (Dec 24, 2026), official addresses.
   The worst theme was a revoked address coming back to life. Taking an address off the official list only works if
   everyone finds the NEWEST list, and the finder trusted three things it shouldn't have:
   - it read only the first memo of each transaction, so a newer list in a later memo was skipped and the old one won;
   - it took the first list in whatever order the server sent the history, so an oldest-first answer revived the old list;
   - it accepted history entries that weren't marked validated, or that carried no result at all.
   The review's mutation sweep also found that the two headline checks (listed in the organization's file; the
   account's Domain matches) had no test that isolated them: every test passed both at once, so either could be deleted.
   Resembles: Squarespace DNS hijacks (Jul 2024), and every stale revocation list in web security.
   Each attack must be refused FOR ITS OWN REASON. "BLOCKED" is good. */
import * as oa from "../blocks/official-addresses.js";
import { verify } from "./_real-ledger.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "GOT THROUGH"; console.log("   crashed: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const ROOT = "rRootRootRootRootRootRootRootRoot1", GOOD = "rGoodDonationAddressxxxxxxxxxxxxx1", OLD = "rRevokedAddressxxxxxxxxxxxxxxxxxx1", THIEF = "rThiefAddressxxxxxxxxxxxxxxxxxxxx1";
const hex = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const note = text => ({ Memo: { MemoData: hex(text) } });
/* one history entry: a list the root published at ledger li (position ix), newest is the highest li */
const pub = (list, li, { ix = 0, from = ROOT, memos = null, code = "tesSUCCESS", validated = true, meta = undefined } = {}) =>
  ({ tx_json: { TransactionType: "AccountSet", Account: from, Memos: memos || oa.officialListMemo(list) }, meta: meta === undefined ? { TransactionResult: code, TransactionIndex: ix } : meta, validated, ledger_index: li, hash: "H" + li + ix });
const ledger = (txs, { pageSize = 200 } = {}) => ({ async request(q) { if (q.command !== "account_tx") throw new Error("not mocked " + q.command);
  const at = q.marker ? Number(q.marker) : 0; return { result: { transactions: txs.slice(at, at + pageSize), ...(at + pageSize < txs.length ? { marker: String(at + pageSize) } : {}) } }; } });
const listOf = (txs, o) => oa.officialListOnLedger(ledger(txs, o), ROOT);
const has = (l, a) => Array.isArray(l) && l.includes(a);

/* ---------- a revoked address must stay revoked ---------- */
await attack("revived", "The new list rides in the SECOND memo of its transaction (a note comes first): the old list, with the revoked address, wins", async () =>
  has(await listOf([pub(null, 200, { memos: [note("board minutes 14"), ...oa.officialListMemo([GOOD])] }), pub([GOOD, OLD], 100)]), OLD));
await attack("revived", "The same, with the new list in the third memo", async () =>
  has(await listOf([pub(null, 200, { memos: [note("a"), note('{"t":"other"}'), ...oa.officialListMemo([GOOD])] }), pub([GOOD, OLD], 100)]), OLD));
await attack("revived", "The server answers oldest first: the first list it meets is the old one", async () => has(await listOf([pub([GOOD, OLD], 100), pub([GOOD], 200)]), OLD));
await attack("revived", "The server shuffles the history across pages, old list on page one", async () =>
  has(await listOf([pub([GOOD, OLD], 100), ...Array.from({ length: 5 }, (_, i) => pub(null, 150 + i, { memos: [note("x")] })), pub([GOOD], 200)], { pageSize: 2 }), OLD));
await attack("revived", "Two lists in the same ledger: the later one in that ledger (the revocation) is ignored", async () => has(await listOf([pub([GOOD, OLD], 100, { ix: 3 }), pub([GOOD], 100, { ix: 9 })]), OLD));
await attack("revived", "The newer list (the revocation) is hidden by an entry claiming a far-off ledger that isn't validated", async () =>
  has(await listOf([pub([GOOD, OLD], 900, { validated: false }), pub([GOOD], 200), pub([GOOD, OLD], 100)]), OLD));
await attack("revived", "A FAILED attempt to republish the old list counts as the newest list", async () => has(await listOf([pub([GOOD, OLD], 300, { code: "tecINSUFFICIENT_RESERVE" }), pub([GOOD], 200)]), OLD));
await attack("revived", "An entry with no result at all (meta missing) counts as a published list", async () => has(await listOf([pub([GOOD, OLD], 300, { meta: null }), pub([GOOD], 200)]), OLD));
await attack("revived", "An entry with an empty result counts as a published list", async () => has(await listOf([pub([GOOD, OLD], 300, { meta: {} }), pub([GOOD], 200)]), OLD));
await attack("revived", "An entry that can't be placed on the ledger (no ledger number) is taken as newest", async () => has(await listOf([pub([GOOD, OLD], undefined), pub([GOOD], 200)]), OLD));
await attack("revived", "One transaction carries two different lists, one with the thief's address", async () => { try { const l = await listOf([pub(null, 200, { memos: [...oa.officialListMemo([GOOD]), ...oa.officialListMemo([GOOD, THIEF])] })]); return l !== null; } catch (e) { return !/two different official lists in one transaction/.test(e.message); } });
await attack("revived", "Two different lists claim the very same place on the ledger", async () => { try { await listOf([pub([GOOD], 200, { ix: 4 }), pub([GOOD, THIEF], 200, { ix: 4 })]); return true; } catch (e) { return !/claim the same place on the ledger/.test(e.message); } });
await attack("revived", "A stranger sends the root a payment whose memo is an 'official list' naming the thief", async () => has(await listOf([pub([THIEF], 300, { from: THIEF }), pub([GOOD], 200)]), THIEF));
await attack("revived", "A list whose entries aren't addresses (an object that 'includes' everything)", async () => (await listOf([pub(null, 200, { memos: [note(JSON.stringify({ t: "official-accounts", a: [{ includes: 1 }, GOOD] }))] })])) !== null);
await control("The newest list wins whatever order the server uses", async () => { const a = [pub([GOOD], 200), pub([GOOD, OLD], 100)]; const x = await listOf(a), y = await listOf([...a].reverse()); return has(x, GOOD) && !has(x, OLD) && JSON.stringify(x) === JSON.stringify(y); });
await control("A list in a later memo is found", async () => has(await listOf([pub(null, 200, { memos: [note("minutes"), ...oa.officialListMemo([GOOD])] })]), GOOD));
await control("The same list stated twice in one transaction is fine", async () => has(await listOf([pub(null, 200, { memos: [...oa.officialListMemo([GOOD]), ...oa.officialListMemo([GOOD])] })]), GOOD));
await control("No list published: the answer is 'none', not an empty list", async () => (await listOf([pub(null, 200, { memos: [note("hello")] })])) === null);

/* ---------- the two headline checks, each on its own ---------- */
const toml = (rows) => rows.map(r => `[[ACCOUNTS]]\naddress = "${r.address}"\n${r.network ? `network = "${r.network}"\n` : ""}`).join("\n");
const V = (o = {}) => oa.verifyOfficialAddress(o.address ?? GOOD, { tomlText: toml([{ address: GOOD }]), ledgerDomainHex: hex("charity.example"), expectedDomain: "charity.example", ...o });
const why = (r, re) => r.ok === false && r.problems.some(p => re.test(p)), only = (r, re) => r.ok === false && r.problems.length === 1 && re.test(r.problems[0]);
await attack("listed", "The Domain matches, but the address isn't in the organization's file", async () => !only(V({ address: THIEF }), /isn't listed in the organization's xrp-ledger.toml/));
await attack("listed", "The Domain matches, and the organization's file is empty", async () => !only(V({ tomlText: "" }), /isn't listed/));
await attack("listed", "The file lists the address for Testnet only, and it is used for real donations", async () => !only(V({ tomlText: toml([{ address: GOOD, network: "testnet" }]) }), /isn't listed/));
await attack("listed", "The address appears in the file only inside a comment", async () => !only(V({ tomlText: `# address = "${GOOD}"\n[[ACCOUNTS]]\naddress = "${OLD}"` }), /isn't listed/));
await attack("listed", "The address appears in another section of the file, not under ACCOUNTS", async () => !only(V({ tomlText: `[[VALIDATORS]]\naddress = "${GOOD}"` }), /isn't listed/));
await attack("listed", "The file's ACCOUNTS entry is followed by another section that repeats the key 'address' with the thief's address", async () => { const t = `[[ACCOUNTS]]\naddress = "${GOOD}"\n[OTHER]\naddress = "${THIEF}"`;
  return !(only(V({ address: THIEF, tomlText: t }), /isn't listed/) && V({ tomlText: t }).ok === true); });
await attack("listed", "The address differs by letter case", async () => !only(V({ address: GOOD.toLowerCase() }), /isn't listed/));
await attack("domain", "The address is in the file, but the account's Domain is someone else's", async () => !only(V({ ledgerDomainHex: hex("thief.example") }), /Domain on the ledger is "thief.example", not charity.example/));
await attack("domain", "The address is in the file, but the account has no Domain", async () => !only(V({ ledgerDomainHex: "" }), /Domain on the ledger is "\(none\)"/));
await attack("domain", "The account's Domain is a look-alike with one letter changed", async () => !only(V({ ledgerDomainHex: hex("charlty.example") }), /Domain on the ledger is/));
await attack("domain", "The account's Domain has the real one as a prefix (charity.example.thief.io)", async () => !only(V({ ledgerDomainHex: hex("charity.example.thief.io") }), /Domain on the ledger is/));
await attack("domain", "No expected domain is given, and the account has no Domain: the two 'match'", async () => !why(V({ expectedDomain: "", ledgerDomainHex: "" }), /needs the address, the organization's domain and the network/));
for (const [label, d] of [["missing", undefined], ["spaces", "   "], ["a number", 5], ["null", null]])
  await attack("domain", `An expected domain that is ${label}`, async () => !why(oa.verifyOfficialAddress(GOOD, { tomlText: toml([{ address: GOOD }]), ledgerDomainHex: "", expectedDomain: d }), /needs the address, the organization's domain and the network/));
await attack("domain", "No address given", async () => !why(V({ address: "" }), /needs the address/));
await attack("domain", "Called with no details at all", async () => !why(oa.verifyOfficialAddress(GOOD), /needs the address/));
await control("Listed in the file and the Domain matches (in any letter case): accepted", async () => V().ok === true && V({ ledgerDomainHex: hex("Charity.Example") }).ok === true);
await control("An address the file lists for Testnet is accepted on Testnet", async () => V({ tomlText: toml([{ address: GOOD, network: "testnet" }]), network: "testnet" }).ok === true);

/* ---------- the root account ---------- */
const DAY = 86400, nowR = () => Math.floor(Date.now() / 1000) - 946684800;
const rootLedger = ({ flags = 0x00100000, regularKey = null, signers = 7, weights = null, quorum = 4, ageDays = 400, list = [GOOD], noAccount = false } = {}) => ({ async request(q) {
  if (q.command === "account_info") { if (noAccount) throw new Error("actNotFound"); return { result: { account_data: { Account: ROOT, Flags: flags, ...(regularKey ? { RegularKey: regularKey } : {}) } } }; }
  if (q.command === "account_objects") return { result: { account_objects: signers ? [{ SignerQuorum: quorum, SignerEntries: Array.from({ length: signers }, (_, i) => ({ SignerEntry: { Account: "rS" + i, SignerWeight: weights ? weights[i] : 1 } })) }] : [] } };
  if (q.command === "account_tx" && q.forward) return { result: { transactions: [{ tx_json: { date: nowR() - ageDays * DAY } }] } };
  if (q.command === "account_tx") return { result: { transactions: list ? [pub(list, 500)] : [] } };
  throw new Error("not mocked " + q.command); } });
const full = (L = {}, o = {}) => verify(oa, rootLedger(L), o.address ?? GOOD, { rootAddress: ROOT, pinnedRoots: [ROOT], tomlText: toml([{ address: GOOD }, { address: THIEF }]), ledgerDomainHex: hex("charity.example"), expectedDomain: "charity.example", ...o });
await attack("root", "The root's master key is still on (one stolen key controls the list)", async () => !only(await full({ flags: 0 }), /master key is still on/));
await attack("root", "The root has a regular key that can sign alone", async () => !only(await full({ regularKey: THIEF }), /has a regular key/));
await attack("root", "The root has only two signers", async () => !only(await full({ signers: 2, quorum: 2 }), /isn't controlled by a board/));
await attack("root", "The root has no signer list", async () => !only(await full({ signers: 0 }), /isn't controlled by a board/));
await attack("root", "A '4 of 7' root where one signer's weight reaches the quorum alone", async () => !only(await full({ weights: [4, 1, 1, 1, 1, 1, 1], quorum: 4 }), /isn't controlled by a board/));
await attack("root", "A root made last week (set up during a site takeover)", async () => !only(await full({ ageDays: 7 }), /only 7 days old/));
await attack("root", "A root 89 days old", async () => !only(await full({ ageDays: 89 }), /only 89 days old/));
await attack("root", "A root that doesn't exist on this network", async () => !why(await full({ noAccount: true }), /doesn't exist on this network/));
await attack("root", "The website names its own root, and the app has none built in", async () => !only(await full({}, { pinnedRoots: null }), /no root account is built into this app/));
await attack("root", "An empty list of built-in roots", async () => !only(await full({}, { pinnedRoots: [] }), /no root account is built into this app/));
await attack("root", "The website names a root that isn't the one built into the app", async () => !only(await full({}, { pinnedRoots: ["rSomeOtherRootxxxxxxxxxxxxxxxxxxx1"] }), /isn't the organization's root account as built into this app/));
await attack("root", "The root has published no list", async () => !only(await full({ list: null }), /hasn't published an official list/));
await attack("root", "The address is in the website's file and its Domain matches, but the root's list doesn't have it", async () => !only(await full({}, { address: THIEF }), /isn't in the official list published by the organization's root account/));
for (const [label, d] of [["a Cyrillic letter inside", "chаrity.example"], ["an encoded (xn--) name", "xn--chrity-6qa.example"], ["full-width letters", "ｃharity.example"]])
  await attack("root", `An expected domain with ${label}`, async () => !why(await full({}, { expectedDomain: d, ledgerDomainHex: hex(d) }), /mixes alphabets or uses an encoded name/));
await attack("root", "fewestSigners: a quorum of zero counts as needing nobody, not as safe", async () => oa.fewestSigners({ SignerQuorum: 0, SignerEntries: [{ SignerEntry: { SignerWeight: 1 } }] }) !== 0);
await control("A real root (master key off, 4 of 7, over a year old), built into the app, listing the address: accepted", async () => (await full()).ok === true);
await control("Uneven weights that still need two people (3, 2, 2, 1 with quorum 4) are accepted", async () => (await full({ signers: 4, weights: [3, 2, 2, 1], quorum: 4 })).ok === true);
await control("A root exactly 90 days old is accepted", async () => (await full({ ageDays: 90.01 })).ok === true);

/* ---------- second part (Dec 25): the rest of the review's full report ---------- */
/* a full mock: account data, signer list, age, and the published list */
const DOMAIN2 = "example.org", toml2 = a => `[[ACCOUNTS]]\naddress = "${a}"\n`;
const world2 = ({ entries, quorum = 2, listTxs = [pub([GOOD], 200)], flood = false } = {}) => ({ async request(q) {
  if (q.command === "account_info") return { result: { account_data: { Account: q.account, Flags: 0x00100000 } } };
  if (q.command === "account_objects") return { result: { account_objects: [{ SignerQuorum: quorum, SignerEntries: entries.map(([a, w]) => ({ SignerEntry: { Account: a, SignerWeight: w } })) }] } };
  if (q.command === "account_tx" && q.forward) return { result: { transactions: [{ tx_json: { date: 1 } }] } };
  if (q.command === "account_tx") { if (flood) return { result: { transactions: [pub(null, 5, { memos: [note("x")] })], marker: "more" } }; return { result: { transactions: listTxs } }; }
  throw new Error("not mocked " + q.command); } });
const check2 = (client, o = {}) => verify(oa, client, GOOD, { rootAddress: ROOT, pinnedRoots: [ROOT], tomlText: toml2(GOOD), ledgerDomainHex: hex(DOMAIN2), expectedDomain: DOMAIN2, ...o });
const S2 = ["rSignerOnexxxxxxxxxxxxxxxxxxxxxxxx1", "rSignerTwoxxxxxxxxxxxxxxxxxxxxxxxx1", "rSignerThreexxxxxxxxxxxxxxxxxxxxxx1"];
await attack("board", "The root's 'board of three' is ONE account listed three times", async () => (await check2(world2({ entries: [[S2[0], 1], [S2[0], 1], [S2[0], 1]] }))).ok);
await attack("board", "Two real signers and one account listed twice", async () => (await check2(world2({ entries: [[S2[0], 1], [S2[1], 1], [S2[1], 1]] }))).ok);
await attack("board", "Three entries, but the third has weight 0 and can never sign: really a board of two", async () => (await check2(world2({ entries: [[S2[0], 1], [S2[1], 1], [S2[2], 0]] }))).ok);
await attack("board", "One account listed twice at weight 1 reaches the quorum of 2 by itself", async () => oa.fewestSigners({ SignerQuorum: 2, SignerEntries: [{ SignerEntry: { Account: S2[0], SignerWeight: 1 } }, { SignerEntry: { Account: S2[0], SignerWeight: 1 } }, { SignerEntry: { Account: S2[1], SignerWeight: 1 } }, { SignerEntry: { Account: S2[2], SignerWeight: 1 } }] }) !== 2);
await attack("board", "A signer with a negative weight is counted as a person", async () => oa.realSigners({ SignerEntries: [{ SignerEntry: { Account: S2[0], SignerWeight: 1 } }, { SignerEntry: { Account: S2[1], SignerWeight: 1 } }, { SignerEntry: { Account: S2[2], SignerWeight: -1 } }] }) !== 2);
await control("A real board of three different signers, any two needed, passes", async () => (await check2(world2({ entries: S2.map(a => [a, 1]) }))).ok);

await attack("no crash", "The root's history is flooded past every page and it never switched on its own-chain marker: the check throws instead of answering no", async () => {
  try { const r = await check2(world2({ entries: S2.map(a => [a, 1]), flood: true })); return r.ok || !r.problems.some(p => /couldn't read the root account's official list/.test(p)); } catch (_) { return true; } });
await attack("no crash", "Two lists that can't be told apart make the check throw instead of answering no", async () => {
  try { const r = await check2(world2({ entries: S2.map(a => [a, 1]), listTxs: [pub([GOOD], 200, { ix: 1 }), pub([GOOD, OLD], 200, { ix: 1 })] })); return r.ok; } catch (_) { return true; } });
for (const [what, o] of [["no expected domain", { expectedDomain: undefined }], ["a website file that isn't text", { tomlText: { toString: () => toml2(GOOD) } }], ["no website file", { tomlText: undefined }], ["a ledger Domain that isn't text", { ledgerDomainHex: 12345 }]])
  await attack("no crash", `The check is called with ${what}`, async () => { try { return (await check2(world2({ entries: S2.map(a => [a, 1]) }), o)).ok; } catch (_) { return true; } });

await attack("website file", "The thief's address is listed under the key ADDRESS (capitals), which every standard reader would skip", async () => oa.verifyOfficialAddress(THIEF, { tomlText: `[[ACCOUNTS]]\nADDRESS = "${THIEF}"\n`, ledgerDomainHex: hex(DOMAIN2), expectedDomain: DOMAIN2 }).ok);
await attack("website file", "A real entry is turned into the thief's by a second, capitalised Address line in the same table", async () => oa.parseTomlAccounts(`[[ACCOUNTS]]\naddress = "${GOOD}"\nAddress = "${THIEF}"\n`).some(a => a.address === THIEF));
await attack("website file", "A testnet entry is made to count for mainnet by writing the key as NETWORK", async () => oa.verifyOfficialAddress(GOOD, { tomlText: `[[ACCOUNTS]]\naddress = "${GOOD}"\nNETWORK = "testnet"\n`, ledgerDomainHex: hex(DOMAIN2), expectedDomain: DOMAIN2, network: "testnet" }).ok);
await control("The standard lowercase file still reads, with a network line", async () => oa.verifyOfficialAddress(GOOD, { tomlText: `[[ACCOUNTS]]\naddress = "${GOOD}"\nnetwork = "testnet"\n`, ledgerDomainHex: hex(DOMAIN2), expectedDomain: DOMAIN2, network: "testnet" }).ok
  && !oa.verifyOfficialAddress(GOOD, { tomlText: `[[ACCOUNTS]]\naddress = "${GOOD}"\nnetwork = "testnet"\n`, ledgerDomainHex: hex(DOMAIN2), expectedDomain: DOMAIN2 }).ok);
/* the three legs of the standalone check, each on its own (the review found each could be deleted unnoticed) */
await attack("three legs", "The address isn't in the website's file at all", async () => oa.verifyOfficialAddress(GOOD, { tomlText: toml2(OLD), ledgerDomainHex: hex(DOMAIN2), expectedDomain: DOMAIN2 }).ok);
await attack("three legs", "The account's Domain on the ledger names a different website", async () => oa.verifyOfficialAddress(GOOD, { tomlText: toml2(GOOD), ledgerDomainHex: hex("evil.example"), expectedDomain: DOMAIN2 }).ok);
await attack("three legs", "The file lists the address for testnet only and it is checked for mainnet", async () => oa.verifyOfficialAddress(GOOD, { tomlText: toml2(GOOD) + 'network = "testnet"\n', ledgerDomainHex: hex(DOMAIN2), expectedDomain: DOMAIN2 }).ok);
await attack("three legs", "The root's master key is still switched on", async () => { const c = world2({ entries: S2.map(a => [a, 1]) }), r = c.request; c.request = async q => q.command === "account_info" ? { result: { account_data: { Account: q.account, Flags: 0 } } } : r(q); return (await check2(c)).ok; });
await attack("three legs", "The root has never published a list", async () => (await check2(world2({ entries: S2.map(a => [a, 1]), listTxs: [] }))).ok);
await attack("three legs", "The only list was sent TO the root by someone else", async () => (await check2(world2({ entries: S2.map(a => [a, 1]), listTxs: [pub([GOOD], 200, { from: THIEF })] }))).ok);

const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-84 official-address attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
process.exit(t || b ? 1 : 0);
