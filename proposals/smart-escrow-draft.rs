// SPDX-License-Identifier: Apache-2.0
// DRAFT — NOT COMPILED OR TESTED. Smart Escrows (XLS-100) are still a draft amendment on a development network.
// Host-function and crate names below follow the examples in the XLS-100 spec (xrpl_std: get_current_escrow,
// credential_keylet, cache_ledger_obj, get_ledger_obj_nested_field) and will need adjusting to the released API.
//
// Proof Escrow, native version: the ledger itself checks that at least K of N named verifiers have vouched for
// the delivery, so no outside key holder is needed.
//
// How verifiers vouch: each verifier issues an XLS-70 Credential to the escrow's Destination (the partner) with
// CredentialType = "PE:" + first 16 bytes of SHA-256(deliveryId). The partner accepts it. Credentials are
// already live on mainnet, so verifiers can do this today; only this check needs Smart Escrows.
//
// Escrow `Data` layout (set once at EscrowCreate; up to 4 KB):
//   byte 0        K (approvals needed)
//   byte 1        N (number of verifiers, max 10)
//   bytes 2..18   CredentialType (19 bytes: "PE:" + 16-byte delivery hash)
//   then N × 20   verifier AccountIDs
// EscrowCreate must also set CancelAfter (required with Bytecode), which gives the payer a refund path.

#![no_std]
use xrpl_std::core::current_escrow::get_current_escrow;
use xrpl_std::core::ledger_objects::credential_keylet;
use xrpl_std::host::{cache_ledger_obj, get_ledger_obj_nested_field};
use xrpl_std::sfield;

const LSF_ACCEPTED: u32 = 0x0001_0000;
const CT_LEN: usize = 19;

#[no_mangle]
pub extern "C" fn escrow_finish() -> i32 {
    let escrow = get_current_escrow();
    let data = match escrow.get_data() { Ok(d) => d, Err(_) => return 0 };
    if data.len() < 2 + CT_LEN { return 0; }
    let k = data[0] as usize;
    let n = data[1] as usize;
    if k == 0 || k > n || n > 10 || data.len() < 2 + CT_LEN + n * 20 { return 0; }
    let cred_type = &data[2..2 + CT_LEN];
    let partner = match escrow.get_destination() { Ok(a) => a, Err(_) => return 0 };

    let mut approvals = 0usize;
    for i in 0..n {
        let start = 2 + CT_LEN + i * 20;
        let verifier = &data[start..start + 20];
        // Credential(subject = partner, issuer = verifier, type = cred_type)
        let keylet = match credential_keylet(&partner, verifier, cred_type) { Ok(k) => k, Err(_) => continue };
        let slot = match cache_ledger_obj(&keylet) { Ok(s) => s, Err(_) => continue };   // missing → not approved
        let flags: u32 = match get_ledger_obj_nested_field(slot, &[sfield::Flags]) { Ok(f) => f, Err(_) => continue };
        if flags & LSF_ACCEPTED == 0 { continue; }                                          // partner must accept
        approvals += 1;
        if approvals >= k { return 1; }                                                     // > 0 → finish allowed
    }
    0                                                                                       // not enough approvals
}
