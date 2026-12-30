// SPDX-License-Identifier: Apache-2.0
// Part of XRPL Building Blocks (open tools for transparent organizations on the XRP Ledger). Standalone: copy this one file. No dependencies.
/* Official addresses: stop a hacked or fake donation page from swapping in a thief's address.

   The organization publishes its real addresses in TWO independent places:
   1. its website's /.well-known/xrp-ledger.toml file (the XRPL's standard way for a domain to list its accounts), and
   2. each account's own Domain field on the ledger, pointing back to that website.
   A donation page (or a wallet) only accepts an address that appears in BOTH and whose Domain matches the site.
   That alone is NOT enough: anyone can set their own account's Domain to any name, so an attacker who controls only
   the website can list his address and claim the domain. The fix: the organization's ROOT account (its board-signed
   treasury) publishes the official list on the ledger. verifyAgainstRoot() accepts an address only if that list has
   it, so an attacker would need the board's keys, not just the website. The root address must be built into the app
   (pinnedRoots), never read from the site, and is checked on the ledger too (see rootStatus). */

/** Minimal parser for the [[ACCOUNTS]] tables in an xrp-ledger.toml file. */
export function parseTomlAccounts(text) {
  const out = []; let cur = null, long = null;
  for (const raw of text.split(/\r?\n/)) {
    // round 85: text inside a """long string""" is just text, even if it looks like an account entry
    if (long) { if (raw.includes(long)) long = null; continue; }
    const q = /^\s*#/.test(raw) ? null : raw.match(/"""|'''/);
    if (q) { if (raw.split(q[0]).length % 2 === 0) long = q[0]; continue; }
    const line = raw.replace(/#.*$/, "").trim(); if (!line) continue;
    if (line === "[[ACCOUNTS]]") { cur = Object.create(null); out.push(cur); continue; }   // keys come from a website: no built-in names
    if (line.startsWith("[")) { cur = null; continue; }
    const m = line.match(/^([A-Za-z_]+)\s*=\s*"([^"]*)"$/); if (m && cur) cur[m[1]] = m[2];   // keys are case-sensitive in TOML: ADDRESS is not address, and every other parser would skip it (outside review, Dec 24)
  }
  return out.filter(a => a.address);
}
/** Ledger Domain fields are hex; decode to text. */
export const domainFromHex = hex => { try { return decodeURIComponent(hex.replace(/../g, "%$&")); } catch (_) { return ""; } };
/** Two of the three checks: the website's file and the Domain the CALLER says the account has. NOT enough on its own: whoever
    controls the website can pass both. A donation page or wallet runs verifyAgainstRoot (below), which includes this. */
/* network: the network the address will be used on ("main", "testnet", …). An entry the file marks for another network
   doesn't count, so a Testnet address can't be passed off for real donations. Entries without a network are mainnet. */
export function verifyOfficialAddress(address, { tomlText, ledgerDomainHex, expectedDomain, network = "main" } = {}) {
  // an empty expected domain used to "match" an account with no Domain at all
  if (typeof address !== "string" || !address || typeof expectedDomain !== "string" || !expectedDomain.trim() || typeof network !== "string" || !network)
    return { ok: false, problems: ["the check needs the address, the organization's domain and the network"] };
  const listed = parseTomlAccounts(typeof tomlText === "string" ? tomlText : "").some(a => a.address === address && (a.network || "main").toLowerCase() === network.toLowerCase());
  const domain = domainFromHex(typeof ledgerDomainHex === "string" ? ledgerDomainHex : "").toLowerCase();
  const problems = [];
  if (!listed) problems.push("address isn't listed in the organization's xrp-ledger.toml");
  if (domain !== expectedDomain.toLowerCase()) problems.push(`the account's Domain on the ledger is "${domain || "(none)"}", not ${expectedDomain}`);
  return { ok: problems.length === 0, problems };
}

/** The root account publishes the official list (sign with the board's multisig in production). */
export const officialListMemo = addresses => [{ Memo: { MemoData: [...new TextEncoder().encode(JSON.stringify({ t: "official-accounts", a: addresses }))].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase() } }];
/** Newest official list sent by the root account itself. */
/* Outside review (Dec 24): revoking an address only works if everyone finds the NEWEST list, and the finder trusted
   three things it shouldn't have. It read only the first memo of each transaction, so a newer list in a later memo
   was skipped and the older list (revoked address included) won. It returned the first list in whatever order the
   server sent the history, so a server answering oldest-first brought the old list back. And it accepted entries that
   weren't marked validated or carried no result. Now every memo is read, every page is read to the end, and the newest
   list is chosen by where it sits on the ledger (ledger number, then position in that ledger), not by the order the
   server happened to use. Entries without a validated success are ignored. */
const listsIn = tx => { const out = [];
  for (const m of Array.isArray(tx.Memos) ? tx.Memos : []) { try { const j = JSON.parse(domainFromHex(m.Memo.MemoData)); if (j && j.t === "official-accounts" && Array.isArray(j.a) && j.a.every(x => typeof x === "string")) out.push(j.a); } catch (_) { /* not the list */ } }
  return out; };
function newestList(entries, rootAddress) {
  let best = null;
  for (const t of entries) {
    const tx = t.tx_json || t.tx; if (!tx || tx.Account !== rootAddress || !tx.Memos) continue;   // only what the root itself sent
    if (t.validated !== true || !t.meta || t.meta.TransactionResult !== "tesSUCCESS") continue;   // only a validated success counts
    const lists = listsIn(tx); if (!lists.length) continue;
    const li = Number(t.ledger_index ?? tx.ledger_index), ix = Number(t.meta.TransactionIndex);
    if (!Number.isSafeInteger(li) || li < 1) continue;   // can't be placed on the ledger: can't be called newest
    // two different lists in one transaction: nobody can say which one the root meant
    if (lists.some(l => JSON.stringify(l) !== JSON.stringify(lists[0]))) throw new Error("the root account published two different official lists in one transaction (fail closed)");
    const at = [li, Number.isSafeInteger(ix) ? ix : -1];
    if (!best || at[0] > best.at[0] || (at[0] === best.at[0] && at[1] > best.at[1])) best = { at, list: lists[0] };
    else if (at[0] === best.at[0] && at[1] === best.at[1] && JSON.stringify(lists[0]) !== JSON.stringify(best.list)) throw new Error("two different official lists claim the same place on the ledger (fail closed)");
  }
  return best ? best.list : null;
}
export async function officialListOnLedger(client, rootAddress, maxPages = 50) {
  let marker; const all = [];   // page through everything, so dust spam can't push the real list out of view
  for (let i = 0; i < maxPages; i++) {
    let r; try { r = await client.request(marker === undefined ? { command: "account_tx", account: rootAddress, limit: 200 } : { command: "account_tx", account: rootAddress, limit: 200, marker }); }
    catch (e) { if (e && e.historyTooLong === true) break; throw e; }   // several servers page on their own: same way out
    all.push(...(r.result.transactions || []));
    marker = r.result.marker; if (!marker) return newestList(all, rootAddress);
  }
  // outside round (Dec 22): past the read limit (strangers can fill any history), the root's own chain is read. This
  // file stays standalone: own-newest.js (and own-chain.js) are loaded only here; without them this fails closed
  const ownNewestOr = (await import("./own-newest.js")).ownNewestOr;
  return newestList(await ownNewestOr(client, rootAddress, "the root account's history is too long to find its official list"), rootAddress);
}
/* The root address itself must NEVER come from the website: in a DNS hijack (Squarespace, July 2024) the attacker
   controls the whole site and can name his own "root". Put the real root in your app's own code and pass it as
   pinnedRoots. As a second line of defense the root is also checked on the ledger: it must be a multisig account (at
   least 3 signers, quorum of 2 or more) with its master key switched off, and at least 90 days old, which a root made
   during a hijack can't be. */
export const ROOT_RULES = { minAgeDays: 90, minSigners: 3, minQuorum: 2 };   // minQuorum: the fewest PEOPLE who can sign, not the quorum number
/** The fewest signers whose weights together reach the quorum: a "4-of-7" list where one signer has weight 4 is really 1. */
export function fewestSigners(signerList) {
  // people are counted, not lines: an account named twice counts once (its largest weight), and a signer with weight 0
  // can never sign, so it is nobody (outside review, Dec 24: one account listed three times passed as a board of three)
  const by = new Map(); for (const e of signerList.SignerEntries || []) { const x = (e && e.SignerEntry) || e || {}, wt = Number(x.SignerWeight); if (Number.isFinite(wt) && wt > 0) by.set(x.Account, Math.max(by.get(x.Account) || 0, wt)); }
  const w = [...by.values()].sort((a, b) => b - a);
  const q = Number(signerList.SignerQuorum) || 0; if (q <= 0) return 0;
  let sum = 0; for (let i = 0; i < w.length; i++) { sum += w[i]; if (sum >= q) return i + 1; }
  return Infinity;   // the quorum can't be reached at all: nobody can sign (not our problem to flag here)
}
/** How many different accounts in a signer list can actually sign (weight above 0). */
export const realSigners = signerList => new Set((signerList.SignerEntries || []).map(e => (e && e.SignerEntry) || e || {}).filter(x => typeof x.Account === "string" && Number(x.SignerWeight) > 0).map(x => x.Account)).size;
export async function rootStatus(client, rootAddress, rules = ROOT_RULES) {
  const problems = []; let now = null, seq = null;
  try { const r = (await client.request({ command: "ledger", ledger_index: "validated" })).result, l = r.ledger || {};
    const index = Number(r.ledger_index ?? l.ledger_index), time = Number(l.close_time);
    if (r.validated !== true || !Number.isSafeInteger(index) || !Number.isSafeInteger(time)) throw new Error("not validated");
    if (Math.abs(Date.now() / 1000 - 946684800 - time) > 3600) problems.push("this device's clock and the ledger's are more than an hour apart: one of them is wrong");
    now = { index, time }; }
  catch (_) { problems.push("couldn't read the ledger's own clock"); }
  try { const info = (await client.request({ command: "account_info", account: rootAddress, ledger_index: "validated" })).result, d = info.account_data;
    if (info.validated !== true || !d || d.Account !== rootAddress) { problems.push("the root account's settings weren't answered from a validated ledger"); return problems; }
    seq = Number(d.Sequence);
    if (!((Number(d.Flags) || 0) & 0x00100000)) problems.push("the root account's master key is still on (a real root is board-controlled only)");
    if (d.RegularKey) problems.push("the root account has a regular key, which can sign alone (a real root is board-controlled only)"); }
  catch (_) { problems.push("the root account doesn't exist on this network"); return problems; }
  try { const so = (await client.request({ command: "account_objects", account: rootAddress, type: "signer_list", ledger_index: "validated" })).result, sl = so.validated === true ? (so.account_objects || [])[0] : null;
    if (!sl || realSigners(sl) < rules.minSigners || fewestSigners(sl) < rules.minQuorum) problems.push(`the root account isn't controlled by a board (needs at least ${rules.minSigners} signers, and at least ${rules.minQuorum} of them to sign anything)`); }
  catch (_) { problems.push("couldn't read the root account's signers"); }
  try { const q = { command: "account_tx", account: rootAddress, limit: 1, forward: true };
    // several servers (ledger-quorum.js) read whole lists on their own, so they have their own way to give only the start
    const h = typeof client.firstPage === "function" && now ? await client.firstPage({ ...q, ledger_index_max: now.index }) : await client.request(q);
    const first = (h.result.transactions || [])[0], tx = first && first.validated === true ? first.tx_json || first.tx : null;
    // measured on the ledger's clock. An account that was deleted and made again keeps its old history, but starts over
    // with a sequence number no smaller than the ledger it was made in: one that recent isn't an old account (round 85)
    let ageDays = tx && Number.isFinite(tx.date) && now ? (now.time - tx.date) / 86400 : 0;
    if (now && Number.isSafeInteger(seq) && seq > 1 && seq > now.index - rules.minAgeDays * 86400 / 5) ageDays = Math.min(ageDays, Math.max(0, now.index - seq) * 4 / 86400);
    if (!(ageDays >= rules.minAgeDays)) problems.push(`the root account is only ${Math.max(0, Math.floor(ageDays))} days old (a real root is at least ${rules.minAgeDays}): possibly set up during a site takeover`); }
  catch (_) { problems.push("couldn't read when the root account was created"); }
  return problems;
}
/** A domain with ANY character outside plain ASCII letters, digits, hyphens and dots is refused as a possible look-alike:
    a Cyrillic "а" inside a Latin name, a name written entirely in Cyrillic ("рау" for "pay"), full-width letters, or an
    encoded (xn--) name. Real organizations that use a non-Latin domain should build that exact domain into the app. */
export function mixedScriptDomain(domain) {
  const d = String(domain);
  return !/^[A-Za-z0-9.-]+$/.test(d) || d.split(".").some(l => /^xn--/i.test(l));
}
const NETWORK_IDS = { main: 0, mainnet: 0, testnet: 1, devnet: 2 };
/** Full check: listed by the root account on the ledger AND in the toml AND Domain matches, and the root is genuine.
    The account's Domain is read from the ledger here (round 85: it used to be whatever the page passed in, and a hijacked
    page passes what it likes; ledgerDomainHex is ignored now). The server must also be on the network you name: pass
    networkId for one that isn't main, testnet or devnet.
    One server can lie about all of this at once. For real donations pass a client made of several servers run by
    different people: quorumClient([a, b]) from ledger-quorum.js. */
export async function verifyAgainstRoot(client, address, { rootAddress, pinnedRoots = null, tomlText, expectedDomain, network = "main", networkId = null, rootRules = ROOT_RULES }) {
  let ledgerDomainHex = "", unread = null;
  try { const r = (await client.request({ command: "account_info", account: address, ledger_index: "validated" })).result;
    if (r.validated !== true || !r.account_data || r.account_data.Account !== address) throw new Error("not from a validated ledger");
    ledgerDomainHex = r.account_data.Domain || ""; }
  catch (e) { unread = "couldn't read this account from the ledger, so its Domain isn't known"; }
  const base = verifyOfficialAddress(address, { tomlText, ledgerDomainHex, expectedDomain, network });
  const problems = [...base.problems]; if (unread) problems.push(unread);
  const wantNet = networkId ?? NETWORK_IDS[String(network).toLowerCase()];
  try { const id = ((await client.request({ command: "server_info" })).result.info || {}).network_id;
    if (!Number.isInteger(wantNet)) problems.push(`"${network}" isn't a network this check knows: pass its networkId`);
    else if (id !== wantNet) problems.push(`the server is on network ${id ?? "unknown"}, not ${network}: an address checked there says nothing about ${network}`); }
  catch (_) { problems.push("couldn't tell which network the server is on"); }
  if (mixedScriptDomain(expectedDomain)) problems.push(`"${expectedDomain}" mixes alphabets or uses an encoded name: it may be a look-alike of a real domain`);
  if (!Array.isArray(pinnedRoots) || !pinnedRoots.length) problems.push("no root account is built into this app (pinnedRoots), so a taken-over website could name its own root: refused");
  else if (!pinnedRoots.includes(rootAddress)) problems.push("that isn't the organization's root account as built into this app: the website may have been taken over");
  problems.push(...await rootStatus(client, rootAddress, rootRules));
  // a read that fails (a flooded history with no usable own-chain, two lists that disagree, a server error) is a refusal
  // with a reason, never an exception the page forgot to catch (outside review, Dec 24)
  let list = null, readFailed = false;
  try { list = await officialListOnLedger(client, rootAddress); } catch (e) { readFailed = true; problems.push(`couldn't read the root account's official list: ${e && e.message ? e.message : "the read failed"}`); }
  if (readFailed) return { ok: false, problems };
  if (!list) problems.push("the organization's root account hasn't published an official list on the ledger");
  else if (!list.includes(address)) problems.push("address isn't in the official list published by the organization's root account");
  return { ok: problems.length === 0, problems };
}
