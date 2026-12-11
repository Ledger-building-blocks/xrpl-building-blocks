# Changelog

Every fix here was found by a round of deliberate attacks against the code, run after the previous round's fixes. Holes are listed only after they're fixed, and each fix comes with a test that proves it.

## Round 63 (December 2026): pallet codes, second pass

7 ways to fake or hide a delivery; all 7 got through before the fix and are blocked now (`test/attacks63.test.js`).

- **No site, no check.** A pickup with no site, or a drop-off whose site was just spaces, skipped the "dropped back where it was picked up" check. Both scans now need a real site.
- **Invisible characters.** A zero-width space, a direction mark or a soft hyphen made "Depot" and "De​pot" look like different places, and let two pallet codes that print identically both be registered (one pallet, two stickers, two deliveries). Invisible characters are now removed before anything is compared.
- **Wrong kind of scan.** Any scan that wasn't a pickup was treated as a drop-off. Now only pickup and drop-off count.
- **Tampered before the trip.** A seal already cut at pickup went unnoticed. The pallet is now tracked but held for review.

## Round 62 (December 2026): official addresses, second pass

A patient attacker with an old, multisig "root" of his own tried 7 ways to get a thief's address accepted. 6 got through before the fix; all 7 are blocked now (`test/attacks62.test.js`).

- **Whole-script look-alike domains.** A domain written entirely in Cyrillic ("рау.org" for "pay.org") or in full-width letters wasn't "mixed", so it passed. Now any character outside plain ASCII letters, digits, hyphens and dots is refused.
- **No root built into the app.** If an app didn't pin the real root, a hijacked site could name its own. Now nothing is accepted without a pinned root.
- **One key hiding behind a board.** A root with a regular key, or with one signer whose weight alone meets the quorum, looked like a board. Now both are refused: the check counts how many *people* it really takes to sign.

## 0.1.0 — first release (December 2026)

All the add-ons, after 61 rounds of attacks: **613 attacks, all blocked**, plus **137 checks that honest use still works**. Also random-input stress tests on every block, a mutation sweep (every safety check switched off one at a time to prove a test notices), and timing tests against floods of crafted data.

The full record of every round (what was tried, how much got through before the fix, and what now blocks it) is in [`docs/threat-model.md`](docs/threat-model.md), under "Attacks we ran, and what we fixed".

Future rounds are added at the top of this file.
