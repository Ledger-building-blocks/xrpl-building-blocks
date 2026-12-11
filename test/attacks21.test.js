/* Round 21: reports and helpers that value or list things. A look-alike "RLUSD" valued at $1, forged proofs in the
   proof list, and a missing average that turns the protected value into NaN. "BLOCKED" is good. */
import * as xrpl from "xrpl";
import * as oracle from "../blocks/price-oracle.js";
import * as pod from "../blocks/proof-of-delivery.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (_) {} controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const RLISS = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", fake = xrpl.Wallet.generate().address, org = xrpl.Wallet.generate().address;

await attack("reports", "A worthless look-alike 'RLUSD' from the attacker's own issuer is valued at $1 each", async () =>
  oracle.valueHoldings({ ["RLUSD." + fake]: 5_000_000 }, {}).total > 0);
await attack("reports", "Bare 'RLUSD' with no issuer at all is valued at $1", async () => oracle.valueHoldings({ RLUSD: 5_000_000 }, {}).total > 0);
await attack("reports", "Missing trailing average: the 'protected' treasury value comes out NaN (every 'more than X% of value' check then passes)", async () =>
  Number.isNaN(oracle.protectedValue(1_000_000, undefined)));
await attack("proofs", "The proof list shows a proof NFT someone else minted and gave the organization", async () => {
  const c = { async request() { return { result: { account_nfts: [{ NFTokenID: "AB".repeat(32), Issuer: fake, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ id: "D-1", s: 0 })) }] } }; } };
  return (await pod.readProofs(c, org)).length > 0;
});

await control("Real RLUSD (Ripple's issuer) is valued at $1, XRP at its price", async () =>
  oracle.valueHoldings({ ["RLUSD." + RLISS]: 1000, XRP: 500 }, { XRP: 2 }).total === 2000);
await control("Protected value is the lower of today and the average", async () => oracle.protectedValue(1_000_000, 900_000) === 900_000);
await control("The organization's own proofs are listed", async () => {
  const c = { async request() { return { result: { account_nfts: [{ NFTokenID: "CD".repeat(32), Issuer: org, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ id: "D-2", s: 0 })) }] } }; } };
  return (await pod.readProofs(c, org)).length === 1;
});
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-21 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
