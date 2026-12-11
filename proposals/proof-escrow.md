# Proof Escrow: release funds when independent verifiers agree a delivery happened

*Status: discussion draft from the XRPL Building Blocks project. Intended for the XRPL-Standards discussions as feedback on Smart Escrows (XLS-100) and as a reusable pattern. Not an XLS.*

## The problem

Aid groups, supply chains and grant programs all need the same thing: **pay when the work is proven done, refund when it isn't.** XRPL escrow can now lock RLUSD and other tokens (Token Escrow, XLS-85, live since February 2026), but it can only release on a time or a secret key. The ledger can't tell whether a delivery happened.

The common workaround is for the payer to hold the key. That defeats the purpose: a payer colluding with a fake "partner" can release money with no delivery at all. This is the pattern behind several large nonprofit and benefits fraud cases.

## Pattern 1: works today (`blocks/proof-escrow.js`)

1. **A dealer the payer doesn't control** (for example an outside auditor) creates a random 32-byte key, gives the payer only its hash as the escrow `Condition`, splits the key K-of-N with Shamir secret sharing, sends one share to each independent verifier, and deletes the key.
2. **The payer locks the funds** with `EscrowCreate`: the `Condition`, a `CancelAfter` refund deadline, and a memo stating the requirement:
   `{"t":"pe","d":"<deliveryId>","pi":"<proof issuer>","v":["<verifier>",…],"k":3}`
3. **Each verifier independently checks the ledger.** A proof-of-delivery NFT must exist for that delivery, must carry an outside confirmation (it can't be self-reported), and must cover the escrowed amount. If it passes, the verifier publishes its share on-ledger in a memo:
   `{"t":"pe-ok","o":"<owner>","q":<escrow sequence>,"p":"<proof NFT>","x":<share index>,"y":"<share>"}`
4. **Anyone can release.** Once K approvals exist, the partner (or anyone else) reads them from the ledger, rebuilds the key, checks it against the `Condition`, and submits `EscrowFinish`. The release code tries every group of K, so one forged share can't block payment, and it names the verifier whose share didn't fit.
5. **Refund.** If K approvals never arrive before `CancelAfter`, the payer cancels and the funds return.

**What you have to trust:** the dealer deletes the key after splitting it, and fewer than K verifiers collude. Every approval is public and permanent, so collusion leaves a trail.

**Token note:** escrowing a token requires its issuer to set `asfAllowTrustLineLocking`. Check whether a production stablecoin issuer has done so before relying on it; otherwise escrow XRP.

## Pattern 2: native, once Smart Escrows ship (`proposals/smart-escrow-draft.rs`)

The dealer and key shares go away. **Verifiers vouch with Credentials (XLS-70, already live):** each issues the partner a credential of type `"PE:" + hash(deliveryId)`, and the partner accepts it. The escrow's `Data` lists K, the verifier accounts and the credential type. Its `escrow_finish` function counts the accepted credentials from those verifiers and allows the finish at K. Because Smart Escrows require `CancelAfter`, the refund path is built in.

Why credentials and not a direct check of the proof NFT: an NFT lives inside an owner's NFT page, which is awkward to look up and easy for the payer to fake by minting its own. A credential from a named independent verifier is a single ledger object with a direct keylet, and the escrow, not the payer, decides whose credentials count.

## Feedback for XLS-100

- A **K-of-N credential check** may be common enough to deserve a host-function helper.
- Escrows with Bytecode should be able to **emit a reason code** (not only allow or deny), so partners can see why a finish was refused.
- Document a **standard credential-type convention** for "attests to event X", so verifiers serve many programs without custom code.

## Security considerations

- **Dealer trust (pattern 1 only).** A dishonest dealer could keep the key. Mitigation: the dealer should be a different organization from the payer, and dealing can be done in public as a recorded ceremony. Pattern 2 removes the dealer.
- **Verifier collusion.** The threshold K and the independence of verifiers are the security. Verifiers should be credentialed by an independent party, not chosen by the payer alone.
- **Liveness.** If verifiers disappear, funds stay locked until `CancelAfter` and then return to the payer. Nothing is lost.
- **Front-running a finish** does nothing: funds can only go to the escrow's `Destination`.
- **Privacy.** Share memos and credential types reveal that a delivery was approved, not who received it.

## Reference implementation and tests

`blocks/proof-escrow.js` with tests in `test/blocks.test.js`. The tests cover: no proof, a self-reported proof, only two approvals, a forged share, three honest approvals releasing the escrow, the forger being named, and refund after the deadline. They run against a fake ledger that uses real xrpl.js signing; Testnet runs come next.
