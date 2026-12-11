# Changelog

Every fix here was found by a round of deliberate attacks against the code, run after the previous round's fixes. Holes are listed only after they're fixed, and each fix comes with a test that proves it.

## 0.1.0 — first release (December 2026)

All the add-ons, after 61 rounds of attacks: **613 attacks, all blocked**, plus **137 checks that honest use still works**. Also random-input stress tests on every block, a mutation sweep (every safety check switched off one at a time to prove a test notices), and timing tests against floods of crafted data.

The full record of every round (what was tried, how much got through before the fix, and what now blocks it) is in [`docs/threat-model.md`](docs/threat-model.md), under "Attacks we ran, and what we fixed".

Future rounds are added at the top of this file.
