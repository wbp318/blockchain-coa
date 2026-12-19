# To do

Everything still open, in one place. [PLAN.md](PLAN.md) is the order of the work and says when each task is done; this file is the list of what is left, including what was found along the way and has no task of its own. If the two differ, [PLAN.md](PLAN.md) wins.

Keep it current: whoever finishes, finds, or decides something updates this file in the same commit. Items done are removed, not ticked; [CHANGELOG.md](CHANGELOG.md) and the plan's notes are the record. Last updated 2026-12-19.

## Waiting on the owner

### Urgent

- [ ] **Ownership, the patent question, and the company** ([legal plan](docs/legal/legal-plan.md), steps 1 to 3, and its questions for Ellender & Ellender). Do these before anything is published: verifying the contract's source on a block explorer (P8.4) publishes it, and a public disclosure can end patent rights.

### Phase 8: test networks

- [ ] **P8.2** An Azure subscription and a domain for staging. The template, images, and runbook are ready ([tools/infra](tools/infra)).
- [ ] **P8.3** Two RPC providers per chain, from different companies, after reading their terms for cannabis exclusions (spec O1; rules R1 and R2).
- [ ] **P8.4** Approve deploying the contract to Base Sepolia and Ethereum Sepolia, and verifying its source, which publishes it.
- [ ] **P8.5** A test multi-signature wallet to register a test issuer on both test networks.
- [ ] **P8.9** The three-day soak run against staging ([tools/soak/README.md](tools/soak/README.md)); its figures replace the estimates in spec 8.3 and 8.6.
- [ ] **Owner checkpoint 2** (Phase 6, deferred): try the console and the verifier, for example with `pnpm present`.

### Phase 10: hardening

- [ ] **P10.4** Commission an independent review of the contract; the brief is [packages/contracts/REVIEW-BRIEF.md](packages/contracts/REVIEW-BRIEF.md) (spec O9).
- [ ] **P10.5** A fluent speaker reviews the Spanish text in [docs/spanish-review.md](docs/spanish-review.md). A screen reader pass is recommended before launch; its script is in [docs/accessibility.md](docs/accessibility.md#before-launch).
- [ ] **P10.7** The forced-inclusion rehearsal on the test networks (needs P8.4); the checklist is in [RB-07](docs/runbooks/RB-07-forced-inclusion.md). Set the notification times bracketed in [RB-09](docs/runbooks/RB-09-incident-response.md).
- [ ] **P10.8** Counsel reviews the [client terms template](docs/legal/client-terms-template.md) and its nine questions (spec O6).
- [ ] **The Texas rule's reading** (spec O6; [legal plan](docs/legal/legal-plan.md) question 12): since March 2026, 25 TAC §300.301(e) makes altering "the results of a laboratory test" a violation without any intent to deceive, and the rule sets no amendment procedure. Counsel confirms whether the `us-tx-hemp` profile may keep offering open result corrections, and whether a research or quality-control report may give no pass or fail (§300.101(10)).
- [ ] **P10.9** Buy ASTM D8558-25 (spec O8); conformance notes are written against it after.

### Phase 11: launch

- [ ] **P11.1** Company name, product name, and production domain (spec O3); confirm the protocol is ready to freeze.
- [ ] **P11.2** The admin key ceremony for the first lab: hardware keys, who holds the three admin keys (spec O7), multi-signature wallets on Base and Ethereum.
- [ ] **P11.3** Approve deploying the contract to Base and Ethereum mainnet.
- [ ] **P11.4** Fund the signer on both chains from a wallet or exchange whose terms allow it (rule R5).
- [ ] **P11.6** A first lab as design partner, for the two-week shadow period (spec O5).
- [ ] Decide whether API keys expire and whether sessions end after idleness ([docs/security.md](docs/security.md#open-items)).

## Build work that needs no owner

Found while building, each with where it is described. None lets anyone forge, alter, or hide a record.

### Operations ([runbooks](docs/runbooks/README.md#gaps-found-while-writing-these))

- [ ] The contract deploys only to the five chains its script knows, and nothing verifies its source on a block explorer or Sourcify.

### Security, before launch ([docs/security.md](docs/security.md#open-items))

- [ ] Passkeys: a console page to list, add, and remove them (the API has it all; sign-in, first set-up, and the fresh check work in the console), a browser test with a virtual authenticator, and an owner decision on turning them on in staging (`PASSKEYS=1`).
- [ ] Production database login: built (`provision-login`, `migrate`, `DB_MIGRATE=0`; [docs/security.md](docs/security.md#open-items)). Still to do: use it in the staging template and a production deployment (run `migrate` as a job with the owner's login, services on the service login), confirm the host lets the login have `BYPASSRLS`, and private endpoints (Phase 11).

### Profiles

- [ ] Michigan, New York, California, Florida, Oregon, Massachusetts: no profile yet. What each rule asks is in [SPEC.md 9.9](SPEC.md#99-jurisdiction-profiles); a profile is written from the rule's current text when a lab there is in view.

### Accessibility ([docs/accessibility.md](docs/accessibility.md#open))

- [ ] The session warning (built: spec 9.1, "Session length") needs a browser test that moves the clock and a screen-reader check of the dialog (WCAG 2.2.1; [docs/accessibility.md](docs/accessibility.md#open)).
- [ ] Language tags (3.1.2): `report.language` is built for COA records (protocol change, 6.2.1). Still untagged: the issuer document's text, and the console's own preview. A fluent reviewer should also confirm the verifier's Spanish strings (P10.5).
- [ ] Check with a screen reader whether the "·" separators in the batch timeline are read aloud.

### Cotton traceability (prototype C1, `pnpm demo:cotton`; [docs/cotton-traceability.md](docs/cotton-traceability.md))

- [x] Each party as its own issuer, with a shared lot-id authority and a verifier view across issuers (C2, `pnpm demo:cotton-network`).
- [x] A list of a lot's parties, vouched for by the lot authority as a `Statement`, so a verifier names an issuer that recorded under a lot reference without being a party (`batch.parties`; `coa-verify --lot-authority` and the network demo use it).
- [x] The lot authority's list served by the lab API (`PUT /api/v1/lot-parties`, `GET /public/v1/lots/{ref}/parties`) and shown in the public verifier.
- [x] Bale-level proofs at the classing step: a Merkle root over a lot's bales, with a per-bale inclusion proof (C3, in `pnpm demo:cotton-network`).
- [x] A "check one bale" page in the verifier (`/bale`: a bale proof file, and the bale's own file, checked in the browser).
- [x] A lab endpoint that serves a bale's proof, and a `/bale/{coaId}/{leaf}` page for a QR on a bale tag to lead to.
- [x] Bale records at the gin, warehouse and mill: each issues a report listing its bales under its own root, and a bale's journey is its proof at each party (`pnpm demo:cotton-network`, step 9).
- [x] A bale's QR made by the console (`GET /api/v1/coas/{coaId}/evidence/{leaf}/qr.svg`, a link and a print sheet on the issued COA).
- [x] `coa-verify journey <link>... --tag <label>` assembles the journey file from each party's verification link.
- [x] A verifier page that follows a bale across the parties (`/journey`, a journey file naming each party's host, certificate and the bale's tag; `pnpm demo:cotton-network` step 10). Assembled by `coa-verify journey` (below).
- [x] Cotton vocabulary in the schema (matrices `cotton-lint` and `cottonseed`, panel `hvi`, tracking scheme `pbi`, party roles, evidence kind `bale-record`): spec, vectors, `@vcoa/core` and `pyverify` moved together. The HVI analyte keys are a profile recommendation, not a code list in the schema (below).
- [x] A cotton jurisdiction profile (`cotton-classing`, a profile of practice, with the HVI analyte keys and units as a recommendation; spec 9.9).
- [ ] Console and verifier strings relabelled for cotton ("certificate", "receipt", "classing office"): about a hundred strings in two languages, with a Spanish review; the wording should come from the co-op and the classing office.

## Phase 12: state mode and transparency

- [x] **P12.1** The regulator's licensed-lab list as a `Statement`, and a verifier trust policy that reads it.
- [x] **P12.2** The shared batch-reference authority as a service.
- [x] **P12.3** The regulator's read-only console, as `coa-verify report` (text, JSON, or a page with no script) and, from 0.12.6, `coa-verify console`: the same report live, behind a password.
- [x] **P12.4** Transparency reports.
- [x] **P12.5** Brand acknowledgments.
- [x] **Flaky gas snapshot** (found on 0.12.4's CI, fixed in 0.12.5). `packages/contracts/test/gas.ts` took `validFrom` from the chain's wall-clock time, so `invalidateSigner`'s calldata gas moved by 12 when a byte of it was zero. The block time is now fixed (`setNextBlockTimestamp`), and the snapshot holds 34334.
- [x] **Transparency gap, partly** (0.12.5): a lab that publishes no report is named by the regulator's report when it recorded COAs in a month that is over and no Statement of any kind (`silentMonths`). A Statement is not necessarily a report, so `coa-verify transparency` stays the check, and a lab that records some other Statement hides its silence.
- [x] **Authority key custody** (0.12.5): the keys can be sealed under the master key, in the same sealed store as the lab API's VRF keys (`key:create --sealed`, `key:rotate`, `AUTHORITY_KEYS_SECRET`). The master key itself, in the operator's vault, is still the operator's to hold.

### What Phase 12 does not do, and why

Recorded so it is not mistaken for done:

- **Audit-package requests are not in the regulator's report.** They are not on the chain; each lab has them in its own audit log (9.3). A report of them needs each lab to publish a count, which is a new document and a decision about what a lab discloses.
- **A brand acknowledgment narrows threat T4 and does not close it.** The brand's word that a COA is for its lot is not proof that the product in a hand is that lot. Only a physical tie (a tag on the bale or the package) does that, which is the cotton bale tag's job and has no cannabis counterpart yet.
- **A transparency report does not say a lab's results were right.** It says what the lab recorded, and that nothing was left out.
- **The regulator's list and a lab's licence are the regulator's word.** The chain shows who recorded it and when; it cannot show that the regulator licensed the lab by law.
- **The authority is one more trusted party.** A state's verifier trusts its key; the service limits and logs who asks, and cannot prove it signed honestly beyond the proof's own check.
- **The verifier's main bundle is 108.5 KB gzipped, against a budget of 110 KB.** The next feature that adds to it needs a cut elsewhere first.
- **The `validation-pack`** (CLAUDE.md asks releases to carry it) is attached to 0.10.0 to 0.10.5 and 0.12.0 onward, taken from each release commit's CI run. 0.9.0 and 0.9.1 do not carry it, and their runs may no longer hold the artifact.

## Watch

- **Texas:** the 2027 session (convenes 12 January 2027): HB 362, HB 369, SB 237, a hemp bill, and any committee substitute that adds testing detail; then TDLR's rulemaking, due by 1 July 2028 ([research](docs/research/texas-2027-bills.md)).
- **Federal hemp redefinition**, in part from 12 November 2026 and in full from 11 December 2026 (Public Law 119-37, as delayed by Public Law 119-103). 11 December is also when that stopgap law expires, so Congress may move the date again. Then each state's response.
- **Texas DSHS** has said it will amend 25 TAC Chapter 300 to take in the THC definitions reinstated on 31 July 2026; re-read the profile against it when it is proposed.
- **Pending rules** that would change a future profile (spec 9.9):
  - California DCC-2026-02-R: one lab and one sample per batch; comment closed 20 July 2026, not adopted.
  - Oregon: page-one marks on compliance, failed, and amended reports from 1 March 2027, and a letter to the regulator before a report is reissued; notice of 30 September 2026.
  - Michigan rule set 2023-25 LR: COA upload within 5 days, a COA field list, a state reference laboratory; second hearing 23 July 2026.
  - Massachusetts: a rewrite of the testing regulations, first vote planned 10 December 2026, final vote expected April 2027.
- **Missouri and Wisconsin** next, then **Kansas** ([Wisconsin plan](docs/markets/wisconsin.md); [Kansas](docs/research/kansas-2027.md)); **North Carolina**'s cannabis council reports by 31 December 2026 ([research](docs/research/north-carolina-2027.md)).
