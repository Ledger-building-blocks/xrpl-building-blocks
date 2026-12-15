// SPDX-License-Identifier: Apache-2.0
/* Ledger quorum: don't trust one server
   Every block reads the ledger through a "client". If that one server lies (it was hacked, or someone points your app
   at their own server), it can say a payment went through when it didn't, hide a setting, or invent a record.
   quorumClient() wraps two or more independent servers and is a drop-in replacement for a client:
   - every read is pinned to the same VALIDATED ledger on all servers (never the not-yet-final "current" one),
     and the answers must match, or the read stops with an error;
   - a transaction is submitted through the first server, then its final result is read back from the others,
     which must agree it was validated with the same result.
   - questions about a server itself (server_info, fee) can't be compared, so every server is asked, each must
     answer, all must be on the same network, and the first server's answer is used.
   Honest servers that keep different amounts of history can disagree on old account history; the read then stops
   (fail closed). Use servers that hold the history you need.
   Use servers run by different operators (e.g. xrplf.org, ripple.com, your own node). */
// Part of XRPL Building Blocks (open tools for transparent organizations on the XRP Ledger). Standalone: copy this one file.
// Needs: npm install xrpl   (tested with xrpl 5.4.0). Works in Node 18+ and modern browsers.

// commands that read ledger state at one ledger: pinned with ledger_index
const STATE = new Set(["account_info", "account_objects", "account_lines", "account_nfts", "account_currencies", "account_channels",
  "ledger_entry", "book_offers", "amm_info", "gateway_balances", "nft_sell_offers", "nft_buy_offers", "noripple_check", "deposit_authorized"]);
// fields that legitimately differ between honest servers (paging cursors, notices, connection details)
const VOLATILE = new Set(["warnings", "warning", "status", "id", "type", "api_version", "ledger_current_index", "marker", "limit",
  "ledger_hash", "_nodepref", "forwarded", "inLedger"]);
// questions about the server itself: answers differ between honest servers, so they are not compared field by field
const PER_SERVER = new Set(["server_info", "server_state", "fee", "ping", "ledger_current", "ledger_closed", "server_definitions", "feature", "manifest"]);
const networkOf = r => { const i = (r && r.result && (r.result.info || r.result.state)) || {}; return i.network_id == null ? null : Number(i.network_id); };
const canon = v => Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).filter(k => !VOLATILE.has(k)).sort().map(k => [k, canon(v[k])])) : v;
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

export function quorumClient(clients, { label = i => "server " + (i + 1) } = {}) {
  if (!Array.isArray(clients) || clients.length < 2) throw new Error("quorumClient needs at least two independent servers");
  if (clients.length > 8) throw new Error("quorumClient takes at most 8 servers");
  if (new Set(clients).size !== clients.length) throw new Error("quorumClient was given the same server twice: use independent servers");
  const urls = clients.map(c => c && c.url).filter(Boolean);
  if (new Set(urls).size !== urls.length) throw new Error("quorumClient was given the same server address twice: use independent servers");
  const [primary] = clients;
  async function validatedIndex() {
    const idx = await Promise.all(clients.map(async c => {
      const r = await c.request({ command: "ledger", ledger_index: "validated" });
      const n = Number(r.result.ledger_index ?? (r.result.ledger || {}).ledger_index);
      if (!Number.isInteger(n) || n <= 0) throw new Error("a server didn't report a validated ledger");
      return n; }));
    return Math.min(...idx);   // the newest ledger every server has validated
  }
  async function request(q) {
    if (["submit", "submit_multisigned", "sign", "sign_for"].includes(q.command)) return primary.request(q);
    if (PER_SERVER.has(q.command)) {
      const all = await Promise.all(clients.map((c, i) => c.request(q).catch(e => { throw new Error(`${label(i)} didn't answer ${q.command}: ${e && e.message || e}`); })));
      if (q.command === "server_info" || q.command === "server_state") {
        const nets = all.map(networkOf);
        for (let i = 1; i < nets.length; i++) if (nets[i] !== nets[0]) throw new Error(`servers disagree on which network they are on (${label(0)}: ${nets[0]}, ${label(i)}: ${nets[i]})`);
      }
      return all[0];
    }
    const query = { ...q };
    if (STATE.has(q.command) && (query.ledger_index == null || query.ledger_index === "current" || query.ledger_index === "validated" || query.ledger_index === "closed") && query.ledger_hash == null)
      query.ledger_index = await validatedIndex();
    if (q.command === "account_tx" && (query.ledger_index_max == null || query.ledger_index_max === -1)) {
      query.ledger_index_max = await validatedIndex(); delete query.ledger_index; }
    if (q.command === "ledger" && (query.ledger_index == null || ["current", "closed", "validated"].includes(query.ledger_index))) query.ledger_index = await validatedIndex();
    const answers = await Promise.all(clients.map(c => c.request(query).then(r => ({ ok: true, r }), e => ({ ok: false, e }))));
    const first = answers[0];
    for (let i = 1; i < answers.length; i++) {
      const a = answers[i];
      if (first.ok !== a.ok) throw new Error(`servers disagree on ${q.command}: ${label(0)} ${first.ok ? "answered" : "failed"}, ${label(i)} ${a.ok ? "answered" : "failed"}`);
      if (first.ok && !same(first.r.result, a.r.result)) throw new Error(`servers disagree on ${q.command} (${label(0)} vs ${label(i)}): stop and find out which one is wrong`);
    }
    if (q.command === "tx" && first.ok) for (const a of answers) if (a.r.result.validated !== true) throw new Error("transaction not validated on every server yet");
    if (!first.ok) throw first.e;
    return first.r;
  }
  async function confirmEverywhere(hash, expect) {
    for (let i = 1; i < clients.length; i++) {
      let t = null;
      for (let k = 0; k < 10 && !t; k++) { try { const r = await clients[i].request({ command: "tx", transaction: hash }); if (r.result.validated === true) t = r.result; } catch { /* not there yet: try again */ }
        if (!t) await new Promise(res => setTimeout(res, k < 2 ? 50 : 1000)); }
      if (!t) throw new Error(`${label(i)} can't confirm transaction ${hash}: check before trusting the result`);
      const code = (t.meta || {}).TransactionResult;
      if (code !== expect) throw new Error(`${label(i)} reports ${code} for ${hash}, but ${label(0)} said ${expect}: a server is lying`);
    }
  }
  async function submitAndWait(tx, opts) {
    const res = await primary.submitAndWait(tx, opts);
    const hash = res.result.hash || (res.result.tx_json || {}).hash;
    if (typeof hash !== "string" || !/^[0-9A-Fa-f]{64}$/.test(hash)) throw new Error("no transaction hash to confirm on the other servers");
    const expect = (res.result.meta || {}).TransactionResult;
    if (typeof expect !== "string") throw new Error("the first server gave no final result to confirm on the other servers");
    await confirmEverywhere(hash, expect);
    return res;
  }
  return {
    request, submitAndWait,
    autofill: (tx, n) => primary.autofill(tx, n),
    submit: (tx, opts) => primary.submit(tx, opts),
    getLedgerIndex: () => validatedIndex(),
    connect: async () => { for (const c of clients) if (typeof c.connect === "function" && !(typeof c.isConnected === "function" && c.isConnected())) await c.connect(); },
    disconnect: async () => { for (const c of clients) if (typeof c.disconnect === "function") await c.disconnect(); },
    isConnected: () => clients.every(c => typeof c.isConnected !== "function" || c.isConnected()),
    clients,
  };
}
