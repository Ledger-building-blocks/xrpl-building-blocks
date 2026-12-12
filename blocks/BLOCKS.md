# XRPL Building Blocks

Each file here is a standalone building block. To use one, copy that file into your project. None of them depend on each other. The only requirement is `xrpl` (`npm install xrpl`, tested with 5.4.0); `treasury-triggers.js`, `pallet-codes.js` and `recipient-codes.js` need nothing at all. All files are ES modules and run in Node 18+ and modern browsers. License: Apache-2.0.

| File | What it does | XRPL features |
|---|---|---|
| `proof-of-delivery.js` | Mints an NFT recording a delivery: a hash of the photo, the goods, the value and who confirmed it. Proofs with no outside confirmation are marked self-reported. | NFTokenMint |
| `proof-escrow.js` | Locks a payout in escrow until a set number of independent checkers approve the delivery on the ledger (2 of 3, 3 of 5, or 4 of 5 for large payouts by default). The paying organization never holds the release key. Refunds automatically after a deadline. | EscrowCreate/Finish/Cancel, Token Escrow (XLS-85) |
| `proof-gated-payout.js` | Pays a partner only after proof exists: a presigned payment bound to the proof by InvoiceID (x402-style verify and settle), or an escrow released with a crypto-condition. | Payment, InvoiceID, EscrowCreate/Finish |
| `donor-card.js` | Per-gift receipt NFTs, one dynamic donor card per donor (non-transferable, revocable) and a KYC credential that shows "verified" without personal data. Card rules: salted donor IDs, one active card per person, replacing a lost wallet with the same total, chargebacks, revocation reasons with appeal dates, and a vote tally that respects the snapshot, and a flag for bursts of new cards voting the same way. Flags likely vote buying, and card money counts toward voting only once it has cleared. | NFTokenMint/Modify/Burn, Credentials (XLS-70) |
| `atomic-split.js` | Settles a gift and its whole split (for example 80 / 10 / 10) as one all-or-nothing Batch. Falls back to separate payments only when the network refuses Batch. | Batch (XLS-56) |
| `board-multisig.js` | M-of-N board signing on a treasury, replacing a departing member's key, and turning off the master key. Also succession and recovery (5- and 7-member layouts): a weighted list that survives losing three board members while recovery keys alone can never sign, plus 30-day heartbeats, a no-more-than-two-per-region check, and plain-words signing summaries. Playbook: `../docs/board-succession.md`. | SignerListSet, multisign |
| `price-oracle.js` | Writes prices to the ledger, reads them back, takes the median across providers and values holdings with dip protection. `liveValuer` keeps prices fresh and cross-checks them against the ledger's own market before any trade is valued. | Price Oracle (XLS-47) |
| `dex-convert.js` | A donor pays XRP and the charity receives a stablecoin in the same payment. Includes an order-book quote. | Cross-currency Payment, DEX |
| `governance-gate.js` | Propose → vote → wait → sign. A gatekeeper key, split 2 of 3 among independent services, must co-sign every treasury transaction and only does so for an exact match to an approved, voted, waited-out proposal. The services create that key together (distributed key generation), so the full key never exists anywhere. Includes a signer-weight layout (7 board + gatekeeper + 3 custodians) that's checked for every combination. | SignerListSet weights, multisign |
| `treasury-vault.js` | Limits what a hijacked board can take: a ladder of time-locked escrows unlocking one slice at a time, re-locking unneeded slices, a calculator for the most anyone could reach in N days, and public alerts for risky treasury activity. | EscrowCreate (FinishAfter, CancelAfter, Condition) |
| `official-addresses.js` | Stops a hacked or fake donation page from swapping in a thief's address: an address is accepted only if it's in the site's `xrp-ledger.toml` and the account's Domain on the ledger points back to the site. The root account must be pinned in your app and is checked on the ledger (board multisig, master key off, 90+ days old); look-alike domains are refused. | Account Domain field, xrp-ledger.toml |
| `treasury-triggers.js` | Treasury buys nobody can predict, not even the board: the trigger comes from a secret split 3 of 5 among board members plus a future ledger hash, and anyone can verify it afterward. Also random order splits, price caps, and a provably fair random pick for choosing audit sites. | none (pure logic) |
| `pallet-codes.js` | Single-use supplier-signed pallet codes. Flags unknown codes, a second pickup, a drop-off with no pickup, a second drop-off, a drop-off away from the signed destination, a phone clock that disagrees with the server, and broken seals. | none (pure logic) |
| `recipient-codes.js` | Server side of the recipient's one-time code: secure codes, 5 tries then locked, one use per delivery, expiry, flags drivers who lock out many deliveries, and a keyed tag for the on-ledger proof. | none (pure logic) |
| `ledger-quorum.js` | Don't trust one server: ask two or more independent XRPL servers the same question, pinned to the same validated ledger, and stop if they disagree. Drop-in replacement for a client. |

## Quick example

```js
import { Client, Wallet } from "xrpl";
import { settleGift } from "./atomic-split.js";

const client = new Client("wss://s.altnet.rippletest.net:51233");
await client.connect();
// donor, program: Wallets you control on Testnet; reserveAddr/opsAddr: addresses
const r = await settleGift(client, {
  source: donor, program, reserveAddr, opsAddr, amount: 100,
  shares: { reserve: 0.03, ops: 0.07 },
  makeAmount: v => ({ currency: "524C555344000000000000000000000000000000", issuer: RLUSD_ISSUER, value: String(v) }),
});
console.log(r.batched ? "one atomic Batch" : "separate payments", r.hash);
```

## Ground rules shared by all blocks

- **Never hold other people's keys.** Every donor-side step is signed by the donor's own wallet.
- **Nothing self-reported counts.** A proof needs a confirmation from someone the organization doesn't control.
- **Check, don't assume.** For example, `atomic-split.js` confirms each inner payment on the ledger instead of trusting the outer Batch result.

## Tests

`npm test` runs every block against a fake ledger that uses real xrpl.js signing and encoding. These tests check the logic and the transaction formats.

`npm run test:attacks` runs the attack rounds (615 attacks in all, see `../docs/threat-model.md`). Round 1 has 26 attacks against the blocks (swapping the payee, adding a destination tag or partial-payment flag after approval, paying the same approval twice, hiding a payment inside a co-signed gift, a hacked donation page, a self-confirmed proof, replayed approvals, stale or rigged prices, and more), plus 9 checks that honest use still works. Rounds 2 and 3 go after voting, the gatekeeper, Batch modes, escrow secrets and prices. Rounds 4 to 6 try to drain the treasury every way we could think of, and the later rounds go back over deliveries, donor cards, prices, the board, the gatekeeper services the pages' own libraries, the gatekeeper's key setup, delivery diversion, recipient codes, prices, vote buying, website takeovers and reused photos. All 615 are blocked, and the 137 honest-use checks still work.

`test/testnet-runner.html` runs the same blocks against the **real XRP Ledger Testnet**: open it in a browser and tap **Run all tests**. Each test shows pass or fail and links every transaction on the Testnet explorer, so anyone can check the result. It also checks mainnet to see whether the RLUSD issuer currently allows token escrow.

## Docs

`../docs/threat-model.md` lists every what-if we planned for and its defense. `../docs/board-succession.md` is the board playbook.

## Proposals

`../proposals/proof-escrow.md` describes the proof-escrow pattern for the XRPL community, with feedback for Smart Escrows (XLS-100). `../proposals/smart-escrow-draft.rs` is an untested draft of the same rule as a native Smart Escrow.
