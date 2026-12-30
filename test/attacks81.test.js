/* Round 81 (outside round, Dec 22): strangers filling the histories the blocks read. Checked on Testnet (Dec 22):
   with Deposit Authorization and every "disallow incoming" setting on, other people can still add EscrowCreate and
   CredentialCreate/CredentialDelete to an account's history for a few drops each. The blocks page through a history
   and stop (fail closed) past a limit, so anyone could stall a treasury (no proposal could be checked or run), hide a
   lapsed board member for ever, blank an organization's official list, or keep a checker's approval from being found.
   Now, past the limit, the account's own chain of transactions is read (own-chain.js, own-newest.js), for accounts
   that turned AccountTxnID on as their very first transaction. Tested first on the code as it was. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import { randomBytes } from "node:crypto";
import * as gg from "../blocks/governance-gate.js";
import * as bm from "../blocks/board-multisig.js";
import * as oa from "../blocks/official-addresses.js";
import * as pe from "../blocks/proof-escrow.js";
import * as pgp from "../blocks/proof-gated-payout.js";
import * as pod from "../blocks/proof-of-delivery.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const hex = n => randomBytes(n).toString("hex").toUpperCase();
const memo = obj => [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify(obj)) } }];

/* A small ledger with real signed transactions: accounts made the way the faucet does (first sequence = the ledger
   that created them), AccountTxnID as measured on Testnet, reads at a past ledger, lookup by hash, a stranger's
   flood, and account_tx newest first unless forward (pages of `limit`, with a marker). Ledger close times sit just
   before this computer's clock, so the blocks' time windows (which use it) cover them. */
function ledger() {
  let L = 1000; const BASE = Math.floor(Date.now() / 1000) - 946684800 - 400000;
  const close = l => BASE + l * 4, hist = [], acct = new Map(), snaps = [];
  const snap = a => snaps.push([L, a, { seq: acct.get(a).seq, atid: acct.get(a).atid }]);
  const err = m => Object.assign(new Error(m), { data: { error: m } });
  const c = {
    hist,
    /** Time passes: n ledgers close (4 seconds each). */
    skip(n) { L += n; },
    now: () => (close(L) + 946684800) * 1000,
    fund(address) { L++; acct.set(address, { seq: L }); hist.push({ tx_json: { TransactionType: "Payment", Account: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh", Destination: address, Amount: "100000000", date: close(L) },
      meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0, AffectedNodes: [{ CreatedNode: { LedgerEntryType: "AccountRoot", NewFields: { Account: address, Sequence: L } } }] }, hash: hex(32), ledger_index: L, validated: true }); snap(address); },
    /** The account sends a transaction (signed for real, so its hash checks out). link: name the prior (AccountTxnID). */
    send(w, tx, { link = false } = {}) {
      const a = acct.get(w.address); L++;
      const full = { ...tx, Account: w.address, Fee: "12", Sequence: a.seq, LastLedgerSequence: L + 20, ...(link && a.atid !== undefined ? { AccountTxnID: a.atid } : {}) };
      const { tx_blob, hash } = w.sign(full), j = xrpl.decode(tx_blob);
      hist.push({ tx_json: { ...j, date: close(L) }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, hash, ledger_index: L, validated: true });
      a.seq++; if (a.atid !== undefined) a.atid = hash;
      if (tx.TransactionType === "AccountSet" && tx.SetFlag === 5 && a.atid === undefined) a.atid = "0".repeat(64);
      if (tx.TransactionType === "AccountSet" && tx.ClearFlag === 5) delete a.atid;
      snap(w.address); return hash;
    },
    flood(account, n) { L++; for (let i = 0; i < n; i++) hist.push({ tx_json: { TransactionType: i % 2 ? "CredentialDelete" : "CredentialCreate", Account: "rrrrrrrrrrrrrrrrrrrrBZbvji", Subject: account, CredentialType: "4A554E4B", date: close(L) },
      meta: { TransactionResult: "tesSUCCESS", TransactionIndex: i }, hash: hex(32), ledger_index: L, validated: true }); },
    lie: null, nfts: new Map(), escrows: new Map(),
    async request(q) {
      if (c.lie) { const r = await c.lie(q); if (r !== undefined) return r; }
      if (q.command === "server_info") return { result: { info: { network_id: 1, complete_ledgers: `1-${L}` } } };
      if (q.command === "ledger") return { result: { validated: true, ledger_index: L, ledger: { ledger_index: String(L), close_time: close(L) } } };
      if (q.command === "account_info") {
        const a = acct.get(q.account); if (!a) throw err("actNotFound");
        let v = { seq: a.seq, atid: a.atid };
        if (Number.isInteger(q.ledger_index) && q.ledger_index < L) { const s = snaps.filter(([l, x]) => x === q.account && l <= q.ledger_index).pop(); if (!s) throw err("actNotFound"); v = s[2]; }
        return { result: { validated: true, account_data: { Account: q.account, Sequence: v.seq, Flags: 0, ...(v.atid !== undefined ? { AccountTxnID: v.atid } : {}) } } };
      }
      if (q.command === "account_nfts") return { result: { validated: true, account_nfts: c.nfts.get(q.account) || [] } };
      if (q.command === "account_objects") return { result: { validated: true, account_objects: [] } };
      if (q.command === "ledger_entry" && q.escrow) { const n = c.escrows.get(`${q.escrow.owner}:${q.escrow.seq}`); if (!n) throw err("entryNotFound"); return { result: { validated: true, node: n } }; }
      if (q.command === "tx") { const h = hist.find(x => x.hash === q.transaction); if (!h) throw err("txnNotFound"); return { result: { ...h, tx_json: { ...h.tx_json } } }; }
      if (q.command === "account_tx") {
        let list = hist.filter(h => [h.tx_json.Account, h.tx_json.Destination, h.tx_json.Subject, h.tx_json.Owner].includes(q.account) && (!(q.ledger_index_max > 0) || h.ledger_index <= q.ledger_index_max));
        if (!q.forward) list = [...list].reverse();
        const start = q.marker ? Number(q.marker) : 0, lim = q.limit || 200;
        return { result: { transactions: list.slice(start, start + lim).map(h => ({ ...h, tx_json: { ...h.tx_json } })), ...(start + lim < list.length ? { marker: String(start + lim) } : {}) } };
      }
      throw new Error("test ledger: unsupported " + q.command);
    },
  };
  return c;
}
/** A funded account that turned the chain on first (or not, with chain: false). */
const account = (c, { chain = true } = {}) => { const w = xrpl.Wallet.generate(); c.fund(w.address); if (chain) c.send(w, { TransactionType: "AccountSet", SetFlag: 5 }); return w; };
const BIG = 10200;   // past every read limit used below

// --- the treasury: has this proposal run? when was it posted? what left recently? who are its recipients? ---
{
  const c = ledger(), t = account(c), pay = { TransactionType: "Payment", Account: t.address, Destination: xrpl.Wallet.generate().address, Amount: "5000000" };
  const proposal = await gg.createProposal(pay, { reason: "Well repair" }), pid = proposal.id;   // a real one: a bare id doesn't count as posted since round 85
  c.send(t, { TransactionType: "AccountSet", Memos: gg.proposalMemo(proposal) });
  c.send(t, { ...pay, Memos: gg.execMemo(pid) });
  c.send(t, { TransactionType: "AccountSet", Memos: gg.recipientsMemo({ add: ["rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY"] }) });
  const truth = { ran: await gg.executedOnLedger(c, t.address, pid, { pages: 2 }), posted: await gg.proposalPostedAt(c, t.address, pid, { pages: 2 }),
    out: JSON.stringify(await gg.outflowFromLedger(c, t.address, 30, Date.now(), 2)), rec: [...await gg.recipientsFromLedger(c, t.address, { pages: 2, coolDays: 0 })].join() };
  c.flood(t.address, 600);
  await attack("flood", "A stranger fills the treasury's history: whether a proposal already ran can't be told (every payout stalls)", async () => {
    try { return (await gg.executedOnLedger(c, t.address, pid, { pages: 2 })) !== truth.ran; } catch (_) { return true; } });
  await attack("flood", "The same: when the proposal was posted can't be found (its waiting period never starts)", async () => (await gg.proposalPostedAt(c, t.address, pid, { pages: 2 })) !== truth.posted);
  await attack("flood", "The same: the last 30 days' outflow can't be totalled (no spend can be checked against the limit)", async () => {
    try { return JSON.stringify(await gg.outflowFromLedger(c, t.address, 30, Date.now(), 2)) !== truth.out; } catch (_) { return true; } });
  await attack("flood", "The same: an approved recipient's older addition falls out of the read, so it can't be paid", async () => [...await gg.recipientsFromLedger(c, t.address, { pages: 2, coolDays: 0 })].join() !== truth.rec);
  await control("The treasury's facts were there before the flood", async () => truth.ran === true && truth.posted > 0 && truth.rec.length > 0);
}
// --- the board: votes, and a lapsed member ---
{
  const c = ledger(), m = account(c), pid = hex(16), tr = xrpl.Wallet.generate().address;
  c.send(m, { TransactionType: "AccountSet", Memos: gg.voteMemo(pid, true) });
  c.flood(m.address, 25 * 200 + 50);
  await attack("flood", "A stranger fills a board member's history: the member's vote can't be read (fail closed: nothing passes)", async () => {
    try { return !(await gg.votesFromLedger(c, [m.address], pid)).some(v => v.approve); } catch (_) { return true; } });
  const c2 = ledger(), gone = account(c2);
  c2.send(gone, { TransactionType: "AccountSet", Memos: memo({ t: "board-alive", for: tr }) });
  c2.flood(gone.address, BIG);
  const later = Date.now() + 120 * 86400e3;   // 120 days on: the member hasn't sent a heartbeat since
  await attack("flood", "A board member that went silent fills its own history, and is never shown as lapsed (it can't be replaced)", async () => !(await gg.lapsedMembers(c2, [gone.address], tr, later, 60)).includes(gone.address));

  const c3 = ledger(), alive = account(c3); c3.send(alive, { TransactionType: "AccountSet", Memos: memo({ t: "board-alive", for: tr }) }); c3.flood(alive.address, BIG);
  await control("A member that did send a heartbeat recently isn't shown as lapsed past a flood", async () => !(await gg.lapsedMembers(c3, [alive.address], tr, Date.now(), 60)).includes(alive.address));
  // an old heartbeat, then 70 days later a flood inside the 60-day window: silence can't be proven from the pages
  const c4 = ledger(), plain = account(c4, { chain: false }), chained = account(c4);
  for (const w of [plain, chained]) c4.send(w, { TransactionType: "AccountSet", Memos: memo({ t: "board-alive", for: tr }) });
  c4.skip(1500000); for (const w of [plain, chained]) c4.flood(w.address, BIG);
  const lapsed = await gg.lapsedMembers(c4, [plain.address, chained.address], tr, c4.now() + 60e3, 60);
  await control("A member that never started its chain still counts as present past a flood (spam can't fake an absence)", async () => !lapsed.includes(plain.address));
  await control("A member that did start its chain is shown as lapsed: its last heartbeat is older than the window", async () => lapsed.includes(chained.address));
  const lapsedB = await bm.lapsedFromLedger(c4, [plain.address, chained.address], tr, { nowMs: c4.now() + 60e3, days: 60, pages: 20 });
  await attack("flood", "Through the board's own check: a silent member whose history is filled inside the window is never shown as lapsed", async () => !lapsedB.includes(chained.address));
  await control("The board's own check still counts a member that never started its chain as present", async () => !lapsedB.includes(plain.address));
}
// --- the official list, and a checker's approval ---
{
  const c = ledger(), root = account(c), list = [xrpl.Wallet.generate().address, xrpl.Wallet.generate().address];
  c.send(root, { TransactionType: "AccountSet", Memos: oa.officialListMemo(list) });
  c.flood(root.address, 600);
  await attack("flood", "A stranger fills the root's history: the official list reads as missing (every address shows as unofficial)", async () => JSON.stringify(await oa.officialListOnLedger(c, root.address, 2)) !== JSON.stringify(list));
  const v = account(c), owner = xrpl.Wallet.generate().address, share = { x: 1, y: hex(32) };
  c.send(v, { TransactionType: "AccountSet", Memos: memo({ t: "pe-ok", o: owner, q: 7, p: hex(32), x: share.x, y: share.y }) });
  c.flood(v.address, 600);
  await attack("flood", "A stranger fills a checker's history: its approval of a release can't be found", async () => !(await pe.collectAttestations(c, { owner, sequence: 7, verifiers: [v.address], pages: 2 })).length);
}
// --- trades, proofs, a reused escrow secret, and a payer's earlier payment ---
{
  const c = ledger(), t = account(c);
  c.send(t, { TransactionType: "OfferCreate", TakerGets: "7000000", TakerPays: { currency: "USD", issuer: "rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY", value: "1" } });
  const truth = JSON.stringify(await gg.tradedFromLedger(c, t.address, 30, Date.now(), 2)); c.flood(t.address, 600);
  await attack("flood", "A stranger fills the treasury's history: the last 30 days' trades can't be totalled (no trade can be checked)", async () => {
    try { return JSON.stringify(await gg.tradedFromLedger(c, t.address, 30, Date.now(), 2)) !== truth; } catch (_) { return true; } });
  const org = account(c), rec = { id: "D-1", pa: xrpl.Wallet.generate().address };
  c.send(org, { TransactionType: "NFTokenMint", NFTokenTaxon: pod.TAXON_PROOF, URI: xrpl.convertStringToHex(JSON.stringify(rec)) });
  const proofs = JSON.stringify((await pod.readProofHistory(c, org.address, { maxPages: 2 })).map(p => p.record)); c.flood(org.address, 600);
  await attack("flood", "A stranger fills an organization's history: its earlier proofs can't be read (a reused photo can't be caught)", async () => {
    try { return JSON.stringify((await pod.readProofHistory(c, org.address, { maxPages: 2 })).map(p => p.record)) !== proofs; } catch (_) { return true; } });
  const owner = account(c), cond = "A0258020" + hex(32) + "810120";
  c.send(owner, { TransactionType: "EscrowCreate", Destination: xrpl.Wallet.generate().address, Amount: "1000000", Condition: cond, CancelAfter: 900000000 });
  const seqB = c.hist.at(-1).tx_json.Sequence;
  c.send(owner, { TransactionType: "EscrowCreate", Destination: xrpl.Wallet.generate().address, Amount: "1000000", Condition: cond, CancelAfter: 900000000 });
  const seqA = c.hist.at(-1).tx_json.Sequence; c.escrows.set(`${owner.address}:${seqA}`, { LedgerEntryType: "Escrow", Condition: cond, index: hex(32) }); void seqB;
  const reuse = await pe.secretUsedOnlyHere(c, { owner: owner.address, sequence: seqA, condition: cond, pages: 2 }); c.flood(owner.address, 600);
  await attack("flood", "A stranger fills the organization's history: a checker can't confirm its secret is used only here, so nothing is approved", async () =>
    (await pe.secretUsedOnlyHere(c, { owner: owner.address, sequence: seqA, condition: cond, pages: 2 })) !== reuse);
  await control("A reused secret is still caught past the flood (the earlier escrow is the organization's own)", async () => /used this secret on another escrow/.test(reuse));
  const owner2 = account(c), cond2 = "A0258020" + hex(32) + "810120";
  c.send(owner2, { TransactionType: "EscrowCreate", Destination: xrpl.Wallet.generate().address, Amount: "1000000", Condition: cond2, CancelAfter: 900000000 });
  const s2 = c.hist.at(-1).tx_json.Sequence; c.escrows.set(`${owner2.address}:${s2}`, { LedgerEntryType: "Escrow", Condition: cond2, index: hex(32) }); c.flood(owner2.address, 600);
  await control("A secret used only once reads as fine past a flood", async () => (await pe.secretUsedOnlyHere(c, { owner: owner2.address, sequence: s2, condition: cond2, pages: 2 })) === null);
  // the payer's earlier payment for the same proof
  const issuer = xrpl.Wallet.generate().address, partner = xrpl.Wallet.generate().address, payer = account(c), nftId = hex(32);
  c.nfts.set(issuer, [{ NFTokenID: nftId, NFTokenTaxon: 7001, Issuer: issuer, URI: xrpl.convertStringToHex(JSON.stringify({ id: "D-9", pa: partner, s: 0 })) }]);
  const inv = await pgp.invoiceIdFor(nftId);
  c.send(payer, { TransactionType: "Payment", Destination: partner, Amount: "1000000", InvoiceID: inv });
  const again = payer.sign({ TransactionType: "Payment", Account: payer.address, Destination: partner, Amount: "1000000", InvoiceID: inv, Fee: "12", Sequence: 99, LastLedgerSequence: 999999 });
  const opts = { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: issuer, maxPages: 2, confirm: async () => true }, before = await pgp.verifyPayout(c, { proofNftId: nftId, blob: again.tx_blob }, opts);
  c.flood(payer.address, 600);
  await attack("flood", "A stranger fills the payer's history: the check for an earlier payment of this proof can't finish (every payout refused)", async () =>
    (await pgp.verifyPayout(c, { proofNftId: nftId, blob: again.tx_blob }, opts)).reason !== before.reason);
  await control("The second payment for the same proof is still refused past the flood", async () => /already paid/.test(before.reason) && /already paid/.test((await pgp.verifyPayout(c, { proofNftId: nftId, blob: again.tx_blob }, opts)).reason));
}
// --- a second escrow for a delivery that an earlier escrow already paid (released by someone else) ---
{
  const c = ledger(), org = account(c), partner = xrpl.Wallet.generate().address, pi = xrpl.Wallet.generate().address;
  const peMemo = memo({ t: "pe", d: "DEL-1", pi, mv: 100 });
  c.send(org, { TransactionType: "EscrowCreate", Destination: partner, Amount: "1000000", Condition: "A0258020" + hex(32) + "810120", CancelAfter: 900000000, Memos: peMemo });
  const first = c.hist.at(-1).tx_json.Sequence;
  c.hist.push({ tx_json: { TransactionType: "EscrowFinish", Account: xrpl.Wallet.generate().address, Owner: org.address, OfferSequence: first, date: c.hist.at(-1).tx_json.date },
    meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 1 }, hash: hex(32), ledger_index: c.hist.at(-1).ledger_index, validated: true });
  c.send(org, { TransactionType: "EscrowCreate", Destination: partner, Amount: "1000000", Condition: "A0258020" + hex(32) + "810120", CancelAfter: 900000000, Memos: peMemo });
  const second = c.hist.at(-1); c.escrows.set(`${org.address}:${second.tx_json.Sequence}`, { LedgerEntryType: "Escrow", Destination: partner, PreviousTxnID: second.hash, index: hex(32) });
  const run = () => pe.checkEscrowDelivery(c, { requirePhoto: false, owner: org.address, sequence: second.tx_json.Sequence, confirm: async () => true, maxPages: 2 });
  const beforeFlood = await run(); c.flood(org.address, 600);
  await control("Unflooded, the second escrow is refused: the delivery was already paid", async () => /already paid/.test(beforeFlood.reason));
  await attack("flood", "Someone else released the first escrow, the organization's history is filled: the second escrow passes as the only one", async () => (await run()).ok === true);
  await control("Past the flood it's refused too (closed, and it can't be told whether it was released)", async () => { const r = await run(); return !r.ok && /can't be told|already paid|too long/.test(r.reason); });
}
// --- the new reading itself ---
{
  const c = ledger(), t = account(c), pid = hex(16);
  c.send(t, { TransactionType: "Payment", Destination: xrpl.Wallet.generate().address, Amount: "5000000", Memos: gg.execMemo(pid) });
  c.flood(t.address, 600);
  c.lie = async q => { if (q.command !== "tx") return undefined; const keep = c.lie; c.lie = null; try { const r = await c.request(q); const x = r.result.tx_json; return x.Memos ? { result: { ...r.result, tx_json: { ...x, Memos: gg.execMemo(hex(16)) } } } : r; } finally { c.lie = keep; } };
  await attack("reader", "Past a flood, the server swaps the proposal in a real transaction's exec memo, so it reads as never run (a second payout)", async () => {
    try { return (await gg.executedOnLedger(c, t.address, pid, { pages: 2 })) === false; } catch (_) { return false; } });
  c.lie = null;
  const t2 = account(c); const pid2 = hex(16);
  c.send(t2, { TransactionType: "Payment", Destination: xrpl.Wallet.generate().address, Amount: "5000000", Memos: gg.execMemo(pid2) });
  c.send(t2, { TransactionType: "AccountSet", ClearFlag: 5 }); c.send(t2, { TransactionType: "AccountSet", SetFlag: 5 });
  c.flood(t2.address, 600);
  await attack("reader", "The treasury switches its chain off and on, then is flooded: a payout from before reads as never run", async () => {
    try { return (await gg.executedOnLedger(c, t2.address, pid2, { pages: 2 })) === false; } catch (_) { return false; } });
  const t3 = account(c, { chain: false }); const pid3 = hex(16);
  c.send(t3, { TransactionType: "Payment", Destination: xrpl.Wallet.generate().address, Amount: "5000000", Memos: gg.execMemo(pid3) });
  c.flood(t3.address, 600);
  await control("A treasury that never started its chain still fails closed past a flood (no wrong answer)", async () => { try { await gg.executedOnLedger(c, t3.address, pid3, { pages: 2 }); return false; } catch (e) { return /fail closed/.test(e.message); } });
}
const through = results.filter(r => r !== "BLOCKED").length, broken = controls.filter(x => !x).length;
console.log(`\nRound 81 (floods): ${results.length} attacks: ${results.length - through} blocked, ${through} got through · ${controls.length} honest checks: ${controls.length - broken} work`);
if (through || broken) process.exit(1);
