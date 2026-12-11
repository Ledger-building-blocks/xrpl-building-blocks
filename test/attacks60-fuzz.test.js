/* Round 60: "magic names" everywhere (follow-up to round 59). Every text input of the public functions gets names like
   "__proto__", "constructor", "toString" in random combinations. A crash ("x is not a function", "Cannot read…") means a
   check can be switched off by naming something cleverly: that's a hole. A deliberate refusal is fine. */
import * as xrpl from "xrpl";
import * as rc from "../blocks/recipient-codes.js";
import * as pal from "../blocks/pallet-codes.js";
import * as card from "../blocks/donor-card.js";
import * as bm from "../blocks/board-multisig.js";
import * as oa from "../blocks/official-addresses.js";
import * as vault from "../blocks/treasury-vault.js";
import * as gov from "../blocks/governance-gate.js";
import * as pe from "../blocks/proof-escrow.js";
let seed = Number(process.env.SEED || 60); const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = a => a[Math.floor(R() * a.length)];
const MAGIC = ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "__defineGetter__", "toJSON", "then", "length", "0", "", " ", "null", "undefined", "NaN"];
const S = () => R() < 0.6 ? pick(MAGIC) : "x" + Math.floor(R() * 5);
const crashes = []; const CRASH = /is not a function|Cannot read|Cannot convert|Cannot set|is not iterable|undefined is not|null is not|Maximum call stack/;
async function run(area, fn) { try { await fn(); } catch (e) { if (CRASH.test(e.message) && crashes.filter(c => c.area === area).length < 3) crashes.push({ area, msg: e.message }); } }
const W = () => xrpl.Wallet.generate().address, t0 = Date.now() - 86400e3;

for (let i = 0; i < 300; i++) {
  await run("recipient codes", () => { const s = rc.createStore(); for (let k = 0; k < 8; k++) { const id = S(); try { const c = rc.issueCode(s, id, { nowMs: t0 + k * 1e5, to: S(), site: S() }); rc.checkCode(s, id, pick([c.code, "1"]), { nowMs: t0 + k * 1e5 + 1, by: S() }); } catch (e) { if (CRASH.test(e.message)) throw e; } } rc.flags(s); });
  await run("pallets", () => { const reg = pal.createRegistry(); for (let k = 0; k < 4; k++) { const code = S(); try { pal.registerPallet(reg, { code, supplier: S(), contents: S(), weightKg: 1, purchaseOrder: S(), destination: pick([null, S()]), signature: S() }, { verify: () => true }); } catch (e) { if (CRASH.test(e.message)) throw e; }
      pal.scan(reg, code, pick(["pickup", "drop", S()]), { site: S(), time: t0 + k * 3600e3, seal: pick(["intact", S()]) }); } });
  await run("votes", () => { const reg = card.createCardRegistry(), votes = []; for (let k = 0; k < 6; k++) { const id = S(), a = W(); try { card.registerCard(reg, id, { address: a, nftId: S() }); card.addGift(reg, id, { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }); } catch (e) { if (CRASH.test(e.message)) throw e; } votes.push({ donorId: id, address: a, choice: S() }); }
      const r = card.tallyVotes(votes, new Set(votes.map(v => v.donorId)), reg, { snapshotMs: Date.now() + 864e5, ...pick([{}, { ballot: [S(), S()] }]) }); for (const v of Object.values(r.totals)) if (typeof v !== "number") throw new Error("vote totals is not a number: " + typeof v + " — Cannot read");
      card.flagVoteClusters(votes.map(v => ({ donorId: v.donorId, createdMs: t0 + Math.floor(R() * 1e6) })), votes); });
  await run("regions", () => bm.checkRegions(Array.from({ length: 5 }, () => ({ address: W(), region: S() })), 2));
  await run("toml", () => { const toml = Array.from({ length: 3 }, () => `[[ACCOUNTS]]\n${S()} = "${S()}"\naddress = "${W()}"`).join("\n"); oa.parseTomlAccounts ? oa.parseTomlAccounts(toml) : 0; oa.verifyOfficialAddress(W(), { tomlText: toml, ledgerDomainHex: "", expectedDomain: S() }); });
  await run("alarm memos", () => { const tr = W(), memo = JSON.stringify({ t: "gov-recipients", add: [S(), S()], remove: [S()], [S()]: S() });
    vault.watchTreasury([{ hash: "H", tx_json: { Account: tr, TransactionType: pick(["AccountSet", S()]), Memos: [{ Memo: { MemoData: xrpl.convertStringToHex(memo) } }] }, meta: { TransactionResult: "tesSUCCESS" } }], tr, { partners: new Set([S()]) }); });
  await run("describe", () => bm.describeTx({ TransactionType: pick(["Payment", S()]), Account: W(), Destination: W(), Amount: pick(["1", { currency: S(), issuer: W(), value: "1" }]), Memos: [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify({ [S()]: S() })) } }] }));
  await run("escrow reuse", () => pe.findReusedConditions(Array.from({ length: 4 }, () => ({ condition: S() }))));
  await run("asset keys", () => { const k = gov.assetKey({ currency: S(), issuer: S(), value: "1" }); if (typeof k !== "string") throw new Error("Cannot read asset key"); });
}
for (const c of crashes) console.log(`✗ GOT THROUGH  [${c.area}] crashed: ${c.msg}`);
console.log(`\nround 60 magic-name fuzz: ${crashes.length ? crashes.length + " crash(es)" : "no crashes"} (seed ${process.env.SEED || 60})`);
if (crashes.length) process.exitCode = 1;
