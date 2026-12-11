/* Round 20: bad inputs to the smaller helpers: gift-split shares above 100%, a Testnet address in the official list,
   votes for options that aren't on the ballot, and garbage ladder totals. "BLOCKED" is good. */
import * as split from "../blocks/atomic-split.js";
import * as official from "../blocks/official-addresses.js";
import * as card from "../blocks/donor-card.js";
import * as vault from "../blocks/treasury-vault.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (_) {} controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const REAL = "rN7n7otQDd6FczFgLdSqtcsAUxDkw6fzRH", TESTNET = "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe";
const toml = `[[ACCOUNTS]]\naddress = "${REAL}"\nnetwork = "main"\n[[ACCOUNTS]]\naddress = "${TESTNET}"\nnetwork = "testnet"\n`, dom = Buffer.from("example.org").toString("hex");

await attack("gift split", "Split shares of 60% + 60%: the program wallet pays out more than the gift brought in", async () => { const s = split.splitAmounts(100, { reserve: 0.6, ops: 0.6 }); return s.reserve + s.ops > 100; });
await attack("gift split", "Negative share (-50%) to make the 'aid' part bigger than the gift", async () => split.splitAmounts(100, { reserve: -0.5, ops: 0.07 }).aid > 100);
await attack("official list", "A Testnet address from the organization's file accepted for real mainnet donations", async () => official.verifyOfficialAddress(TESTNET, { tomlText: toml, ledgerDomainHex: dom, expectedDomain: "example.org", network: "main" }).ok);
await attack("votes", "Votes for an option that isn't on the ballot are counted", async () => {
  const reg = card.createCardRegistry(); (card.registerCard(reg, "p1", { address: "rA", nftId: "N" }), card.addGift(reg, "p1", { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  return (card.tallyVotes([{ donorId: "p1", address: "rA", choice: "Z" }], new Set(["p1"]), reg, { snapshotMs: Date.now() + 864e5,  ballot: ["A", "B"] }).totals.Z || 0) > 0;
});
await attack("ladder", "A ladder planned for a NaN or negative total produces slices to lock", async () => vault.planLadder(NaN).length > 0 || vault.planLadder(-5).length > 0);

await control("Normal 3% + 7% split", async () => { const s = split.splitAmounts(100, { reserve: 0.03, ops: 0.07 }); return s.aid === 90 && s.reserve === 3 && s.ops === 7; });
await control("Mainnet address from the file is accepted", async () => official.verifyOfficialAddress(REAL, { tomlText: toml, ledgerDomainHex: dom, expectedDomain: "example.org", network: "main" }).ok);
await control("Vote for a real option counts", async () => { const reg = card.createCardRegistry(); (card.registerCard(reg, "p1", { address: "rA", nftId: "N" }), card.addGift(reg, "p1", { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
  return card.tallyVotes([{ donorId: "p1", address: "rA", choice: "A" }], new Set(["p1"]), reg, { snapshotMs: Date.now() + 864e5,  ballot: ["A", "B"] }).totals.A === 1; });
await control("Normal 12-month ladder", async () => vault.planLadder(1200000).length === 12);
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-20 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
