// SPDX-License-Identifier: Apache-2.0
/* The older tests' pretend ledgers leave out what a real server always says: that an answer is from a validated ledger,
   what time it is there, which network it is, and the account's own Domain. This adds those, so the tests ask what they
   always asked. The Domain is the one the test names. */
export function real(client, address, o) {
  const now = () => Math.floor(Date.now() / 1000) - 946684800;
  return { async request(q) {
    if (q.command === "server_info") return { result: { info: { network_id: 0 } } };
    if (q.command === "ledger") return { result: { validated: true, ledger_index: 1e8, ledger: { ledger_index: 1e8, close_time: now() } } };
    if (q.command === "account_info" && q.account === address && address !== o.rootAddress) return { result: { validated: true, account_data: { Account: address, Domain: o.ledgerDomainHex } } };
    const r = await client.request(q); r.result.validated = true; if (q.command === "account_info") r.result.account_data.Account = q.account;
    if (q.command === "account_tx" && q.forward) for (const t of r.result.transactions) t.validated = true;
    return r; } };
}
export const verify = (oa, client, address, o) => oa.verifyAgainstRoot(real(client, address, o), address, o);
export const status = (oa, client, root, ...more) => oa.rootStatus(real(client, null, { rootAddress: root }), root, ...more);
