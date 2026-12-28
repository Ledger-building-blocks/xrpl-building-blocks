# XRPL Building Blocks

[![tests](https://github.com/Ledger-building-blocks/xrpl-building-blocks/actions/workflows/test.yml/badge.svg)](https://github.com/Ledger-building-blocks/xrpl-building-blocks/actions/workflows/test.yml)

> **Status: Testnet only. Not audited.** These blocks have been attacked on purpose, many times, and every hole found was fixed and written up in the changelog. That is not a security audit, and no outside auditor has reviewed this code yet. Don't put real money through it.

Open, attack-tested building blocks for putting real-world money flows on the XRP Ledger, so anyone can follow a dollar from the person who gave it to the place it was spent.

## Try it

- **In your browser:** [live Testnet demo](https://ledger-building-blocks.github.io/xrpl-building-blocks/demo.html). A treasury is set up on the test network, two attempts to drain it are refused, and one honest payout goes through.
- **On your computer:** the [5-minute Testnet quickstart](docs/quickstart.md) runs the same flow as code you can read and change.

## Why this exists

Most organizations that handle other people's money (nonprofits, aid groups, co-ops, grant programs, DAOs, and one day public budgets) ask the people who fund them to trust a yearly report. These blocks are a different starting point: every rule about the money lives in code, every movement is on a public ledger, and every claim ("it was delivered", "the board approved it", "this is our real address") can be checked by anyone, without trusting the organization.

This is the **core**, not the finished building. Each block does one job well and is meant to be built on: better identity tools, sensors, smarter escrows and new XRPL features will plug into it over time. If you fork one piece and build something real with it, it has done its job.

## The add-ons

Each add-on also lives in its own repository with just its files and its own tests:

| Add-on | What it's for | Repository |
|---|---|---|
| Treasury guard | A treasury no small group can drain: propose → vote → wait → co-sign by a split gatekeeper key, time-locked slices, unpredictable buys, price checks | [xrpl-treasury-guard](https://github.com/Ledger-building-blocks/xrpl-treasury-guard) |
| Proof escrow | Pay when the work is proven done, refund when it isn't: delivery proofs on the ledger, escrows released only by independent checkers | [xrpl-proof-escrow](https://github.com/Ledger-building-blocks/xrpl-proof-escrow) |
| Delivery codes | Supplier-signed pallet codes and recipients' one-time codes, with flags for fabricated deliveries | [xrpl-delivery-codes](https://github.com/Ledger-building-blocks/xrpl-delivery-codes) |
| Donor cards | Gift receipts and donor cards as NFTs, salted IDs, one vote per verified person, flags for vote buying | [xrpl-donor-cards](https://github.com/Ledger-building-blocks/xrpl-donor-cards) |
| Gift split | A gift and its whole split settle as one all-or-nothing Batch; pay in XRP, receive a stablecoin | [xrpl-gift-split](https://github.com/Ledger-building-blocks/xrpl-gift-split) |
| Official addresses | Stops a hacked or look-alike website from swapping in a thief's address | [xrpl-official-addresses](https://github.com/Ledger-building-blocks/xrpl-official-addresses) |

**Stand-alone add-ons.** These are not part of this repository's code or its 84 rounds. Each has its own repository, tests and attack rounds:

| Add-on | What it's for | Repository |
|---|---|---|
| Rental deposit escrow | A security deposit held in escrow with a refund deadline, 2-of-3 settlement, and hashed move-in and move-out photo proofs | [xrpl-rental-deposit-escrow](https://github.com/Ledger-building-blocks/xrpl-rental-deposit-escrow) |
| Contractor milestone escrow | Pay a contractor per finished milestone: one escrow per milestone, sign-off or inspector release, a refund deadline and an arbiter for disputes | [xrpl-contractor-milestone-escrow](https://github.com/Ledger-building-blocks/xrpl-contractor-milestone-escrow) |

**Underneath all of them:** `blocks/ledger-quorum.js` lets any add-on read the ledger through two or more independent servers, so one hacked or lying server can't fool it.

The companion watchdog, [Ledger Watch](https://github.com/Ledger-watch/ledger-watch), reads the ledger and flags patterns worth a closer look.

This repository holds all of them together, with the full test suite, because many attacks cross more than one block.

## What's here

- `blocks/`: every block (see `blocks/BLOCKS.md` for a one-line description of each). Each file is standalone: copy it into your project. The only dependency is `xrpl` (tested with 5.4.0).
- `test/`: the full suite. `npm test` runs it all.
- `test/testnet-runner.html`: runs the blocks against the **real XRP Ledger Testnet** in a browser, with a link to every transaction on the explorer. **[Open it live](https://ledger-building-blocks.github.io/xrpl-building-blocks/test/testnet-runner.html).**
- `docs/threat-model.md`: every what-if we planned for, and a table of every attack round and what it fixed.
- `docs/board-succession.md`: a playbook for replacing board members and recovering keys.
- `proposals/proof-escrow.md`: the proof-escrow pattern written up for the XRPL community.

## How it's been tested

84 rounds of attacks, each run after the previous round's fixes, each round copying real incidents where we could (Bybit, Ronin, Multichain, Nomad, Beanstalk, Radiant, DNS hijacks, address poisoning, the XRPL Batch amendment bug, aid diversion and fabricated-roster fraud cases, and many more). Today the suite runs **1456 attacks, all blocked**, plus **312 checks that honest use still works**. It also includes:

- **Random-input stress tests** (fuzzing) on every block.
- **Mutation testing:** safety checks are switched off one at a time to confirm a test notices. Coverage of every check is still being filled in.
- **Timing tests:** no check can be frozen by a flood of crafted data.

`docs/threat-model.md` lists what each round found and how it was fixed. Testing can't prove anything is perfect; an outside security audit is still on the roadmap.

## Where this can go next

- An outside security audit.
- Native Smart Escrows (XLS-100) once they're live, so the proof-escrow rule runs on the ledger itself (`proposals/smart-escrow-draft.rs` is a first sketch).
- Tamper-evident NFC/RFID seals alongside QR codes for deliveries.
- Public-spending mirrors: towns and agencies anchoring budgets and payments on the ledger.
- More real-world add-ons: contractor milestone escrow, deeds and titles, licenses, warranties, rental deposits.

Ideas, issues and forks are welcome.

## How this was built

This project was built with AI assistance: the code, tests and attack rounds were written with Anthropic's Claude, directed and reviewed by the maintainer. Every claim in this README is backed by a test you can run yourself with `npm test`. That's the point: you shouldn't have to trust who wrote it, only what the tests show.

## License

Apache-2.0. See `LICENSE`.
