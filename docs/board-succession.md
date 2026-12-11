# Board signing: succession and recovery playbook

How a multi-signed XRPL treasury keeps working when board members leave, lose keys, get hacked or can't be reached, without ever letting a small group move money. Code: `blocks/board-multisig.js`.

## Recommended production setup: propose → vote → wait → sign

Nobody can simply get together and sign. Code: `blocks/governance-gate.js`.

1. **Propose.** Every treasury transaction starts as a public proposal on the ledger: the exact type, amount, recipient and reason.
2. **Vote.** Board members vote from their own accounts, and every vote is recorded on the ledger. Payouts need 4 of 7 votes; changes to who can sign need 5 of 7.
3. **Wait.** The proposal stays public for 72 hours (24 hours for a payout tied to a verified FEMA or UN disaster declaration, 7 days for any signer change), so outside monitors and donors can raise an alarm or flag it.
4. **Sign.** A **gatekeeper key** must sign every transaction. It's split 2 of 3 among independent automated services. Each service checks on its own that the transaction exactly matches an approved proposal, the votes are there, the wait is over, nothing was flagged, and the proposal hasn't already been used. Only then does it release its part.

**Signer list for this setup:** 7 board keys (weight 3), 1 gatekeeper key (weight 18), 3 recovery custodians (weight 2), quorum 28. `auditGateLayout()` checks every combination:

- Gatekeeper + 4 board members can sign. Gatekeeper + 3 can't.
- **The entire board without the gatekeeper can't** (21), not even with all three custodians (27).
- The gatekeeper with custodians alone can't, and neither can the gatekeeper with 1 board member.
- Recovery after losing board members: gatekeeper + 2 board + 2 custodians.

Why weights instead of "4 board AND 2 gatekeepers": XRPL signer weights only add up, so a single list can't require two separate groups. One heavily weighted gatekeeper key, itself split among services, gets the same effect. In production the services should use threshold signing so the gatekeeper key is never assembled in one place.

The 5-member layout below is the simpler starting point for small organizations.

## The signer list (small organizations)

| Who | Keys | Weight each |
|---|---|---|
| Board members | 5 | 3 |
| Sealed recovery keys, held by independent custodians (for example a law firm, a bank safe-deposit box, an outside auditor) | 3 | 2 |
| **Quorum** | | **9** |

`auditLayout()` checks every combination. With these numbers:

- Any **3 board members** can sign (9). **Two cannot** (6).
- **Two board members plus one recovery key cannot** (8).
- **Recovery keys alone can never sign** (6).
- If **three board members are gone at once**, 2 board + 2 recovery (10) or 1 board + 3 recovery (9) can still act.

After the signer list is set, the treasury's own master key is turned off (`disableMasterKey`), so the signer list is the only way to move money.

## Routine

- **Heartbeat every 30 days.** Each board member sends a small no-op transaction from their own account (`sendHeartbeat`). This proves they still hold a working key without moving any money.
- **Two missed heartbeats** mark the member for replacement (`heartbeatStatus`). The remaining signers must complete the replacement within 7 days.

## When something goes wrong

| Situation | What happens |
|---|---|
| A member leaves or resigns | 3 remaining board members sign a new list with the replacement (`replaceSigner`). The old key stops counting the moment it's validated. |
| A key is lost | Same as leaving: the member gets a new key and the others sign it in. |
| A key is stolen or suspected hacked | Replace it **immediately**, the same day, rather than waiting the usual 7 days. One stolen key can't sign alone. |
| Two members gone | The other 3 can still sign. Replace both right away, because one more loss would need the recovery keys. |
| Three or more members gone | The remaining board members bring in recovery custodians to sign one new list, and do nothing else. Every use of a recovery key is announced publicly ahead of time and flagged by Ledger Watch. |
| All five board members gone | Funds are frozen. This is deliberate: recovery custodians alone can't move money. A court has to appoint a new board, which then needs the custodians and a public process. |

## If most of the board is bribed or threatened

No signer setup can stop a bought-off supermajority by itself, because a quorum can sign anything. The defense is to **limit what they can reach and make any attempt loud.** Code: `blocks/treasury-vault.js`.

- **Only what disasters need stays spendable.** That's the RLUSD reserve. RLUSD has a backstop: its issuer can freeze or claw it back under a court order or law-enforcement request. That decision is the issuer's, not the charity's, but it means stolen RLUSD isn't necessarily gone. XRP and coins held on their own chains have no issuer and can't be clawed back, so they get the strongest lock.
- **Everything else sits in a time-locked ladder.** The holdings are split into 12 time locks that unlock one a month: XRPL escrows for holdings on the XRP Ledger, and each chain's own time lock (Bitcoin timelocks, Ethereum timelock contracts and so on) for coins held on their own chains. With RLUSD at 5% of holdings and one slice opening each month (about 8% of the rest), roughly 13% is reachable in a month, which covers a 10% disaster draw. A time lock can't be opened early by anyone, not even a full quorum. Optionally each slice also needs a secret held by outside custodians. A slice that unlocks but isn't needed goes straight back onto the far end of the ladder. `maxExposure()` shows the most a hijacked board could reach in any number of days; with the defaults, that's the liquid RLUSD plus one slice a month.
- **Every move is loud.** `watchTreasury()` raises public alerts for signer-list changes, any recovery-key signature, master-key or regular-key changes, cancelled slices, payouts of 5% or more of the treasury, and payments to accounts that aren't listed partners. These go to outside monitors, donors, and if needed the state attorney general, who oversees charities.

## More what-ifs

| What if… | Answer |
|---|---|
| Only one board member is left | With the 5-member layout, they plus all three custodians can sign a new board in. If any custodian can't be reached, funds freeze but aren't lost. A freeze is safer than a shortcut. |
| The board has 7 members | Give all seven keys. Use `SEVEN_MEMBER_LAYOUT`: 4 of 7 to act normally, and recovery needs at least 2 board members, so one bribed member plus the custodians can't do anything. |
| One disaster hits several members | No more than two keyholders may live in the same region (`checkRegions`). |
| Someone threatens or bribes one member | One key alone does nothing. Members are encouraged to report pressure; reporting triggers an immediate key swap. |
| Someone bribes a custodian | Custodians can't act without board members, and they're unrelated to each other, so several separate parties would have to be corrupted. |
| Someone falsely declares a member "missing" to swap in their own person | A public notice goes out first, and the member has 7 days to show up and dispute it before the replacement is signed. |
| A member is tricked into signing something | Every signing screen shows the transaction in plain words (`describeTx`), such as "CHANGE WHO CAN MOVE MONEY", and the member confirms it on a second device. |
| Three or more members collude | They can reach the liquid RLUSD and whatever slice just unlocked. Alerts fire on the first transaction, and the rest stays locked while others step in. |

## Rules that make it trustworthy

- Recovery keys **only ever sign a new signer list**, never a payment. This is policy, not enforced by the ledger, so any recovery-key signature triggers a public alert.
- Custodians are **independent** of each other and of the board. No custodian may also be a board member.
- Board keys live on **hardware wallets**, one per person, never shared or copied.
- Every signer-list change is posted with its reason, so the history of who could move money is public.
