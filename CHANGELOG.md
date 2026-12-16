# Change log

Every release, newest first: what changed, and its validation impact, which tells a lab using the system whether it must run the qualification again before using the release ([docs/validation/qualification.md](docs/validation/qualification.md); [SOP-01](docs/validation/procedures/SOP-01-validation-and-change-control.md)). A release's notes on GitHub add its CI run, the verifier's build hash, and what waits for the owner. Versions are `0.<phase>.<n>` until launch, which is `1.0.0` ([CLAUDE.md](CLAUDE.md), "Releases"). Phases 0 to 8 were built before the first release; [PLAN.md](PLAN.md) has their record.

**Validation impact** is one of:

- **Re-qualify**: something in the reporting path changed: recording, verification, the console's flow from intake to a withdrawn COA, the API, or access control. Run the qualification on the lab's deployment before using the release.
- **Assess**: nothing in the reporting path changed, but something around it did. The lab assesses the change and decides, as SOP-01 says.
- **None**: documentation, tests, or tooling only.

Until launch no lab uses the system, so the impact is stated for the record and for practice.

## Unreleased

Nothing yet.

## 0.10.1 (2026-12-16)

Cotton traceability grows from one issuer to a network of them, and down to the bale. No protocol, contract, or reporting-path change. Validation impact: **None**.

- **Cotton traceability, every party its own issuer (C2).** `pnpm demo:cotton-network` registers a gin, a classing office, a warehouse and a mill each as an issuer of its own, with its own verification host and signing key, plus a separate lot authority that holds the one VRF key and gives the lot its reference. A verifier that accepts only that authority reads the lot's history across all four issuers (spec 14.1, state mode): five records from four issuers. It checks the classing certificate (VALID), that PDF with a value changed (INVALID), a re-class (the first becomes VALID_SUPERSEDED, both stay listed), and a verifier that trusts no lot authority (VALID, but the lot reference is not checkable and no cross-party history is shown). It uses the protocol as it is. Validation impact: none. See [docs/cotton-traceability.md](docs/cotton-traceability.md).
- **Cotton traceability, down to the bale (C3).** The same demo now builds one evidence leaf per bale (its tag and a hash of its private classing file), one Merkle tree over the lot's 25 bales, and one `EvidenceRoot` on-chain; the certificate lists the bales. A bale's file and proof verify against the certificate (`evidence.inclusion`); a changed file no longer matches its leaf; a forged leaf fails. This is the existing evidence mechanism (spec 6.4); nothing in the protocol changed. Validation impact: none.
- **CI.** Runs `pnpm demo:cotton-network` after `pnpm demo:cotton`.

## 0.10.0 (2026-12-16)

Phase 10, hardening, in progress (P10.1 to P10.8 and P10.10 so far), the repository made public, and a first cotton prototype.

- **Cotton traceability, a prototype (C1).** `pnpm demo:cotton` follows one fictional lot of upland cotton from gin to mill on a local chain: the gin, the classing office, the warehouse and the mill each sign their own step under one lot reference, and `coa-verify` reads the whole history. It uses the protocol as it is (HVI values as analytes in an "other" panel, cotton fields in `ext`); nothing in the protocol, the contract or the reporting path changed. Validation impact: none. See [docs/cotton-traceability.md](docs/cotton-traceability.md).
- **Public, all rights reserved (2026-12-15).** The repository is public so CI runs without billing. [LICENSE](LICENSE), [NOTICE.md](NOTICE.md), and the README now open with a plain statement that visibility grants no right to copy, run, build on, or train on any of it, and the repository description says so too. The history is public as published, including the financial and legal documents. A secret scan of the whole history found nothing.
- **Owner startup guard.** The API, the worker, and the gateway refuse to start unless `VCOA_OWNER_TOKEN` hashes to the owner's token ([packages/db/src/license-guard.ts](packages/db/src/license-guard.ts)). A deterrent and a statement of terms, not a security control: the source is readable. CI and the container smoke tests pass the token from a repository secret, which forks cannot read. The token's hash is allowlisted in [.gitleaks.toml](.gitleaks.toml) as a public value.
- **Dependencies.** `ws` is overridden to 8.23 or later (GHSA-37g9-w4hg-h9qr, memory exhaustion); a stale acceptance in [audit-policy.json](audit-policy.json) is gone.
- **Console, on a narrow screen.** A record form's fieldsets may shrink below their content, and a long badge or address in a definition list wraps, so nothing scrolls sideways at 320 pixels (found when CI ran again on Linux).
- **Tests.** The keyboard-only verifier test waits for the page, excuses only a first Tab spent on document focus, and polls its focus checks after a navigation; the console's 320-pixel page-width check polls. These were timing flakes, not product bugs.
- **CI.** Runs `pnpm demo:cotton` after `pnpm demo`; the first full green run since 2026-11-17. Branch protection on `main`: a pull request and the six required checks.
- **Docs.** The README gains the cotton lot, the on-chain record kinds, the CI pipeline, and a phase-status diagram; [docs/cotton-traceability.md](docs/cotton-traceability.md) is new.
- **Threats (P10.1).** A test for every threat in the threat model that has a defence, kept so by `pnpm test`. Two defences added on the way: a link's `?rpc=` endpoints are added to the lab's and must agree with them, so they can make a check fail but never pass (T12); and an hour of unusual volume raises an alert (T9).
- **A second verifier (P10.2).** `pyverify`, in Python with the standard library only, written from the protocol document, reaches the same verdict as `core` on every test vector and by replay. Two defects in `core` found and fixed: a record in the finalized block itself counted as not final, and a pinned issuer's batch proof ignored the verification host's document.
- **Security (P10.3).** A security checklist ([docs/security.md](docs/security.md)); the dependency audit and secret scanning in CI; GitHub Actions pinned by commit. Sign-in limits per account, address, and second factor, with the same cost for an unknown account; the session token replaced when the second factor is confirmed; the public rate limit keyed on the proxy's address; security headers and body limits on every API answer; `coa-agent` refuses plain HTTP except to the same computer.
- **The contract (P10.4, in part).** Slither in CI, every result accepted with a reason; the brief for an independent review. The contract is unchanged.
- **Accessibility (P10.5, in part).** Both web applications audited against WCAG 2.2 AA and fixed: the verdict announced to screen readers, focus kept when a control is replaced, the editor's errors tied to their fields, a session that ends signed into again over the page without losing work, no sideways scrolling at phone width, and others ([docs/accessibility.md](docs/accessibility.md)). The Spanish text corrected in four places and set out for a fluent speaker's review.
- **The validation pack (P10.6).** User requirements traced to tests ([docs/validation/requirements.md](docs/validation/requirements.md)), checked by `pnpm test`; each test's result recorded by CI; `coa-agent qualify`, the qualification run a lab makes on its own deployment, with its dated report; procedure templates; this change log; and the pack built by every CI run ([docs/validation/README.md](docs/validation/README.md)).

- **Runbooks and the tools behind them (P10.7).** Nine operator runbooks ([docs/runbooks](docs/runbooks/README.md)), from deploying to responding to an incident. To make them executable:
  - **Moving to another chain.** A protocol change (spec 6.5, 6.7, 8.5, 8.7; the owner's decision): a lab's records on an old registry keep verifying under its new one when each registry has recorded a link to the other and the lab's metadata lists both. Three new test vectors; both verifiers agree. The operator's `org:move-chain` switches an organization; corrections and withdrawals of old records go to the old registry.
  - **The console prepares the issuer admin's calls** to end or invalidate the service's signer and to hand over the admin role, as spec 9.1 says, on every registry each applies to.
  - **Re-attestation after a compromise.** `signer:void-report` lists what an invalidated key did, telling the service's own transactions from anything else; `signer:reattest` redoes the genuine ones in order.
  - **Forced inclusion through Ethereum** (rule R4): `chain:force` sends the worker's waiting operations through Base's portal on Ethereum when the sequencer refuses them. Rehearsed on local chains; the rehearsal on the test networks waits for the contract there.
- **Client terms template (P10.8).** The wording a lab adds to its terms so the producers it tests for are told in advance what becomes public ([docs/legal/client-terms-template.md](docs/legal/client-terms-template.md)), for a lawyer's review.
- **Rules re-read (P10.10).** Every rule the spec cites was re-read from its current text and the citations corrected. The `us-tx-hemp` profile now requires the sample's received date instead of its collection date (25 TAC §300.301(d)(6)) and accepts a cultivator as the producer (§300.301(d)(2)); a COA drafted from an intake already has the received date.
- **Console.** A new COA draft starts with no overall result, so the publisher must choose it from the PDF before it can be submitted (it started at Pass). An approver can unpublish a COA from its page, with a reason and a fresh code, where before only the API could.
- **Second factors.** Users' TOTP secrets are kept in the secret store, encrypted under `SECRETS_MASTER_KEY`, and the database holds only references; a secret stored the old way moves into the store at its user's next sign-in. An administrator can reset another user's second factor (a lost authenticator) from **Settings > Users**, with a fresh code; the user's sessions end and they set up a new one at their next sign-in.
- **Container images.** The Node base image and the Dockerfile's syntax frontend are pinned by digest, and a test fails if one is not.
- **Errors and secrets.** An RPC provider's error names its endpoint's URL, and providers put their API key in it; the `rpc-unreachable` alert, shown in the console and emailed, carried that key. Alerts and logs now cut every URL to its origin, an unexpected API error is logged without the query parameters a failed query carries, and no error object is logged whole.
- **Registering a lab's issuer.** `issuer:register-call` prints the `registerIssuer` call for the lab admin's wallet, after checking that the address holds the registry on that chain; `issuer:registered` reads the issuer id, its admin, and the block back from the admin's transaction, and waits for the block to be final. Runbooks RB-02 and RB-08 use them instead of building the call by hand. The worker's operator commands now end by setting the exit code, so the database is closed and Node no longer aborts on Windows when a chain connection is still closing.
- **Bringing back a signing key.** `signer:reactivate` makes an ended signer active again on a chain, for a rotation abandoned after the operator recorded the old key's end (runbook RB-03). It checks the registry first: the key must be authorized there now with no end time, never invalidated, and no other key may be active on that chain. Registering a key already used on a chain as if it were new is refused, so each key keeps one history per chain.
- **Replacing the secret store's master key.** Each sealed secret now records which master key sealed it, and the store opens what the keys in `SECRETS_PREVIOUS_MASTER_KEYS` sealed while the key is being replaced. `secrets:reseal` writes every secret the database refers to again under the new key, audited per organization; `--check` counts what is left under an old one. Runbook RB-09 has the steps. Secrets sealed before are still read.
- **Lab sample IDs on the agent's evidence.** `coa-agent notarize --sample-ids <pattern>` finds the lab sample IDs in each run's file paths with a regular expression the lab gives, and names them in the run's evidence leaf, so **Find evidence for sample** finds it in the COA editor. Before, the agent's evidence was found only by its fingerprint.
- **Texas: pass or fail.** A profile can now limit a field to some of its values, for reports of given purposes. Under `us-tx-hemp` a compliance, retest, or regulatory COA must give Pass or Fail as its overall result, since 25 TAC §300.101(10) defines a COA as stating whether the sample passed or failed; the console offers only those two. A research, quality-control, or other report may still give none, a reading noted in the profile for legal review.
- **The restore check, after a move and for lost seals.** `chain:reconcile` read only the lab's current records registry, so after a move every record on the old one looked missing, and `--fix` would have deleted their rows and sent their COAs back to approved, where nothing resends them. It now reads every records registry the lab has used, each record against its own chain, and refuses to run without an endpoint for each. It also finds seals recorded after the backup, which the restored database lacks and the worker would otherwise make again over the same blocks; `--fix` rebuilds each from the records chain's logs, keeping it only if it hashes to the seal on the chain. The worker now marks a corrected COA's predecessor superseded in its own copy of the chain's status, which the check compares; before, the check reported every corrected COA as different.
- **A new key on a chain a lab moved from.** `signer:add-chain --chain <old chain>` puts the records chain's key on a chain the lab moved away from and prints the admin's `setSigner` call for the registry there, so after a key change the corrections and withdrawals of old records there can still be made. Runbooks RB-03 and RB-04 now rotate or replace the key on those chains too, instead of leaving the old key there.
- **The audit log in words.** The dashboard and the audit log's page had no words for 25 of the 51 actions the services record, among them every signer, batch reference key, seal, and evidence action, and the password changes; they showed only the code. Each now has words, and a test fails if an action is added without them.
- **Passwords.** A user changes their own password under **Your account**, with the current one and a fresh code; their other sessions end. An administrator gives another user a new password from **Settings > Users**, shown once; that user's sessions end. Spec 9.1 says so, and requirement UR-48 traces it.

Validation impact: **Re-qualify**. Sign-in, the console's issuing flow, the verifier, and the API all changed, and the API, the worker, and the gateway now start only with the owner's token.

## 0.9.1 (2026-11-17)

Phase 9 complete: evidence, the lab agent, audit packages, and verifying a COA from the Ethereum seals alone.

- **`coa-agent` (P9.3).** One Windows executable for instrument PCs. `notarize` fingerprints each run of an instrument's data folder once it has been still for 10 minutes and submits the file list as evidence, never the files; `watch-coas` uploads each PDF with its JSON sidecar as a draft COA.
- **Evidence in the console (P9.4).** An Evidence section, and evidence linked from a COA's results into its record: the lab's own leaves, of the stated kind, once each.
- **Audit packages (P9.5).** One zip for a COA, a lab sample, or a date range, checked by `coa-verify audit`, which with `--files` re-hashes the lab's raw data and names any changed or missing file at its run.
- **Tamper tests (P9.6).** Every file of every run changed in turn is named at its run. Fixed on the way: a file added to a run later passed silently, and is now reported as not in the evidence.
- **`coa-verify replay` (P9.7).** A COA verified from the lab's published seals alone, never reading the chain it was recorded on.
- **Fixes:** two browser tests that waited too little, the database tests' setup time on Windows, and the idempotency layer, which now replays a binary answer byte for byte.

Validation impact: **Re-qualify**. Evidence and audit packages are new in the reporting path.

## 0.9.0 (2026-11-17)

The first release: the whole system through Phase 8 and the start of Phase 9, on local chains and in CI. Nothing deployed, no public network, development keys only.

- Phases 0 to 8: the protocol core and its test vectors, the registry contract, `coa-verify`, the API and the anchor worker on PostgreSQL with row-level security, the public verifier with a reproducible build, the lab console, batch history, and, up to the owner's accounts, the production signing key, the daily Ethereum seal, monitoring and alerts, backup and restore, the state-mode demonstration, the staging template, and the soak test tool.
- **Raw-data evidence (P9.1).** File lists, never files, gathered every 10 minutes into one Merkle tree whose root goes on the chain.
- **Hourly audit-log checkpoints (P9.2).** The head of each lab's audit-log hash chain goes on the chain once an hour, so the log up to it cannot be rewritten unnoticed.

Validation impact: **Re-qualify**, as for any first use.
