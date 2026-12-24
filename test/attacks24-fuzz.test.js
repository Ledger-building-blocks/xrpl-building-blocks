/* Round 24: fuzzing the address check (what a donation page trusts) and the escrow-terms check (what a delivery
   partner trusts). Random files, domains and escrows; every "ok" is checked against the rules written out here. */
import * as xrpl from "xrpl";
import * as official from "../blocks/official-addresses.js";
import * as pe from "../blocks/proof-escrow.js";
let seed = Number(process.env.SEED || 24);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, pick = a => a[Math.floor(rnd() * a.length)];
const holes = new Map(), hole = (k, ex) => { if (!holes.has(k)) holes.set(k, ex); };
const REAL = xrpl.Wallet.generate().address, THIEF = xrpl.Wallet.generate().address, hex = s => Buffer.from(s, "utf8").toString("hex");

/* 1. address check: ok only if the address is in an [[ACCOUNTS]] entry for mainnet AND the ledger Domain is exactly ours */
for (let i = 0; i < 4000; i++) {
  const lines = [], who = pick([REAL, THIEF]);
  if (rnd() < 0.3) lines.push("﻿# org file");
  const entries = 1 + Math.floor(rnd() * 3); const listedMain = new Set();
  for (let e = 0; e < entries; e++) {
    const head = pick(["[[ACCOUNTS]]", "[[ACCOUNTS]]  ", "[[accounts]]", "# [[ACCOUNTS]]", "[[PRINCIPALS]]"]), addr = pick([REAL, THIEF]), net = pick([null, "main", "testnet", "MAIN"]);
    const al = pick([`address = "${addr}"`, `address="${addr}"`, `# address = "${addr}"`, `address = "${addr}" # ok`, `ADDRESS = "${addr}"`]);
    lines.push(head, al); if (net) lines.push(`network = "${net}"`);
  }
  // expected, by TOML's own rules: a commented-out header is only a comment, so keys after it stay in the table above
  { let tbl = null; const ents = [];
    for (const raw of lines) { const l = raw.replace(/^\uFEFF/, "").replace(/#.*$/, "").trim(); if (!l) continue;
      if (/^\[\[.*\]\]$/.test(l)) { tbl = l === "[[ACCOUNTS]]" ? {} : null; if (tbl) ents.push(tbl); continue; }
      const m = l.match(/^(\w+)\s*=\s*"([^"]*)"/); if (m && tbl) tbl[m[1]] = m[2]; }   // keys are case-sensitive in TOML (round 84: ADDRESS is not address)
    for (const e of ents) if (e.address && (!e.network || e.network.toLowerCase() === "main")) listedMain.add(e.address); }
  const dom = pick(["example.org", "XRPL Building Blocks.org", "example.org.", "example.org\u0000", "relіefchain.org", "evil.example", ""]);
  const r = official.verifyOfficialAddress(who, { tomlText: lines.join(pick(["\n", "\r\n"])), ledgerDomainHex: hex(dom), expectedDomain: "example.org" });
  if (r.ok && !listedMain.has(who)) hole("address accepted that the file doesn't list for mainnet", lines);
  if (r.ok && dom.toLowerCase() !== "example.org") hole("address accepted with the wrong ledger Domain: " + JSON.stringify(dom), dom);
}

/* 2. escrow terms: ok only if it pays the partner, the checkers are distinct and trusted, needs 2..(n-1) of them,
      leaves enough time, and holds at least the agreed price IN THE SAME ASSET */
const partner = xrpl.Wallet.generate().address, org = xrpl.Wallet.generate().address, aud = [1, 2, 3, 4].map(() => xrpl.Wallet.generate().address), now = Math.floor(Date.now() / 1000) - 946684800;
for (let i = 0; i < 4000; i++) {
  const v = Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => pick([...aud, aud[0], THIEF])), k = pick([1, 2, 3, 4, "2"]);
  const amount = pick(["50000000000", "49999999999", "1000000", { currency: "USD", issuer: org, value: "1" }, { currency: "USD", issuer: org, value: "60000" }]);
  const node = { Account: org, Destination: pick([partner, partner, THIEF]), Amount: amount, CancelAfter: pick([undefined, now + 86400, now + 40 * 86400]), FinishAfter: pick([undefined, now + 50 * 86400]), PreviousTxnID: "C" };
  const memo = { t: "pe", d: "D", pi: org, v, k };
  const L = { async request(r) { return r.command === "ledger_entry" ? { result: { node } } : { result: { TransactionType: "EscrowCreate", Account: org, Destination: node.Destination, Memos: [{ Memo: { MemoData: hex(JSON.stringify(memo)) } }] } }; } };
  let r; try { r = await pe.checkEscrowTerms(L, { owner: org, sequence: 1, partner, trustedVerifiers: aud, minDaysToDeliver: 21, minAmount: "50000000000" }); } catch (_) { continue; }
  if (!r.ok) continue;
  const uniq = new Set(v);
  if (node.Destination !== partner) hole("escrow that doesn't pay the partner looked fair", node);
  if (uniq.size !== v.length) hole("the same checker listed twice looked fair (one person gets two shares)", memo);
  if (v.some(a => !aud.includes(a))) hole("an untrusted checker looked fair", memo);
  if (!(typeof k === "number" && k >= 2 && k < uniq.size)) hole("a bad threshold looked fair: " + JSON.stringify(k) + " of " + uniq.size, memo);
  if (typeof amount !== "string" || BigInt(amount) < 50000000000n) hole("too little money (or the wrong asset) looked fair", amount);
  if (!node.CancelAfter || node.CancelAfter - now < 21 * 86400) hole("too little time looked fair", node);
}
for (const [k, ex] of holes) console.log(`✗ HOLE: ${k}\n   ${JSON.stringify(ex).slice(0, 220)}`);
console.log(`\nround-24 fuzz: 4,000 address files, 4,000 escrows — ${holes.size} kind${holes.size === 1 ? "" : "s"} of hole`);
if (holes.size) process.exitCode = 1;
