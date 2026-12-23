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
  const out = []; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim(); if (!line) continue;
    if (line === "[[ACCOUNTS]]") { cur = Object.create(null); out.push(cur); continue; }   // keys come from a website: no built-in names
    if (line.startsWith("[")) { cur = null; continue; }
    const m = line.match(/^([A-Za-z_]+)\s*=\s*"([^"]*)"$/); if (m && cur) cur[m[1].toLowerCase()] = m[2];
  }
  return out.filter(a => a.address);
}
/** Ledger Domain fields are hex; decode to text. */
export const domainFromHex = hex => { try { return decodeURIComponent(hex.replace(/../g, "%$&")); } catch (_) { return ""; } };
/** The check a donation page runs before showing or using an address. */
/* network: the network the address will be used on ("main", "testnet", …). An entry the file marks for another network
   doesn't count, so a Testnet address can't be passed off for real donations. Entries without a network are mainnet. */
export function verifyOfficialAddress(address, { tomlText, ledgerDomainHex, expectedDomain, network = "main" }) {
  const listed = parseTomlAccounts(tomlText || "").some(a => a.address === address && (a.network || "main").toLowerCase() === network.toLowerCase());
  const domain = domainFromHex(ledgerDomainHex || "").toLowerCase();
  const problems = [];
  if (!listed) problems.push("address isn't listed in the organization's xrp-ledger.toml");
  if (domain !== expectedDomain.toLowerCase()) problems.push(`the account's Domain on the ledger is "${domain || "(none)"}", not ${expectedDomain}`);
  return { ok: problems.length === 0, problems };
}

/** The root account publishes the official list (sign with the board's multisig in production). */
export const officialListMemo = addresses => [{ Memo: { MemoData: [...new TextEncoder().encode(JSON.stringify({ t: "official-accounts", a: addresses }))].map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase() } }];
/** Newest official list sent by the root account itself. */
export async function officialListOnLedger(client, rootAddress, maxPages = 50) {
  let marker;   // page through everything, so dust spam can't push the real list out of view
  for (let i = 0; i < maxPages; i++) {
    const r = await client.request({ command: "account_tx", account: rootAddress, limit: 200, marker });
    for (const t of r.result.transactions || []) {
      const tx = t.tx_json || t.tx; if (!tx || tx.Account !== rootAddress || !tx.Memos) continue;   // only what the root itself sent
      if (t.meta && t.meta.TransactionResult && t.meta.TransactionResult !== "tesSUCCESS") continue;
      try { const m = JSON.parse(domainFromHex(tx.Memos[0].Memo.MemoData)); if (m.t === "official-accounts" && Array.isArray(m.a)) return m.a; } catch (_) {}
    }
    marker = r.result.marker; if (!marker) break;
  }
  if (marker) {
    // outside round (Dec 22): past the read limit (strangers can fill any history), the root's own chain is read. This
    // file stays standalone: own-newest.js (and own-chain.js) are loaded only here; without them this fails closed
    const ownNewestOr = (await import("./own-newest.js")).ownNewestOr;
    for (const t of await ownNewestOr(client, rootAddress, "the root account's history is too long to find its official list")) {
      const tx = t.tx_json; if (!tx.Memos || t.meta.TransactionResult !== "tesSUCCESS") continue;
      try { const m = JSON.parse(domainFromHex(tx.Memos[0].Memo.MemoData)); if (m.t === "official-accounts" && Array.isArray(m.a)) return m.a; } catch (_) { /* not the list */ }
    }
  }
  return null;
}
/* The root address itself must NEVER come from the website: in a DNS hijack (Squarespace, July 2024) the attacker
   controls the whole site and can name his own "root". Put the real root in your app's own code and pass it as
   pinnedRoots. As a second line of defense the root is also checked on the ledger: it must be a multisig account (at
   least 3 signers, quorum of 2 or more) with its master key switched off, and at least 90 days old, which a root made
   during a hijack can't be. */
export const ROOT_RULES = { minAgeDays: 90, minSigners: 3, minQuorum: 2 };   // minQuorum: the fewest PEOPLE who can sign, not the quorum number
/** The fewest signers whose weights together reach the quorum: a "4-of-7" list where one signer has weight 4 is really 1. */
export function fewestSigners(signerList) {
  const w = (signerList.SignerEntries || []).map(e => Number((e.SignerEntry || e).SignerWeight) || 0).sort((a, b) => b - a);
  const q = Number(signerList.SignerQuorum) || 0; if (q <= 0) return 0;
  let sum = 0; for (let i = 0; i < w.length; i++) { sum += w[i]; if (sum >= q) return i + 1; }
  return Infinity;   // the quorum can't be reached at all: nobody can sign (not our problem to flag here)
}
export async function rootStatus(client, rootAddress, rules = ROOT_RULES) {
  const problems = [];
  try { const d = (await client.request({ command: "account_info", account: rootAddress, ledger_index: "validated" })).result.account_data;
    if (!((Number(d.Flags) || 0) & 0x00100000)) problems.push("the root account's master key is still on (a real root is board-controlled only)");
    if (d.RegularKey) problems.push("the root account has a regular key, which can sign alone (a real root is board-controlled only)"); }
  catch (_) { problems.push("the root account doesn't exist on this network"); return problems; }
  try { const sl = ((await client.request({ command: "account_objects", account: rootAddress, type: "signer_list", ledger_index: "validated" })).result.account_objects || [])[0];
    if (!sl || (sl.SignerEntries || []).length < rules.minSigners || fewestSigners(sl) < rules.minQuorum) problems.push(`the root account isn't controlled by a board (needs at least ${rules.minSigners} signers, and at least ${rules.minQuorum} of them to sign anything)`); }
  catch (_) { problems.push("couldn't read the root account's signers"); }
  try { const first = ((await client.request({ command: "account_tx", account: rootAddress, limit: 1, forward: true })).result.transactions || [])[0];
    const tx = first && (first.tx_json || first.tx), ageDays = tx && tx.date != null ? (Date.now() / 1000 - (tx.date + 946684800)) / 86400 : 0;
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
/** Full check: listed by the root account on the ledger AND in the toml AND Domain matches, and the root is genuine. */
export async function verifyAgainstRoot(client, address, { rootAddress, pinnedRoots = null, tomlText, ledgerDomainHex, expectedDomain, network = "main", rootRules = ROOT_RULES }) {
  const base = verifyOfficialAddress(address, { tomlText, ledgerDomainHex, expectedDomain, network });
  const problems = [...base.problems];
  if (mixedScriptDomain(expectedDomain)) problems.push(`"${expectedDomain}" mixes alphabets or uses an encoded name: it may be a look-alike of a real domain`);
  if (!Array.isArray(pinnedRoots) || !pinnedRoots.length) problems.push("no root account is built into this app (pinnedRoots), so a taken-over website could name its own root: refused");
  else if (!pinnedRoots.includes(rootAddress)) problems.push("that isn't the organization's root account as built into this app: the website may have been taken over");
  problems.push(...await rootStatus(client, rootAddress, rootRules));
  const list = await officialListOnLedger(client, rootAddress);
  if (!list) problems.push("the organization's root account hasn't published an official list on the ledger");
  else if (!list.includes(address)) problems.push("address isn't in the official list published by the organization's root account");
  return { ok: problems.length === 0, problems };
}
