/* Round 50: mutation sweep. Every safety check in every block was switched off one at a time; a check whose removal
   no test noticed was only ever tested together with another rule that also blocked the attack. Each attack below
   breaks exactly ONE rule and leaves everything else valid, so each rule now has to stand on its own. */
import * as xrpl from "xrpl";
import * as split from "../blocks/atomic-split.js";
import * as bm from "../blocks/board-multisig.js";
import * as pgp from "../blocks/proof-gated-payout.js";
import * as pe from "../blocks/proof-escrow.js";
import * as pod from "../blocks/proof-of-delivery.js";
import * as rc from "../blocks/recipient-codes.js";
import * as pal from "../blocks/pallet-codes.js";
import * as card from "../blocks/donor-card.js";
import * as oa from "../blocks/official-addresses.js";
import * as po from "../blocks/price-oracle.js";
import * as trig from "../blocks/treasury-triggers.js";
import * as vault from "../blocks/treasury-vault.js";
const results = [], controls = [];
async function attack(a, n, fn) { let v; try { v = (await fn()) ? "GOT THROUGH" : "BLOCKED"; } catch (e) { v = "BLOCKED"; if (process.env.WHY) console.log("   why: " + e.message); } results.push(v); console.log(`${v === "BLOCKED" ? "✓ BLOCKED    " : "✗ GOT THROUGH"}  [${a}] ${n}`); }
async function control(n, fn) { let ok = false; try { ok = !!(await fn()); } catch (e) { console.log("   why: " + e.message); } controls.push(ok); console.log(`${ok ? "✓ WORKS      " : "✗ BROKEN     "}  [honest] ${n}`); }
const W = () => xrpl.Wallet.generate().address;

/* ---------- atomic-split: a program wallet co-signing a Batch ---------- */
const donor = W(), program = W(), reserve = W(), ops = W(), thief = W();
const gift = (drops = "1000000000", extra = {}) => ({ RawTransaction: { TransactionType: "Payment", Account: donor, Destination: program, Amount: drops, Flags: split.TF_INNER_BATCH, ...extra } });
const pay = (to, drops, extra = {}) => split.innerPayment(program, to, drops, null, extra);
const RULES = { minIn: 1000e6, asset: "XRP", expected: [{ to: reserve, amount: 30e6 }, { to: ops, amount: 70e6 }] };
const good = () => [gift(), pay(reserve, "30000000"), pay(ops, "70000000")];
const cos = (inners, flags = split.TF_ALL_OR_NOTHING, rules = RULES) => split.checkBatchForCosign({ Flags: flags, RawTransactions: inners }, program, rules).ok;
await attack("batch", "Batch mode is 'only one' instead of all-or-nothing (the gift can fail while the payouts go through)", async () => cos(good(), 0x00020000));
await attack("batch", "Batch mode is 'until failure'", async () => cos(good(), 0x00040000));
await attack("batch", "Co-signer is asked to sign a TrustSet hidden among the payouts", async () => cos([...good(), { RawTransaction: { TransactionType: "TrustSet", Account: program, LimitAmount: { currency: "USD", issuer: thief, value: "1e15" }, Flags: split.TF_INNER_BATCH } }]));
await attack("batch", "Reserve payout is in a token instead of XRP (same number)", async () => cos([gift(), pay(reserve, { currency: "USD", issuer: thief, value: "30000000" }), pay(ops, "70000000")]));
await attack("batch", "Operations payout carries a destination tag (routes it to someone's account at an exchange)", async () => cos([gift(), pay(reserve, "30000000"), pay(ops, "70000000", { DestinationTag: 4242 })]));
await attack("batch", "Operations payout has the partial-payment flag", async () => cos([gift(), pay(reserve, "30000000"), pay(ops, "70000000", { Flags: split.TF_INNER_BATCH | 0x00020000 })]));
await attack("batch", "An extra payout to a thief is added", async () => cos([...good(), pay(thief, "1000000")]));
await attack("batch", "The reserve payout is left out (its 3% stays with whoever runs the batch)", async () => cos([gift(), pay(ops, "70000000")]));
await attack("batch", "The gift is smaller than the co-signer was told (900 XRP instead of 1,000)", async () => cos([gift("900000000"), pay(reserve, "30000000"), pay(ops, "70000000")]));
await attack("batch", "submitBatch asked to get a co-signature with no rules for that co-signer", async () => {
  await split.submitBatch({ autofill: async t => t, submitAndWait: async () => ({ result: { validated: true, meta: { TransactionResult: "tesSUCCESS" } } }) }, xrpl.Wallet.generate(), good(), [xrpl.Wallet.generate()], {}); return true; });
await control("Correct Batch: 1,000 XRP gift in, exactly 30 and 70 out, all-or-nothing", async () => cos(good()));

/* ---------- board-multisig ---------- */
const never = { autofill: async () => { throw new Error("should not reach the ledger"); } };
await attack("board", "replaceSigner with the same key listed twice (one person, two votes)", async () => { const k = W(); await bm.replaceSigner(never, W(), [], [k, k, W()], 2); return true; });
await attack("board", "setSignerList with 33 signers (the ledger allows 32; a half-built list could lock the treasury)", async () => { await bm.setSignerList(never, xrpl.Wallet.generate(), Array.from({ length: 33 }, W), 17); return true; });
await attack("board", "Layout where recovery keys alone can sign", async () => bm.auditLayout({ boardWeight: 3, recoveryWeight: 5, quorum: 9 }, 5, 2, 3, 1).length === 0);
await attack("board", "Layout where 3 board members (the required number) can't sign", async () => bm.auditLayout({ boardWeight: 3, recoveryWeight: 1, quorum: 10 }, 5, 0, 3, 0).length === 0);
await attack("board", "Layout where 2 board members alone (fewer than required) can sign", async () => bm.auditLayout({ boardWeight: 5, recoveryWeight: 1, quorum: 9 }, 5, 3, 3, 1).length === 0);
await attack("board", "Layout where 0 board members plus recovery keys can sign (needs at least 1 board member)", async () => bm.auditLayout({ boardWeight: 3, recoveryWeight: 3, quorum: 9 }, 5, 3, 3, 1).length === 0);
await attack("board", "reviewAndSign called with no confirm step (signs without a human looking)", async () => { await bm.reviewAndSign(xrpl.Wallet.generate(), { TransactionType: "Payment", Account: W(), Destination: W(), Amount: "1", Sequence: 1, Fee: "12", LastLedgerSequence: 99999 }, {}); return true; });
await control("Standard 5 board + 3 recovery layout passes its own audit", async () => bm.auditLayout().length === 0);

/* ---------- proof-gated-payout: paying a partner on proof ---------- */
const piss = W(), partnerP = W(), payer = W();
const nftIdOf = (iss, seq) => { const scr = (7001 ^ ((Math.imul(384160001, seq) + 2459) >>> 0)) >>> 0; return ("0008" + "0000" + xrpl.decodeAccountID(iss).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "") + scr.toString(16).padStart(8, "0") + seq.toString(16).padStart(8, "0")).toUpperCase(); };
async function payoutCase({ rec = { id: "D1", pa: partnerP, v: 100 }, invoiceFor = null, confirm = async () => true, history = [], tx = {} } = {}) {
  const id = nftIdOf(piss, 7), inv = await pgp.invoiceIdFor(invoiceFor || id);
  const blob = xrpl.encode({ TransactionType: "Payment", Account: payer, Destination: partnerP, Amount: "1000000", InvoiceID: inv, Sequence: 1, Fee: "12", LastLedgerSequence: 99999, SigningPubKey: "", ...tx });
  const c = { async request(q) {
    if (q.command === "account_nfts") return { result: { account_nfts: [{ NFTokenID: id, Issuer: piss, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify(rec)) }] } };
    if (q.command === "account_tx") return { result: { transactions: history } };
    throw new Error("unexpected " + q.command); } };
  return (await pgp.verifyPayout(c, { blob, proofNftId: id }, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: piss, confirm })).ok;
}
await attack("payout", "Payment carries the InvoiceID of a DIFFERENT proof (one proof used to justify another payment)", async () => payoutCase({ invoiceFor: nftIdOf(piss, 8) }));
await attack("payout", "Proof record names no partner", async () => payoutCase({ rec: { id: "D1", v: 100 } }));
await attack("payout", "Outside confirmation says NO (the recipient never confirmed)", async () => payoutCase({ confirm: async () => false }));
await attack("payout", "Payer history goes on for more pages than can be checked (an earlier payment could be hiding)", async () => {
  const id = nftIdOf(piss, 7), inv = await pgp.invoiceIdFor(id), blob = xrpl.encode({ TransactionType: "Payment", Account: payer, Destination: partnerP, Amount: "1000000", InvoiceID: inv, Sequence: 1, Fee: "12", LastLedgerSequence: 99999, SigningPubKey: "" });
  const c = { async request(q) { if (q.command === "account_nfts") return { result: { account_nfts: [{ NFTokenID: id, Issuer: piss, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ id: "D1", pa: partnerP })) }] } };
    return { result: { transactions: [], marker: "more" } }; } };
  return (await pgp.verifyPayout(c, { blob, proofNftId: id }, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: piss, confirm: async () => true, maxPages: 3 })).ok; });
await control("Proper payout: bound to its proof, names the partner, confirmed, never paid before", async () => payoutCase());

/* ---------- proof-escrow ---------- */
const orgE = W(), partE = W(), vE = [W(), W(), W()], RE = 946684800, nowR = () => Math.floor(Date.now() / 1000) - RE;
const lockFake = { async request(q) { if (q.command === "account_objects") return { result: { account_objects: [] } }; throw new Error("stop before submitting"); } };
await attack("escrow", "Lock with a checker listed twice (one person holds two approvals)", async () => { const v = W(); await pe.lockForDelivery(lockFake, xrpl.Wallet.generate(), { partner: partE, amount: "1000", condition: "A0", requirement: { verifiers: [v, v, W()], k: 2 } }); return true; });
await attack("escrow", "Lock needing only 1 approval", async () => { await pe.lockForDelivery(lockFake, xrpl.Wallet.generate(), { partner: partE, amount: "1000", condition: "A0", requirement: { verifiers: vE, k: 1 } }); return true; });
await attack("escrow", "Secret split with k=1 (any single share opens it)", async () => { pe.splitSecret(new Uint8Array(32), 3, 1); return true; });
const escrowClient = (node, createTx) => ({ async request(q) { if (q.command === "ledger_entry") return { result: { node } }; if (q.command === "tx") return { result: { tx_json: createTx } };
  if (q.command === "account_nfts") return { result: { account_nfts: [] } }; throw new Error("unexpected " + q.command); } });
const peMemo = o => [{ Memo: { MemoData: xrpl.convertStringToHex(JSON.stringify({ t: "pe", ...o })) } }];
const esc = (o = {}) => ({ Account: orgE, Destination: partE, Amount: "1000000000", CancelAfter: nowR() + 60 * 86400, PreviousTxnID: "E", ...o });
const terms = (node, memo) => pe.checkEscrowTerms(escrowClient(node, { TransactionType: "EscrowCreate", Account: orgE, Destination: partE, Memos: memo }), { owner: orgE, sequence: 1, partner: partE, trustedVerifiers: vE }).then(r => r.ok);
await attack("escrow", "Escrow that names no checkers at all", async () => terms(esc(), []));
await attack("escrow", "Escrow lists the same trusted checker twice (so 2 approvals = 1 person)", async () => terms(esc(), peMemo({ v: [vE[0], vE[0], vE[1]], k: 2 })));
await attack("escrow", "Escrow that can't be released before it can be refunded (release date after refund date)", async () => terms(esc({ FinishAfter: nowR() + 90 * 86400 }), peMemo({ v: vE, k: 2 })));
const dlv = (createTx, node = esc()) => pe.checkEscrowDelivery(escrowClient(node, createTx), { requirePhoto: false, owner: orgE, sequence: 1, confirm: async () => true }).then(r => r.ok);
await attack("escrow", "Verifier is pointed at an escrow whose 'create' transaction was made by someone else", async () => dlv({ TransactionType: "EscrowCreate", Account: W(), Destination: partE, Memos: peMemo({ d: "D1", pi: piss, mv: 5 }) }));
await attack("escrow", "Escrow's requirement names no delivery", async () => dlv({ TransactionType: "EscrowCreate", Account: orgE, Destination: partE, Memos: peMemo({ pi: piss, mv: 5 }) }));
await attack("escrow", "Escrow's requirement states no value (any tiny delivery would do)", async () => dlv({ TransactionType: "EscrowCreate", Account: orgE, Destination: partE, Memos: peMemo({ d: "D1", pi: piss }) }));
await attack("escrow", "checkDelivery with no outside confirmation configured", async () => (await pe.checkDelivery(escrowClient(esc(), {}), { deliveryId: "D1", proofIssuer: piss })).ok);
await control("Fair escrow terms: 2 of 3 trusted checkers, 60-day refund date", async () => terms(esc(), peMemo({ v: vE, k: 2 })));

/* ---------- proof-of-delivery, recipient codes, pallets ---------- */
await attack("proof", "Proof record too big for the ledger's NFT limit (would be cut off, losing fields)", async () => { pod.recordToUri({ t: "pod", id: "x".repeat(300) }); return true; });
await attack("proof", "Photo fingerprint from a 63-pixel or non-number thumbnail", async () => { try { pod.photoFingerprint(new Array(63).fill(1)); return true; } catch (_) {} pod.photoFingerprint([...new Array(63).fill(1), NaN]); return true; });
await attack("codes", "Code issued with no delivery id", async () => { rc.issueCode(rc.createStore(), "", { to: "c-" + Math.random(), site: "Site" }); return true; });
await attack("codes", "Second code issued for the same delivery (an insider gets a code of their own)", async () => { const s = rc.createStore(); rc.issueCode(s, "D1", { to: "c-" + Math.random(), site: "Site" }); rc.issueCode(s, "D1", { to: "c-" + Math.random(), site: "Site" }); return true; });
await attack("codes", "Code with only 4 digits", async () => { rc.issueCode(rc.createStore(), "D1", { digits: 4, to: "c-" + Math.random(), site: "Site" }); return true; });
await attack("codes", "Code that never expires (or lasts a month)", async () => { rc.issueCode(rc.createStore(), "D1", { ttlMs: 30 * 86400e3, to: "c-" + Math.random(), site: "Site" }); return true; });
await attack("codes", "Code entered for a delivery that never got one", async () => rc.checkCode(rc.createStore(), "NOPE", "123456").ok);
const reg = pal.createRegistry(), padd = (o, opts = { verify: () => true }) => pal.registerPallet(reg, { code: "P-X", supplier: "S", contents: "rice", weightKg: 1, purchaseOrder: "PO", signature: "s", ...o }, opts);
await attack("pallet", "Pallet registered with no signature check at all", async () => { padd({ code: "P-A" }, {}); return true; });
await attack("pallet", "Pallet with no destination when destinations are required", async () => { padd({ code: "P-B" }, { verify: () => true, requireDestination: true }); return true; });
await attack("pallet", "Pallet with an empty code", async () => { padd({ code: "  " }); return true; });
await attack("pallet", "Two pallets with the same code (one scan would count for both)", async () => { padd({ code: "P-C" }); padd({ code: "p-c" }); return true; });
await attack("pallet", "Drop-off with a broken seal counts as delivered", async () => { padd({ code: "P-D" }); const t0 = Date.now() - 7200e3; pal.scan(reg, "P-D", "pickup", { site: "Depot", time: t0 });
  return pal.scan(reg, "P-D", "drop", { site: "Shelter", time: t0 + 3600e3, seal: "broken" }).ok; });

/* ---------- donor cards ---------- */
const cIss = W(), cDonor = W();
const offerCheck = (node) => card.checkCardOffer({ async request() { if (node instanceof Error) throw node; return { result: { node } }; } }, "AB".repeat(32), { issuer: cIss, donor: cDonor });
const realCardId = (() => { const scr = (card.TAXON_CARD ^ ((Math.imul(384160001, 1) + 2459) >>> 0)) >>> 0; return ("0009" + "0000" + xrpl.decodeAccountID(cIss).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "") + scr.toString(16).padStart(8, "0") + "00000001").toUpperCase(); })();
const offer = o => ({ LedgerEntryType: "NFTokenOffer", Flags: 1, Owner: cIss, Destination: cDonor, Amount: "0", NFTokenID: realCardId, ...o });
await attack("card offer", "Offer id that doesn't exist on the ledger", async () => (await offerCheck(new Error("entryNotFound"))).ok);
await attack("card offer", "The 'offer' is some other ledger object (a check, say)", async () => (await offerCheck(offer({ LedgerEntryType: "Check" }))).ok);
await attack("card offer", "Free offer of a REAL card, but made by someone other than the issuer (a reseller)", async () => (await offerCheck(offer({ Owner: W() }))).ok);
await attack("card offer", "Offer with a malformed NFT id", async () => (await offerCheck(offer({ NFTokenID: "XYZ" }))).ok);
await control("Real free card offer from the issuer to this donor", async () => (await offerCheck(offer({}))).ok);
await attack("donor id", "KYC provider uses a short, guessable salt (IDs could be reversed by trying names)", async () => !!(await card.saltedDonorId("short", { legalName: "Ann", birthDate: "1990-01-01", govIdNumber: "123" })));
const creg = card.createCardRegistry(); card.registerCard(creg, "d1", { address: W(), nftId: "N1" });
await attack("gifts", "Gift recorded for a donor with no card", async () => !!card.addGift(creg, "nobody", { usd: 50, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
await attack("gifts", "Negative gift recorded (lowers someone's total)", async () => !!card.addGift(creg, "d1", { usd: -50, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }));
await attack("gifts", "Card gift labelled with an unknown method ('crypto') to dodge the clearing period", async () => !!card.addGift(creg, "d1", { usd: 500, atMs: Date.now() - 1, method: "crypto", ref: "g" + Math.random() }));
await attack("gifts", "Chargeback recorded against a donor with no card", async () => { card.applyChargeback(creg, "nobody", 50); return true; });
await attack("cards", "Revoking a card that doesn't exist (or twice), writing a fake reason on the ledger", async () => { await card.revokeWithReason(never, xrpl.Wallet.generate(), creg, "nobody", { reason: "x" }); return true; });
await attack("cards", "Replacing a card for someone with no card on record", async () => { await card.replaceCard(never, xrpl.Wallet.generate(), creg, "nobody", xrpl.Wallet.generate(), {}, { kycIssuer: W() }); return true; });
await attack("cards", "Replacing a card without naming the KYC issuer (re-verification can't be checked)", async () => { await card.replaceCard(never, xrpl.Wallet.generate(), creg, "d1", xrpl.Wallet.generate(), {}, {}); return true; });
const vreg = card.createCardRegistry(), voteFor = (id, choice) => { const a = W(); card.registerCard(vreg, id, { address: a, nftId: "N" }); card.addGift(vreg, id, { usd: 500, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }); return { donorId: id, address: a, choice }; };
await attack("tally", "Count run with a 7-day clearing period for card money (instead of 120)", async () => { card.tallyVotes([voteFor("a", "X")], new Set(["a"]), vreg, { snapshotMs: Date.now() - 1,  cardClearDays: 7 }); return true; });
await attack("tally", "Write-in vote for an option not on the ballot", async () => card.tallyVotes([voteFor("b", "My Shell Org")], new Set(["b"]), vreg, { snapshotMs: Date.now() - 1,  ballot: ["Org A", "Org B"] }).counted > 0);
await attack("tally", "Vote from a card revoked after the snapshot", async () => { const v = voteFor("c", "Org A"); vreg.get("c").revoked = true; return card.tallyVotes([v], new Set(["c"]), vreg, { snapshotMs: Date.now() - 1,  ballot: ["Org A"] }).counted > 0; });
await attack("tally", "Vote-selling check run without saying when the vote was (window can't be placed)", async () => { await card.flagVoteSelling(never, [], {}); return true; });

/* ---------- official addresses: the root account ---------- */
const rootOk = { info: { Account: "r", Flags: 0x00100000 }, signers: { SignerQuorum: 4, SignerEntries: Array.from({ length: 7 }, () => ({ SignerEntry: { Account: W(), SignerWeight: 1 } })) }, ageDays: 400 };
const rootClient = (o) => ({ async request(q) {
  if (q.command === "account_info") { if (o.info instanceof Error) throw o.info; return { result: { account_data: o.info } }; }
  if (q.command === "account_objects") { if (o.signers instanceof Error) throw o.signers; return { result: { account_objects: o.signers ? [{ LedgerEntryType: "SignerList", ...o.signers }] : [] } }; }
  if (q.command === "account_tx") { if (o.age instanceof Error) throw o.age; return { result: { transactions: q.forward ? [{ tx_json: { date: Math.floor(Date.now() / 1000) - 946684800 - o.ageDays * 86400 } }] : (o.list ? [{ tx_json: { TransactionType: "AccountSet", Account: "x", Memos: oa.officialListMemo(o.list) }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500 }] : []) } }; }
  throw new Error("unexpected"); } });
const status = o => oa.rootStatus(rootClient({ ...rootOk, ...o }), W()).then(p => p.length === 0);
await attack("root", "Root's master key is still on (one person could post a new official list)", async () => status({ info: { Flags: 0 } }));
await attack("root", "Root account doesn't exist on this network", async () => status({ info: new Error("actNotFound") }));
await attack("root", "Root's signer list can't be read (server error): treated as fine?", async () => status({ signers: new Error("timeout") }));
await attack("root", "Root's creation date can't be read: treated as old enough?", async () => status({ age: new Error("timeout") }));
await control("Genuine root: master key off, 4-of-7 board, 400 days old", async () => status({}));
const hexOf = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, "0")).join("");
const donateAddr = W(), rootAddr = W();
await attack("root", "Everything checks out, but the domain mixes alphabets (a look-alike site)", async () => (await oa.verifyAgainstRoot(rootClient({ ...rootOk, list: [donateAddr] }), donateAddr, { rootAddress: rootAddr, pinnedRoots: [rootAddr], tomlText: `[[ACCOUNTS]]\naddress = "${donateAddr}"\n`, ledgerDomainHex: hexOf("exаmple.org"), expectedDomain: "exаmple.org" })).ok);
await attack("root", "Root never published an official list", async () => (await oa.verifyAgainstRoot(rootClient({ ...rootOk }), donateAddr, { rootAddress: rootAddr, pinnedRoots: [rootAddr], tomlText: `[[ACCOUNTS]]\naddress = "${donateAddr}"\n`, ledgerDomainHex: hexOf("program.org"), expectedDomain: "program.org" })).ok);

/* ---------- prices ---------- */
await attack("prices", "Median of no prices at all", async () => Number.isFinite(po.medianOf([NaN, undefined])));
await attack("prices", "Median price with no list of vetted providers (anyone's feed counts)", async () => { await po.medianPrice(never, "XRP", "USD", [{ account: W() }]); return true; });
const feedsP = [W(), W(), W()];
const feedClient = (prices, amm) => ({ async request(q) {
  if (q.command === "ledger_entry") { const i = feedsP.indexOf(q.oracle.account); if (i < 0 || prices[i] == null) throw new Error("entryNotFound");
    return { result: { node: { LastUpdateTime: Math.floor(Date.now() / 1000) - 30, PriceDataSeries: [{ PriceData: { BaseAsset: "XRP", QuoteAsset: "USD", AssetPrice: Math.round(prices[i] * 1e6).toString(16), Scale: 6 } }] } } }; }
  if (q.command === "amm_info") return { result: { amm: amm } }; throw new Error("unexpected"); } });
await attack("prices", "Only 2 of the 3 vetted feeds answer; a price is used anyway", async () => (await po.medianPrice(feedClient([0.5, 0.5, null]), "XRP", "USD", feedsP.map(account => ({ account })), { approvedProviders: feedsP })) > 0);
const RLH = "524C555344000000000000000000000000000000", RLI = W(), mk = { XRP: { asset: { currency: "XRP" }, asset2: { currency: RLH, issuer: RLI } } };
const lv = (amm, extra = {}) => po.liveValuer(feedClient([0.5, 0.5, 0.5], amm), { oracles: feedsP.map(account => ({ account })), approvedProviders: feedsP, markets: mk, stables: [RLH + "." + RLI], ...extra });
const goodPool = { amount: "1000000000000", amount2: { currency: RLH, issuer: RLI, value: "500000" } };
await attack("prices", "Prices allowed to be reused for a whole day", async () => { lv(goodPool, { maxAgeMs: 86400e3 }); return true; });
await attack("prices", "XRP valued with no market configured to cross-check it", async () => (await lv(goodPool, { markets: {} })("1000000")) > 0);
await attack("prices", "The pool is empty (zero on one side): its 'price' is infinity or zero", async () => (await lv({ amount: "0", amount2: { currency: RLH, issuer: RLI, value: "500000" } })("1000000")) > 0);
await attack("prices", "XRP amount written as '1e6' or '-5' or '1.5' (not whole drops)", async () => { for (const a of ["1e6", "-5", "1.5"]) { try { await lv(goodPool)(a); return true; } catch (_) {} } return false; });
await attack("prices", "Amount is null or a number instead of a ledger amount", async () => { for (const a of [null, 5]) { try { await lv(goodPool)(a); return true; } catch (_) {} } return false; });
await attack("prices", "Token amount with value 'NaN' or '-100'", async () => { for (const v of ["NaN", "-100"]) { try { await lv(goodPool)({ currency: RLH, issuer: RLI, value: v }); return true; } catch (_) {} } return false; });
await attack("prices", "Token with a market entry that names no pool to compare against", async () => (await lv(goodPool, { markets: { ...mk, ETH: { asset: { currency: "ETH", issuer: W() } } } })({ currency: "ETH", issuer: W(), value: "1" })) > 0);
await control("XRP and RLUSD valued normally", async () => (await lv(goodPool)("2000000")) === 1 && (await lv(goodPool)({ currency: RLH, issuer: RLI, value: "7" })) === 7);

/* ---------- triggers ---------- */
const OT = { ...trig.ROUND_DEFAULTS, delayLedgers: [20, 20] }, pubT = W(), lh = L => (L.toString(16) + "CD").repeat(64).slice(0, 64).toUpperCase();
await attack("triggers", "Round committed without the 30-day inflow figure (it could be changed later to steer the buy)", async () => { await trig.commitRound(1000, OT, undefined); return true; });
const rr = await trig.commitRound(1000, OT, 1e6);
await attack("triggers", "Round opened without saying which target ledger it was for", async () => { await trig.openRound({ commit: rr.commit, shares: rr.shares.slice(0, 4), ledgerHash: lh(1020), inflow30d: 1e6 }, OT); return true; });
await attack("triggers", "Round opened with too few board shares (the same share sent 4 times)", async () => { await trig.openRound({ commit: rr.commit, shares: [rr.shares[0], rr.shares[0], rr.shares[0], rr.shares[0]], ledgerHash: lh(1020), inflow30d: 1e6, targetLedger: rr.targetLedger }, OT); return true; });
await attack("triggers", "Reveal with a made-up secret that gives a convenient trigger", async () => (await trig.verifyRound({ commit: rr.commit, secretHex: "11".repeat(32), ledgerHash: lh(1020), inflow30d: 1e6, amount: 1, targetLedger: rr.targetLedger }, OT)).ok);
const opened = await trig.openRound({ commit: rr.commit, shares: rr.shares.slice(0, 4), ledgerHash: lh(rr.targetLedger), inflow30d: 1e6, targetLedger: rr.targetLedger }, OT);
const roundTx = (o = {}) => ({ validated: true, ledger_index: 1000, hash: "C", meta: { TransactionResult: "tesSUCCESS" }, tx_json: { Account: pubT, Memos: trig.roundMemo(rr) }, ...o });
const roundClient = (ct, { pages = 1, ledgerHash = lh(rr.targetLedger) } = {}) => { let n = 0; return { async request(q) {
  if (q.command === "tx") return { result: ct };
  if (q.command === "account_tx") { n++; return { result: { transactions: n === 1 ? [ct] : [], marker: n < pages ? "m" : undefined } }; }
  if (q.command === "ledger") return { result: { ledger_hash: ledgerHash } }; throw new Error("unexpected"); } }; };
const vr = (ct, extra = {}, cl = {}) => trig.verifyRoundOnLedger(roundClient(ct, cl), { publisher: pubT, commit: rr.commit, targetLedger: rr.targetLedger, secretHex: opened.secretHex, ledgerHash: lh(rr.targetLedger), inflow30d: 1e6, amount: opened.amount, commitTxHash: "C", ...extra }, OT).then(r => r.ok);
await attack("triggers", "No commitment transaction given", async () => vr(roundTx(), { commitTxHash: undefined }));
await attack("triggers", "Commitment transaction was never validated (it may never have happened)", async () => vr(roundTx({ validated: false })));
await attack("triggers", "Commitment transaction failed on the ledger", async () => vr(roundTx({ meta: { TransactionResult: "tecNO_PERMISSION" } })));
await attack("triggers", "Commitment from another account (the only thing wrong with it)", async () => vr(roundTx({ tx_json: { Account: W(), Memos: trig.roundMemo(rr) } })));
await attack("triggers", "Target ledger can't be read: the reveal is accepted anyway?", async () => vr(roundTx(), {}, { ledgerHash: "" }));
await attack("triggers", "Publisher history longer than can be checked (an overlapping round could hide past the end)", async () => vr(roundTx(), {}, { pages: 50 }));
await control("Honest round verifies on the ledger", async () => vr(roundTx()));
const sitesT = Array.from({ length: 10 }, (_, i) => "S" + i);
await attack("audit pick", "Pick 0 sites (or more sites than exist)", async () => { for (const k of [0, 11]) { try { await trig.commitPick(sitesT, k, 1000, OT); return true; } catch (_) {} } return false; });
const pk = await trig.commitPick(sitesT, 3, 1000, OT), pickedRight = await trig.fairPick(sitesT, 3, pk.seed, lh(pk.targetLedger));
const pickTx = (o = {}) => ({ validated: true, ledger_index: 1000, hash: "P", meta: { TransactionResult: "tesSUCCESS" }, tx_json: { Account: pubT, Memos: trig.pickMemo(pk) }, ...o });
const vp = (ct, extra = {}, cl = {}) => trig.verifyPickOnLedger(roundClient(ct, { ledgerHash: lh(pk.targetLedger), ...cl }), { publisher: pubT, commitTxHash: "P", seed: pk.seed, items: sitesT, k: 3, picked: pickedRight, ...extra }, OT).then(r => r.ok);
await attack("audit pick", "No publisher pinned in the checker", async () => vp(pickTx(), { publisher: undefined }));
await attack("audit pick", "Pick's commitment never validated", async () => vp(pickTx({ validated: false })));
await attack("audit pick", "Transaction given doesn't publish a pick at all", async () => vp(pickTx({ tx_json: { Account: pubT, Memos: trig.roundMemo(rr) } })));
await attack("audit pick", "Site list quietly changed after publishing (one site dropped, one added)", async () => vp(pickTx(), { items: [...sitesT.slice(0, 9), "S99"] }));
await attack("audit pick", "Different seed revealed than the one committed", async () => vp(pickTx(), { seed: "00".repeat(32) }));
await attack("audit pick", "Pick published only 5 ledgers before its target (the publisher could already see where things were heading)", async () => vp(pickTx({ ledger_index: pk.targetLedger - 5 })));
await attack("audit pick", "Another pick from the same publisher was open at the same time", async () => {
  const pk2 = await trig.commitPick(sitesT, 3, 1001, OT), other = { validated: true, ledger_index: 1001, hash: "P2", meta: { TransactionResult: "tesSUCCESS" }, tx_json: { Account: pubT, Memos: trig.pickMemo(pk2) } };
  const cl = { async request(q) { if (q.command === "tx") return { result: pickTx() }; if (q.command === "account_tx") return { result: { transactions: [other, pickTx()] } }; if (q.command === "ledger") return { result: { ledger_hash: lh(pk.targetLedger) } }; throw new Error("x"); } };
  return (await trig.verifyPickOnLedger(cl, { publisher: pubT, commitTxHash: "P", seed: pk.seed, items: sitesT, k: 3, picked: pickedRight }, OT)).ok; });
await attack("audit pick", "Target ledger can't be read", async () => vp(pickTx(), {}, { ledgerHash: "" }));
await attack("audit pick", "Published picks differ from what the seed and ledger give (insider swapped one site)", async () => vp(pickTx(), { picked: [...pickedRight.slice(0, 2), sitesT.find(x => !pickedRight.includes(x))] }));
await control("Honest audit pick verifies", async () => vp(pickTx()));

/* ---------- treasury alarm: each alert on its own ---------- */
const trV = W(), alert = (tx, level = "high") => vault.watchTreasury([{ hash: "H", tx_json: { Account: trV, ...tx }, meta: { TransactionResult: "tesSUCCESS" } }], trV, {}).some(a => a.level === level);
await attack("alarm", "Treasury's master key switched back ON, with no alert", async () => !alert({ TransactionType: "AccountSet", ClearFlag: 4 }));
await attack("alarm", "A regular key set on the treasury, with no alert", async () => !alert({ TransactionType: "SetRegularKey", RegularKey: W() }));
await attack("alarm", "A locked slice cancelled early, with no alert", async () => !alert({ TransactionType: "EscrowCancel", Owner: trV, OfferSequence: 3 }, "medium"));

/* ---------- refused for the RIGHT reason ----------
   An attack that stops on some unrelated error later in the code proves nothing about the rule it targets. These pass
   only if the specific rule refuses (its message), so removing that rule makes the test fail. */
const why = async fn => { try { const r = await fn(); if (r && r.ok === false) return [r.reason, ...(r.reasons || []), ...(r.problems || [])].join(" | "); if (Array.isArray(r)) return r.join(" | "); if (r && Array.isArray(r.rejected)) return r.rejected.map(x => x.why).join(" | "); return ""; } catch (e) { return "THROW " + e.message; } };
const refused = async (re, fn) => re.test(await why(fn));
/* a ledger that accepts the transaction but says it FAILED (tec): every submit helper must throw, not report success */
const failing = { autofill: async t => ({ ...t, Fee: "12", Sequence: 7, LastLedgerSequence: 99999 }), submitAndWait: async () => ({ result: { validated: true, hash: "F", meta: { TransactionResult: "tecNO_PERMISSION" } } }),
  request: async q => q.command === "account_objects" ? { result: { account_objects: [] } } : { result: {} } };
const w1 = xrpl.Wallet.generate();
// a payout that passes every check, on a ledger where the payment itself then fails
const failingIssuer = W(), failingPartner = W(), failingPayer = xrpl.Wallet.generate();
const failingId = ("0008" + "0000" + xrpl.decodeAccountID(failingIssuer).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "") + "00001B59" + "00000009").toUpperCase();
const failingPre = { proofNftId: failingId, blob: failingPayer.sign({ TransactionType: "Payment", Account: failingPayer.address, Destination: failingPartner, Amount: "1000000", InvoiceID: await pgp.invoiceIdFor(failingId), Sequence: 1, Fee: "12", LastLedgerSequence: 99999 }).tx_blob };
const failingPayout = { ...failing, request: async q => q.command === "account_nfts" ? { result: { account_nfts: [{ NFTokenID: failingId, Issuer: failingIssuer, NFTokenTaxon: 7001, URI: xrpl.convertStringToHex(JSON.stringify({ id: "D9", pa: failingPartner, v: 100 })) }] } } : { result: { transactions: [] } } };
await attack("failed tx", "Board's signer-list change FAILED on the ledger, but the helper reports success", async () => !(await refused(/tecNO_PERMISSION/, () => bm.setSignerList(failing, w1, [W(), W(), W()], 2))));
await attack("failed tx", "Master-key switch-off FAILED, but the helper reports success (treasury still has a single key)", async () => !(await refused(/tecNO_PERMISSION/, () => bm.disableMasterKey(failing, w1))));
await attack("failed tx", "Donor card minting FAILED, but a card is recorded", async () => !(await refused(/tecNO_PERMISSION/, () => card.mintCard(failing, w1, xrpl.Wallet.generate(), { t: "card", tot: 1 }))));
await attack("failed tx", "Price publishing FAILED, but reported done", async () => !(await refused(/tecNO_PERMISSION/, () => po.publishPrices(failing, w1, { XRP: 0.5 }))));
await attack("failed tx", "Delivery escrow FAILED to lock, but reported locked", async () => !(await refused(/tecNO_PERMISSION/, () => pe.lockForDelivery(failing, w1, { partner: W(), amount: "1000", condition: "A0", requirement: { verifiers: [W(), W(), W()], k: 2 } }))));
await attack("failed tx", "Checker's approval FAILED to post, but reported posted", async () => { const dd = await pe.deal(3, 2), fc = { ...failing, request: async q => q.command === "ledger_entry" ? { result: { node: { index: "E", Condition: dd.condition } } } : q.command === "account_tx" ? { result: { transactions: [] } } : failing.request(q) };
  return !(await refused(/tecNO_PERMISSION/, () => pe.attest(fc, w1, { owner: W(), sequence: 1, share: dd.shares[0], proofNft: "00", condition: dd.condition }))); });
await attack("failed tx", "Proof NFT mint FAILED, but reported minted", async () => !(await refused(/tecNO_PERMISSION/, () => pod.mintProof(failing, w1, { t: "pod", id: "D1" }))));
await attack("failed tx", "Partner payout FAILED, but reported paid", async () => !(await refused(/tecNO_PERMISSION/, () => pgp.settlePayout(failingPayout, failingPre, { payoutLimit: { asset: "XRP", max: 1e9 }, proofIssuer: failingIssuer, confirm: async () => true }))));
await attack("failed tx", "Payout escrow FAILED to lock / release, but reported done", async () => !((await refused(/tecNO_PERMISSION/, () => pgp.lockEscrow(failing, w1, { destination: W(), amount: "1", condition: "A0" }))) && (await refused(/tecNO_PERMISSION/, () => pgp.releaseEscrow(failing, w1, { owner: W(), sequence: 1, condition: "A0", fulfillment: "A0" })))));
await attack("failed tx", "Plain gift split (no Batch) FAILED on the first payment, but reported done", async () => !(await refused(/tecNO_PERMISSION/, () => split.settleGift({ ...failing, request: async () => { throw new Error("notSupported"); } }, { source: w1, program: xrpl.Wallet.generate(), reserveAddr: W(), opsAddr: W(), amount: 100, shares: { reserve: 0.03, ops: 0.07 }, makeAmount: n => String(Math.round(n * 1e6)) }))));
await attack("batch", "An extra payout in a TOKEN to a thief (not one of the expected payouts) is skipped instead of refused", async () => cos([...good(), pay(thief, { currency: "USD", issuer: thief, value: "5" })]));
await attack("batch", "submitBatch with no co-sign rules", async () => !(await refused(/no co-sign rules for/, () => split.submitBatch(failing, w1, good(), [xrpl.Wallet.generate()], {}))));
await attack("batch", "Batch goes through but its inner payments can't be confirmed: reported as done", async () => {
  const c = { autofill: async t => ({ ...t, Fee: "12", Sequence: 7, LastLedgerSequence: 99999 }), submitAndWait: async () => ({ result: { validated: true, hash: "B", meta: { TransactionResult: "tesSUCCESS" } } }), request: async () => { throw new Error("txnNotFound"); } };
  const realT = globalThis.setTimeout; globalThis.setTimeout = (f) => realT(f, 0);
  try { return !(await refused(/not confirmed/, () => split.submitBatch(c, w1, [split.innerPayment(w1.address, W(), "1000")], [], {}))); } finally { globalThis.setTimeout = realT; } });
await attack("board", "replaceSigner with a duplicated key", async () => !(await refused(/twice/, () => { const k = W(); return bm.replaceSigner(failing, W(), [], [k, k, W()], 2); })));
await attack("board", "33-signer list", async () => !(await refused(/at most 32/, () => bm.buildSignerEntries({ board: Array.from({ length: 33 }, W) }))));
await attack("board", "Layout where recovery keys alone can sign", async () => !(await refused(/recovery keys alone/, () => bm.auditLayout({ boardWeight: 3, recoveryWeight: 5, quorum: 9 }, 5, 2, 3, 1))));
await attack("board", "Layout where 3 board members can't sign", async () => !(await refused(/3 board members can't sign/, () => bm.auditLayout({ boardWeight: 3, recoveryWeight: 1, quorum: 10 }, 5, 0, 3, 0))));
await attack("board", "Layout where 2 board members alone can sign", async () => !(await refused(/2 board members alone/, () => bm.auditLayout({ boardWeight: 5, recoveryWeight: 1, quorum: 9 }, 5, 3, 3, 1))));
await attack("board", "Layout where board members below the minimum plus recovery keys can sign", async () => !(await refused(/1 board members with \d recovery keys can sign/, () => bm.auditLayout({ boardWeight: 3, recoveryWeight: 3, quorum: 9 }, 5, 3, 3, 2))));
await attack("board", "reviewAndSign with no confirm step", async () => !(await refused(/needs a confirm/, () => bm.reviewAndSign(w1, { TransactionType: "Payment", Account: W(), Destination: W(), Amount: "1", Sequence: 1, Fee: "12", LastLedgerSequence: 99999 }, {}))));
await attack("cards", "Card data too big for the ledger's NFT field (would be cut off)", async () => !(await refused(/256|512|too (big|long)|exceeds/i, () => card.mintCard(failing, w1, xrpl.Wallet.generate(), { t: "card", pad: "x".repeat(400) }))));
await attack("gifts", "Gift for a donor with no card", async () => !(await refused(/no card/, () => card.addGift(creg, "nobody", { usd: 5, atMs: Date.now() - 1, method: "ledger", ref: [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("") }))));
await attack("gifts", "Chargeback for a donor with no card", async () => !(await refused(/no card/, () => card.applyChargeback(creg, "nobody", 5))));
await attack("cards", "Revoke a card that doesn't exist", async () => !(await refused(/no active card/, () => card.revokeWithReason(failing, w1, creg, "nobody", { reason: "x" }))));
await attack("cards", "Replace a card nobody has", async () => !(await refused(/no card on record/, () => card.replaceCard(failing, w1, creg, "nobody", xrpl.Wallet.generate(), {}, { kycIssuer: W() }))));
await attack("cards", "Replace a card without naming the KYC issuer", async () => !(await refused(/KYC issuer/, () => card.replaceCard(failing, w1, creg, "d1", xrpl.Wallet.generate(), {}, {}))));
await attack("tally", "Write-in vote is rejected, and for being off the ballot", async () => !(await refused(/not an option on the ballot/, () => card.tallyVotes([voteFor("b2", "My Shell Org")], new Set(["b2"]), vreg, { snapshotMs: Date.now() - 1,  ballot: ["Org A"] }))));
await attack("tally", "Vote from a revoked card is rejected, and for the revocation", async () => !(await refused(/revoked/, () => { const v = voteFor("c2", "Org A"); vreg.get("c2").revoked = true; return card.tallyVotes([v], new Set(["c2"]), vreg, { snapshotMs: Date.now() - 1,  ballot: ["Org A"] }); })));
await attack("root", "Root's board is only 2 signers (looks like a multisig, isn't a board)", async () => !(await refused(/isn't controlled by a board/, () => oa.rootStatus(rootClient({ ...rootOk, signers: { SignerQuorum: 2, SignerEntries: [{ SignerEntry: { Account: W() } }, { SignerEntry: { Account: W() } }] } }), W()))));
await attack("root", "Root's board has 7 signers but a quorum of 1", async () => !(await refused(/isn't controlled by a board/, () => oa.rootStatus(rootClient({ ...rootOk, signers: { ...rootOk.signers, SignerQuorum: 1 } }), W()))));
const listedRoot = W(), listClient = { async request(q) { if (q.command === "account_tx" && !q.forward) return { result: { transactions: [{ tx_json: { TransactionType: "AccountSet", Account: listedRoot, Memos: oa.officialListMemo([donateAddr]) }, meta: { TransactionResult: "tesSUCCESS", TransactionIndex: 0 }, validated: true, ledger_index: 500 }] } }; return rootClient(rootOk).request(q); } };
await attack("root", "Look-alike domain with an otherwise perfect setup", async () => !(await refused(/mixes alphabets/, () => oa.verifyAgainstRoot(listClient, donateAddr, { rootAddress: listedRoot, pinnedRoots: [listedRoot], tomlText: `[[ACCOUNTS]]\naddress = "${donateAddr}"\n`, ledgerDomainHex: hexOf("exаmple.org"), expectedDomain: "exаmple.org" }))));
await control("Same setup on the real domain passes", async () => (await oa.verifyAgainstRoot(listClient, donateAddr, { rootAddress: listedRoot, pinnedRoots: [listedRoot], tomlText: `[[ACCOUNTS]]\naddress = "${donateAddr}"\n`, ledgerDomainHex: hexOf("program.org"), expectedDomain: "program.org" })).ok);
await attack("pallet", "Pallet registered with no signature check", async () => !(await refused(/pass \{ verify \}/, () => pal.registerPallet(pal.createRegistry(), { code: "Z1", supplier: "S", contents: "c", weightKg: 1, purchaseOrder: "P", signature: "s" }, {}))));
await attack("prices", "Median of no prices", async () => !(await refused(/no prices/, () => po.medianOf([]))));
await attack("prices", "No vetted-provider list", async () => !(await refused(/approvedProviders/, () => po.medianPrice(failing, "XRP", "USD", []))));
await attack("prices", "Too few fresh feeds", async () => !(await refused(/at least 3 fresh prices/, () => po.medianPrice(feedClient([0.5, 0.5, null]), "XRP", "USD", feedsP.map(account => ({ account })), { approvedProviders: feedsP }))));
await attack("prices", "XRP valued with no market configured", async () => !(await refused(/no on-ledger market/, () => lv(goodPool, { markets: {} })("1000000"))));
await attack("prices", "Empty pool used as a price", async () => !(await refused(/no usable price/, () => lv({ amount: "0", amount2: { currency: RLH, issuer: RLI, value: "500000" } })("1000000"))));
await attack("prices", "Null amount valued", async () => !(await refused(/bad amount/, () => lv(goodPool)(null))));
await attack("prices", "Token with a market entry naming no pool", async () => !(await refused(/no on-ledger market/, () => lv(goodPool, { markets: { ...mk, ETH: { asset: { currency: "ETH", issuer: W() } } } })({ currency: "ETH", issuer: W(), value: "1" }))));
await attack("escrow", "Lock with a checker listed twice", async () => !(await refused(/only once/, () => { const v = W(); return pe.lockForDelivery(failing, w1, { partner: W(), amount: "1", condition: "A0", requirement: { verifiers: [v, v, W()], k: 2 } }); })));
await attack("escrow", "Lock needing 1 approval", async () => !(await refused(/approvals needed/, () => pe.lockForDelivery(failing, w1, { partner: W(), amount: "1", condition: "A0", requirement: { verifiers: [W(), W(), W()], k: 1 } }))));
await attack("escrow", "Two shares from the same checker combined (would divide by zero and give garbage)", async () => !(await refused(/divide by zero|twice|same/i, () => { const sh = pe.splitSecret(new Uint8Array(32).fill(7), 3, 2); return pe.combineShares([sh[0], { ...sh[1], x: sh[0].x }]); })));
await attack("escrow", "Same trusted checker listed twice among 4 (k=2 of 3 distinct, so only the duplicate rule can catch it)", async () => !(await refused(/more than once/, () => pe.checkEscrowTerms(escrowClient(esc(), { TransactionType: "EscrowCreate", Account: orgE, Destination: partE, Memos: peMemo({ v: [vE[0], vE[0], vE[1], vE[2]], k: 2 }) }), { owner: orgE, sequence: 1, partner: partE, trustedVerifiers: vE }))));
await attack("triggers", "Round opened without its target ledger", async () => !(await refused(/needs the round's target ledger/, () => trig.openRound({ commit: rr.commit, shares: rr.shares.slice(0, 4), ledgerHash: lh(1020), inflow30d: 1e6 }, OT))));
await attack("triggers", "Round opened with one share repeated", async () => !(await refused(/need \d board shares/, () => trig.openRound({ commit: rr.commit, shares: Array(4).fill(rr.shares[0]), ledgerHash: lh(1020), inflow30d: 1e6, targetLedger: rr.targetLedger }, OT))));
await attack("triggers", "Publisher history too long to check", async () => !(await refused(/too long/, () => trig.verifyRoundOnLedger(roundClient(roundTx(), { pages: 50 }), { publisher: pubT, commit: rr.commit, targetLedger: rr.targetLedger, secretHex: opened.secretHex, ledgerHash: lh(rr.targetLedger), inflow30d: 1e6, amount: opened.amount, commitTxHash: "C" }, OT))));
await attack("alarm", "Treasury's master key switched back on: alerted as such", async () => !(await refused(/Master key/, () => vault.watchTreasury([{ hash: "H", tx_json: { Account: trV, TransactionType: "AccountSet", ClearFlag: 4 }, meta: { TransactionResult: "tesSUCCESS" } }], trV, {}).map(a => a.what))));

const msClient = (validatedResult) => ({ autofill: async t => ({ ...t, Fee: "12", Sequence: 7, LastLedgerSequence: 99999 }), submit: async () => ({ result: { engine_result: "tesSUCCESS" } }),
  request: async () => validatedResult ? { result: { validated: true, meta: { TransactionResult: validatedResult } } } : { result: { validated: false } } });
const fastTimers = async fn => { const realT = globalThis.setTimeout; globalThis.setTimeout = f => realT(f, 0); try { return await fn(); } finally { globalThis.setTimeout = realT; } };
await attack("failed tx", "Board-signed transaction accepted but FAILED once validated: reported as done", async () => !(await refused(/tecNO_PERMISSION/, () => bm.multisignAndSubmit(msClient("tecNO_PERMISSION"), { TransactionType: "AccountSet", Account: W() }, [xrpl.Wallet.generate(), xrpl.Wallet.generate()]))));
await attack("failed tx", "Board-signed transaction never validates: reported as done", async () => fastTimers(async () => !(await refused(/not yet validated/, () => bm.multisignAndSubmit(msClient(null), { TransactionType: "AccountSet", Account: W() }, [xrpl.Wallet.generate()])))));
await control("Board-signed transaction that validates as tesSUCCESS returns its hash", async () => !!(await bm.multisignAndSubmit(msClient("tesSUCCESS"), { TransactionType: "AccountSet", Account: W() }, [xrpl.Wallet.generate()])).hash);
await attack("failed tx", "Locking a treasury slice FAILED, but reported locked (the ladder thinks money is safe that isn't)", async () => !(await refused(/tecNO_PERMISSION/, () => vault.lockRung(failing, w1, { amount: 5, unlockMs: Date.now() + 86400e3, cancelAfterMs: Date.now() + 2 * 86400e3 }, n => String(n * 1e6)))));
const t = results.filter(v => v !== "BLOCKED").length, b = controls.filter(x => !x).length;
console.log(`\n${results.length} round-50 attacks: ${results.length - t} blocked, ${t} got through · ${controls.length} honest checks: ${controls.length - b} work`);
if (t || b) process.exitCode = 1;
