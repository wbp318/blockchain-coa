# Verified COA — Build Plan

Companion to [SPEC.md](./SPEC.md). The spec says what to build and why. This plan says in what order, and how to know each step is finished.

## How to use this plan

**Starting a build session.** Open the repository and say: *"Read SPEC.md and PLAN.md, then continue with the next unchecked task."* One phase, or one group of tasks within a phase, is a good size for a session.

**Ground rules for whoever is implementing.**

1. [SPEC.md](SPEC.md) is the source of truth. If this plan and the spec disagree, the spec wins. If the spec is silent, ambiguous, or wrong, stop, raise it with the owner, and write the resolution into the spec before continuing.
2. Work in phase order. Do not start a phase until the previous phase's acceptance checks pass. The order exists because later phases build on tested earlier ones.
3. Write tests first for [packages/core](packages/core) and [packages/contracts](packages/contracts). These two define what "verified" means; everything else can be fixed later, and these cannot.
4. The protocol (spec sections 6, 7, and 8.5) is stable from Phase 3 and frozen at mainnet deployment in Phase 11. Between the two, a change is allowed when building or review shows it is needed, but it must update the spec, the test vectors, the TypeScript and Python implementations, and [docs/protocol.md](docs/protocol.md) together, and the owner is told. After Phase 11 a change needs a new protocol version and the owner's agreement, because real COAs depend on it.
5. Tasks marked **[OWNER]** need the owner: real keys, real money, purchases, legal questions, publishing, and anything on a production chain. Prepare everything up to that point, then stop and ask.
6. Never commit a secret. Never use a real private key or real funds in development or tests.
7. The development machine is Windows 11 with Node 24, git, Python 3.13, and the GitHub CLI. It has no Docker and no WSL. Every development and test command must work there.
8. Tick each task's box in this file when its tests pass. Commit after each task with a message that names the task id.
9. Keep `core`, `contracts`, `chain`, `cli`, `verifier`, and `pyverify` free of imports from anything proprietary (spec section 12).

**Sizes** are relative effort: S is roughly a session, M a few, L many.

## Milestones

| Milestone | After phase | What the owner can see |
|---|---|---|
| M1 Walking skeleton | 3 | One command issues a COA on a local chain and verifies it; tampering is caught |
| M2 Working product on a laptop | 6 | Issue a COA in the console; verify it in the browser verifier |
| M3 Batch history | 7 | A COA shows how many times its batch was tested |
| M4 Public demo | 8 | A link that works from any phone, on the public test networks, sealed into Ethereum, with a scripted demo for policymakers |
| M5 Audit trail | 9 | Raw-data notarization and an audit package an auditor can check alone |
| M6 Ready to launch | 10 | Threat tests, second implementation, validation pack, runbooks |
| M7 Live | 11 | First production COA |
| M8 State mode | 12 | Cross-lab batch history and a regulator's view |

**Timing.** The Texas Legislature convenes on 12 January 2027. M4 is the milestone that matters for that date, so phases 0 to 8 come first and the audit-trail work follows. That is a target to steer by, not a commitment; the acceptance checks decide when a phase is finished.

---

## Phase 0 — Repository and tooling (S)

- [x] **P0.1** `git init`. Add [.gitignore](.gitignore), [.editorconfig](.editorconfig), and [.gitattributes](.gitattributes). Mark `*.pdf` and everything under [packages/core/test-vectors/](packages/core/test-vectors/) as binary so Windows line-ending conversion can never change a fixture's hash.
- [x] **P0.2** pnpm workspace through corepack. Root scripts: `build`, `test`, `lint`, `typecheck`, `dev`, `demo`.
- [x] **P0.3** TypeScript strict, ESM only. Linter and formatter. Vitest. Try TypeScript 7; if any tool in the stack breaks, pin the newest 6.x and note it in [CLAUDE.md](CLAUDE.md).
- [x] **P0.4** Create every package and app in spec section 12 as a skeleton with one passing smoke test.
- [x] **P0.5** Hardhat 3 in [packages/contracts](packages/contracts) with a trivial contract, one Solidity test, and one TypeScript test, to prove the toolchain on Windows before real work depends on it.
- [x] **P0.6** GitHub Actions: install, lint, typecheck, test, on Windows and Linux. The Linux job also starts a PostgreSQL service for later phases. **[OWNER]** create a private GitHub repository first; until one exists, write the workflow file and run the same commands locally.
- [x] **P0.7** [CLAUDE.md](CLAUDE.md) (commands, layout, these ground rules), [README.md](README.md), [.env.example](.env.example).
- [x] **P0.8** A license check that fails CI when a dependency's license is not on an allowlist. The owner intends to sell the codebase, so this starts on day one.

**Done when:** on a fresh clone with only Node 24 installed, `corepack enable`, `pnpm install`, and `pnpm test` pass on Windows, and CI is green.

## Phase 1 — Protocol core (L)

[packages/core](packages/core). Implements spec section 6. No dependencies beyond `@noble/hashes`, `@noble/curves`, and zod. No Node-only APIs, because it must run in a browser.

- [x] **P1.1** Scalars and identifiers (6.1): Hash, Address, Decimal, Timestamp, Date, Nonce, and Id26 with generate, parse, and normalize.
- [x] **P1.2** Canonical JSON (6.1): a profile validator that rejects floats, `null`, non-NFC strings, and bad member names; and the RFC 8785 serializer.
- [x] **P1.3** `sha256` over bytes, and `recordHash`.
- [x] **P1.4** Schemas for the COA record, intake record, evidence leaf, issuer metadata, and bundles (6.2, 6.4, 6.5, 6.6). Unknown members are rejected except under `ext`. Generate JSON Schema from them.
- [x] **P1.5** Batch reference (6.3): tracking-key normalization, message construction, BLS sign and verify, `batchRef` derivation, rejection of identity points, subgroup checks. Proofs carry an `authority`; the default trust policy accepts only the record's own issuer, and the policy is a parameter so state mode can widen it later.
- [x] **P1.6** Merkle trees (6.4): root, inclusion proof, proof verification. Vendor the RFC 6962 reference vectors from an established implementation and test against them.
- [x] **P1.7** Effective status as a pure function of the raw registry fields, including void records and re-attestation (7.3). And `replay(logs)`: rebuild an issuer's whole state from its event log and block timestamps (8.5).
- [x] **P1.8** `verify(input, deps)`: every check in 6.7, split into core and extended, in link, bundle, and file-only modes, with the chain and the issuer lookup injected as interfaces. Includes the file-only walk back through void records, the pinned-block read rule, and the verdict precedence. Returns each check's outcome with the values compared, the verdict, and the extended results.
- [x] **P1.9** Jurisdiction profiles `generic` and `us-tx-hemp` (9.9), and `validateDraft(profile, draft)`.
- [x] **P1.10** Code tables for purpose and revocation reason; verification link builder and parser, including the uppercase QR form.
- [x] **P1.11** Ethereum seal (8.5): seal document schema, leaf hashing from a log and its block timestamp, seal proof verification, seal-chain walking with conflict detection, and the `seal.inclusion` check. The format is settled here even though the job that produces seals comes in Phase 8.
- [x] **P1.12** [packages/core/test-vectors/](packages/core/test-vectors/): canonical JSON cases, hashes, ids, batch references under a fixed test key, Merkle cases, seal cases, and one complete bundle for every verdict. A README says what each vector proves.

**Property tests:** canonicalization is idempotent; changing any byte of a record changes its hash; for every tree of 1 to 257 leaves, every leaf's proof verifies and fails if any byte changes; the batch reference is deterministic and differs for different tracking keys.

**Done when:** every MUST in spec section 6 has a test; property tests pass; a bundling check confirms `core` imports no Node built-ins.

## Phase 2 — Registry contract (L)

[packages/contracts](packages/contracts) and [packages/chain](packages/chain). Implements spec section 7.

- [x] **P2.1** [CoaRegistry.sol](packages/contracts/contracts/CoaRegistry.sol), exactly as 7.2 to 7.4. Pin the compiler. Set the EVM version explicitly to one that both Base and Ethereum mainnet support, after checking Base's current documentation.
- [x] **P2.2** A Solidity test for every rule in 7.4 and every custom error.
- [x] **P2.3** Fuzz tests on inputs. Invariant tests for I1 to I10 (7.5), using a handler that performs random sequences of register, set signer, record, batch record, re-attest, revoke, invalidate, and time jumps. For I10, feed the emitted events through `core`'s `replay` and compare every record's effective status with the contract's.
- [x] **P2.4** Gas snapshot. Compare against the estimates in 7.6; if a measured value is higher, report it and update the spec's targets and budget before treating the snapshot as the regression guard.
- [x] **P2.5** Static analysis with Slither. Record every finding as fixed or justified.
- [x] **P2.6** Deployment script using CREATE2 through the standard deterministic deployer, for the local network, Base Sepolia, Ethereum Sepolia, Base, and Ethereum mainnet. Writes `deployments/<chainId>.json`. Only the local network is deployed to in this phase.
- [x] **P2.7** [packages/chain](packages/chain): typed ABI; a reader that queries several endpoints and errors unless they agree; a writer; the `Signer` interface with a local-key implementation; custom-error decoding.
- [x] **P2.8** TypeScript tests on the Hardhat network for the whole lifecycle, including: invalidate a signer; confirm its records are void and still listed in every index; re-attest the genuine ones with a new signer and confirm they keep their original `recordedAt`; redo a supersession made in the void window; confirm a record the lab chose not to re-attest stays visible as void. Assert that the contract's effective status always equals `core`'s (P1.7).

**Done when:** all tests pass; invariants hold across a long run; gas is measured and the spec's figures updated; the contract is about 400 lines or fewer without comments, or the reason it is longer is written down; two fresh local networks produce the same contract address.

## Phase 3 — CLI and walking skeleton (M)

- [x] **P3.1** `coa-verify` for a file, a bundle, or a link (9.5), with `--json` and the exit codes in the spec.
- [x] **P3.2** `pnpm demo`: deploy locally, register an issuer, authorize a signer, record an intake and a COA for a fixture PDF, write the bundle, and verify. Then show each change of state: alter one byte of the PDF (`NOT_FOUND`), supersede (`VALID_SUPERSEDED`), revoke (`REVOKED`), invalidate the signer (`INVALID`, with the record still listed as void), re-attest with a new signer (`VALID` again, original time kept).
- [x] **P3.3** `coa-verify issuer <domain>` with the binding check (6.5), tested against a local static server.
- [x] **P3.4** Write [docs/protocol.md](docs/protocol.md) as the publishable form of spec sections 6, 7, and 8.5. The protocol is now stable (ground rule 4).
- [x] **P3.5** First cut of [tools/pyverify](tools/pyverify): verify the demo's bundle in Python, working only from [docs/protocol.md](docs/protocol.md) and the test vectors. Wherever the document has to be supplemented by reading the TypeScript, fix the document. Doing this now, while a format change is cheap, is the point. Contract calls and event checks use selector and topic constants from the ABI, so no Keccak implementation is needed (Python's `hashlib.sha3_256` is not Keccak-256).

**Done when:** `pnpm demo` runs on Windows in under a minute and prints each expected verdict, and the Python verifier agrees on the demo bundle. **Owner checkpoint 1.**

## Phase 4 — Service: database, API, worker (L)

- [x] **P4.1** [packages/db](packages/db): every table in 9.7, migrations, row-level security, drivers for PGlite and PostgreSQL, and an `org:create` command.
- [x] **P4.2** Storage interface with filesystem and S3 implementations. Test that bytes written are the bytes read.
- [x] **P4.3** Authentication: users, sessions, second factor, roles, organization membership, API keys with scopes, and a step-up check for sensitive actions.
- [x] **P4.4** Audit log: append-only, hash-chained, with update and delete revoked. A test enumerates every mutating route and fails if one writes no entry.
- [x] **P4.5** Intake endpoints. Building the record, computing the batch reference through the `batches` table, and inserting the outbox row all happen in one transaction.
- [x] **P4.6** COA endpoints (9.2): reserve, upload with hash check, edit, profile validation, submit, approve (freeze, hash, outbox), supersede, revoke, QR artwork, bundle.
- [x] **P4.7** Public endpoints with rate limits, CORS, and `Cache-Control: private`: bundle by `coaId`, by record hash, and by file hash; the file; issuer metadata; `404` and `410`; bundles without an anchor while pending.
- [x] **P4.8** Worker (9.3): batching, pre-check, one transaction in flight per signer, fee cap with queueing, error isolation, confirmation and finality, re-queue when a block hash changes, balance watch, and alerts on registry events the service did not request.
- [x] **P4.9** Idempotency keys, problem-details errors, and an OpenAPI document generated from the route schemas.
- [x] **P4.10** Integration tests over HTTP for scenarios S1, S2, S5, S6, and S8, plus failure injection: chain unreachable then restored; duplicate submission; one bad operation in a batch.
- [x] **P4.11** CI job on real PostgreSQL: two workers with one signer never double-send; one organization cannot read another's rows.

**Done when:** the scenarios pass, and a test that kills the worker mid-batch and restarts it shows nothing lost and nothing recorded twice.

**Phase 4 notes (2026-11-10).** [apps/api/README.md](apps/api/README.md) describes every endpoint built so far.

- Decisions made where the spec was silent, all recorded in code and the API README:
  - A profile's tracking rules apply to intakes (`validateIntakeDraft`); written into spec 9.9.
  - Editing a submitted COA returns it to draft.
  - A COA has at most one open superseding draft.
  - Revoking, superseding, and unpublishing need a person; only approval can be done by an API key, and only with automatic publishing on.
  - A revoked intake linked to a COA is a warning, as in the verifier.
  - One organization per verification host (unique index), consistent with spec 5.1's "one verification domain"; a proxy strips any base path.
  - Issuer metadata is prepared, then the admin sends `setIssuerMetadata` from their own wallet, then activates it.
  - The audit log lives in `@vcoa/db`, so operator commands and the worker share it; `org:create` and `vrf-key:create` are audited.
- Bugs found and fixed along the way:
  - An audit append run as the owning role chained onto another organization's head, because row-level security does not filter the owner.
  - After a VRF key rotation a bundle could lack a proof under the new key, which fails `batch.proof`. Bundles now compute it; reading a bundle stores nothing.
  - The body was validated before the access check, so a caller without access got schema errors instead of `403`.
  - A list test depended on the order of equal timestamps.
- P4.8 (done 2026-11-10), as [apps/worker/README.md](apps/worker/README.md) describes:
  - Business states move only with conditional updates, so a revocation requested while its record is in flight is never overwritten.
  - A COA whose successor's operation fails is restored from `superseded` to `recorded` or `approved`.
  - Every metadata change on-chain is compared with the active document; a mismatch is a critical alert.
  - Tables added and written into spec 9.7: `chain_txs` (every signed transaction, the record of key use), `alerts` (deduplicated), `chain_cursors`. Spec 9.3 says where alerts go.
  - Authorizing the service's own signer raises an `info` alert; any other signer change is a warning.
- P4.10 and P4.11 (done 2026-11-11):
  - The end-to-end scenarios run the real `coa-verify` in-process against the API and a local chain, so each scenario ends in the verdict a reader would see.
  - Re-attestation after S8 is an operator step, `queueReattestation`; a re-attested record keeps its original anchor in `chain_records`.
  - Writing the two-worker test found three races, now fixed: a dropped-nonce verdict raced with another worker's broadcast; two workers could both resend; both could re-queue the same reorganized operations.
  - Migrations now run under a PostgreSQL advisory lock, since the API, the worker, and CI's test files can start at once.
  - A db test finds every table with `org_id` and requires row-level security and the org policy on it, so a new table cannot skip isolation.
- Still open for later tasks:
  - Alerts have no API or console view yet (P6.1 dashboard).
- Still development-only: `FileSecretStore` for VRF secrets (P7.1 replaces it) and the in-memory public rate limiter (per instance).

## Phase 5 — Public verifier (M)

[apps/verifier](apps/verifier) (9.4).

- [x] **P5.1** Application shell; routes including the uppercase `/V/` form; English and Spanish.
- [x] **P5.2** Verification in the browser with `core`: fetch the bundle, read the chain from two or more endpoints, produce the result.
- [x] **P5.3** The result page, sections 1 to 8, for every verdict, with the limits from spec 3.3 in plain words. The verdict appears as soon as the core checks finish; extended results fill in beside it, and a failed one shows as a warning banner and is never omitted.
- [x] **P5.4** File drop: hash locally, look up by file hash. The file is never uploaded, and a test proves it.
- [x] **P5.5** Batch history, with the BLS code loaded only when needed.
- [x] **P5.6** PDF viewer, loaded only when needed, scripting disabled.
- [x] **P5.7** Security headers, CSP, SRI, `noindex`. A test fails on any request to a host that is not the API, an RPC endpoint, or the issuer's domain.
- [x] **P5.8** Budgets for bundle size and time-to-verdict; accessibility checks; a phone-viewport test for every verdict.
- [x] **P5.9** Reproducible build with a published hash; the `/independent` page.

**Done when:** every verdict passes end-to-end at a phone viewport, budgets are met, and the file check works with the API switched off.

- After Phase 5 (2026-11-11), at the owner's request, `pnpm present`: the whole system on one computer for demonstrations, with a presenter page (an example COA for each verdict, QR codes, sample PDFs, live issuance) and `--phone` for a temporary public HTTPS address. It shares [tests/e2e/lab.ts](tests/e2e/lab.ts) with the browser tests and has its own test, [tests/e2e/present.test.ts](tests/e2e/present.test.ts).
- Found while building it, both fixed with tests:
  - The worker now ends a batch before a COA whose intake is in it, so the intake lands in an earlier block and `intake.timing` passes when a lab enters both at once. This closes the item left open in Phase 4; spec 9.3 now says so.
  - A record not yet final showed a warnings banner as well as its note. Spec 8.6 asks for the note only, which matters on Base, where finality takes about 20 minutes.

## Phase 6 — Lab console (L)

[apps/console](apps/console) (9.1).

- [x] **P6.1** Sign-in with second factor; organization context; navigation by role.
- [x] **P6.2** Intakes: profile-driven form, list, detail, revoke.
- [x] **P6.3** COAs: reserve; upload with in-browser hashing; intake picker; panels and status; summary values; analyte import from CSV or JSON; profile validation; preview built from the verifier's own components; submit; approve with step-up; QR artwork and print sheet; bundle download.
- [x] **P6.4** Supersede and revoke, with reason and authorization as the profile requires.
- [x] **P6.5** Dashboard and alerts.
- [x] **P6.6** Settings: lab profile and the issuer metadata generated from it; users and roles; API keys; jurisdiction profile; branding; retention.
- [x] **P6.7** Admin-transaction helper: for signer and metadata changes, show the transaction in plain words with its call data for the lab's own wallet, then confirm the result on-chain.
- [x] **P6.8** Audit log viewer and export.
- [x] **P6.9** Stamped mode (6.8) with the maintained pdf-lib fork. Refuse a locked PDF with a clear message.
- [x] **P6.10** End-to-end tests for every flow.

**Done when:** starting from an empty organization, a new user can record an intake, publish a COA, and verify it, using only the console and the verifier. **Owner checkpoint 2.**

Notes:

- P6.1 (done 2026-11-11), as [apps/console/README.md](apps/console/README.md) describes:
  - The console and the API share an origin, as when deployed; [tests/e2e/lab.ts](tests/e2e/lab.ts) serves the built console on the port after the verifier's, so `pnpm present` has it at http://localhost:8801 with a demo login, and the browser tests sign in for real ([specs/console.spec.ts](tests/e2e/specs/console.spec.ts), desktop Chromium, with accessibility and CSP checks).
  - The API gained what the console needed: `/auth/me` names the organization; enrolment returns the authenticator QR code; the role table is its own dependency-free module (`@vcoa/api/roles`), which the console imports rather than copies.
  - Step-up is generic: when the API answers `401` with `stepUp: true`, a dialog asks for a code and the action runs again (`useStepUp`).
  - `pnpm present --phone` is untested on real phones: GitHub issue #1.
- P6.2 (done 2026-11-11):
  - The intake form follows the organization's profile, named in `/auth/me`: tracking schemes, default, whether a key is required, and the ID hint. `validateIntakeDraft` runs in the browser as the user types; the API repeats the check.
  - The intake list gained a search (`q`: part of the lab sample ID, product, or tracking ID, case-insensitive, with `%` and `_` literal) and the product and tracking ID in each row.
  - The detail page shows progress onto the chain and polls nothing: a Refresh button reloads it. Withdrawal goes through the step-up dialog; the browser test checks the whole path, including a code asked for after five minutes.
  - Test controls in [lab.ts](tests/e2e/lab.ts) let browser tests run the worker (`/__e2e/settle`) and move the lab's clock (`/__e2e/clock`).
- P6.3 (done 2026-11-11), as [apps/console/README.md](apps/console/README.md) describes:
  - The editor does not re-implement the rules: saving returns the API's findings (schema, profile, intake link, results consistency), shown beside each field and in a checks panel with the rule cited.
  - A new draft starts from its intake and the lab's issuer document. The analyte import reads CSV with a header row or JSON, understands ND and <LOQ, and reports a row it cannot read by line rather than guessing; a number with an unquoted thousands separator is one.
  - The preview is the verifier's own `Match` and `Results`, moved into [apps/verifier/src/record-view.tsx](apps/verifier/src/record-view.tsx) and exported as `@vcoa/verifier/record-view`; the console bundles them with React (deduplicated in its Vite config), the verifier with Preact.
  - The print sheet is print-only CSS on the COA's page, so it needs no extra page or script.
  - The COA list gained a search (report number, lab sample ID, or product) and the product in each row.
  - [specs/console-coas.spec.ts](tests/e2e/specs/console-coas.spec.ts) takes a sample from intake to a COA the verifier calls authentic and current, using only the console and the verifier: most of this phase's done-when, short of starting from an empty organization (P6.6, P6.10).
- P6.4 (done 2026-11-11):
  - An approver corrects an approved or recorded COA from its page: the kind of correction, the reason, and the regulator's authorization when the profile requires it (`always`, or `when-results-change` for a result correction). A profile that forbids result corrections says so before anything is sent. The correction is a new draft, pre-filled, which needs its own PDF; the editor asks for it, and the schema's "file expected" finding reads "no PDF yet".
  - Withdrawal takes a reason code and an explanation. Both go through the step-up dialog. A correction already started is opened rather than started twice.
  - [specs/console-corrections.spec.ts](tests/e2e/specs/console-corrections.spec.ts) checks the verifier afterwards: the old COA "Authentic, but replaced" with a link to the correction, which is current; a withdrawn COA "Withdrawn by the lab". A browser test cannot reach the authorization fields, since neither built-in profile requires authorization; the API's tests cover that rule.
  - A lab test control (`/__e2e/coa`) issues and records a fresh COA, so these tests never change the examples the verifier's tests rely on.
- P6.5 (done 2026-11-11):
  - `GET /api/v1/dashboard`: chain operations, intakes, and COAs by state; the signer's balance per chain with the days it lasts at last week's spend; open alerts by severity; the last ten audit entries, people named by email.
  - The API has no chain access, so the worker keeps each balance check in a new table, `signer_balances` (migration 0007, spec 9.7), and the dashboard shows it with the time it was read. The worker now reads the balance at every check, not only once there has been spend.
  - `GET /api/v1/alerts` (open ones, or all) and `POST /api/v1/alerts/:id/acknowledge` (administrators; audited; once).
  - The console's dashboard: work waiting on the user's roles, linked to the filtered list; records on their way to the chain; gas; alerts with acknowledgement; recent activity in words.
- P6.6 (done 2026-11-11), Settings for administrators, every change with a fresh code:
  - Users: list with roles and second-factor state; add with a generated first password shown once; change roles; disable (their sessions end) or re-enable. Nobody removes their own administrator role or disables themselves.
  - API keys: create with only the scopes needed, shown once; list without secrets, with last use; revoke.
  - Organization (`/api/v1/settings/organization`): the jurisdiction profile; retention, 7 years by default, at least the profile's minimum, and only ever lengthened (spec 9.8); automatic publishing; the verification page's accent colour. The verifier reads the colour from `/verifier.json` and uses it only if it is exactly `#rrggbb`, as a stripe across the top, never in a verdict.
  - Lab and blockchain: the lab's public details (the issuer document; registries default to the organization's own), the service's signer, and the VRF keys, each with what the chain says.
  - Not done here: retention is stored and shown but nothing deletes records yet, and a logo is not offered (it would need asset hosting and a CSP change). Branding reaches a production verifier when its deployment writes `/verifier.json` from these settings.
- P6.7 (done 2026-11-11):
  - The console shows each admin call (setting the issuer document, authorizing the signer) in plain words, with the network, the registry address, and the call data to paste into the lab's own wallet, and says when the blockchain has it.
  - The console has no chain access, so the worker now keeps what the chain says about the issuer metadata hash and the service's own signer. When the hash set on-chain is the prepared document's, the worker makes it the active one and audits it, so nobody activates it by hand and there is no window of false critical alerts (spec 9.3 now says so). Manual activation remains in the API.
  - [specs/console-lab.spec.ts](tests/e2e/specs/console-lab.spec.ts) prepares new details, sends the call from the admin's wallet through a lab control (`/__e2e/admin-send`), and sees the console and the public issuer document update.
- P6.8 (done 2026-11-11):
  - A new permission, `audit`, held by auditors and administrators: the log was readable by any role before, which spec 9.1 does not intend.
  - `GET /api/v1/audit`: newest first, a page at a time (`before`), filtered by action prefix, actor, subject, and time; people named by email; the hash chain checked over the whole log, whatever the page shows.
  - `POST /api/v1/audit/export`: JSON lines (every entry with its hashes, oldest first, so anyone can recompute the chain without the service; the test does) or CSV (RFC 4180 quoting) for a date range. The export is itself audited, after what it exports; it is a POST because it writes.
  - The console's audit page: the chain's state, filters, a person's actions in one click, and both exports. Audit packages by COA, sample, or date range (spec 9.1) are P9.5.
- P6.9 (done 2026-11-11):
  - `@cantoo/pdf-lib` 2.11.1 (MIT) in the API, stamping in [apps/api/src/coas/stamp.ts](apps/api/src/coas/stamp.ts): a verification page at the end (QR code, link, and what it is for; the page is the size of the COA's first page) or the QR code in the bottom-right corner of the first page on a white ground.
  - `stamp=page|corner` on creating a COA or replacing its file. The API checks the browser's hash of the original, stamps it with the COA's own link, stores and records the stamped file, and keeps the original's hash as `file.sourceSha256` (new column, migration 0008).
  - A locked (encrypted) or digitally signed PDF is refused with `422` and a code (`pdf.locked`, `pdf.signed`), saying what to do instead; spec 9.1 now has that rule. The tests build both with the library itself and read the stamped text back with pdf.js to check the link is on the page.
  - In the console, stamped mode is a choice on the new-COA page (the default where a profile's QR mode is `stamped`) and for a replacement file. The browser test downloads a stamped COA and drops it into the verifier: authentic and current, since the stamped file is the one on record.
  - Not done: the corner position ignores page rotation and a crop box smaller than the media box; the lab's QA is asked to check the layout, as the spec says.
- P6.10 (done 2026-11-11), and with it Phase 6:
  - The done-when, in a browser: [specs/empty-org.spec.ts](tests/e2e/specs/empty-org.spec.ts) starts from an organization as the operator leaves it (its issuer registered on-chain by the lab's admin, and an administrator account; no issuer document, the service's signer not authorized, no staff, no COAs). The administrator signs in and enrols an authenticator app, sets up the lab's public details and authorizes the signer (each from the admin's own wallet through the console's call panels), takes on the receiver, publisher, and approver roles, records an intake, publishes and approves a COA, and the verifier says it is authentic and current, by its link and by the file alone.
  - The test stack now runs two labs: the full one with an example COA for each verdict, and the empty one on the ports 20 above ([lab.ts](tests/e2e/lab.ts) `empty` option; it builds the apps once). A Playwright project, `empty`, runs against the empty lab's console.
  - The remaining flows got tests: a reserved link (its QR code before the PDF exists, then the COA under that link) and an issued COA's outputs (QR artwork as PNG and SVG, the proof bundle, the print sheet). Every console flow now has a browser test, each page with accessibility and CSP checks.
  - A new lab with no issuer document could not open the details form; it now can, starting empty.
  - **Owner checkpoint 2:** the owner tries the console and verifier, e.g. with `pnpm present` (the console at http://localhost:8801 with the login on the presenter page). Deferred by the owner on 2026-11-11: Phase 7 starts now and the checkpoint stays open, to be done later.

## Phase 7 — Batch history, complete (M)

The pieces exist from phases 1 and 4. This phase finishes the behaviour and the edge cases.

- [x] **P7.1** VRF key management: generation tool, secret-store interface, encrypted backup export, `vrfKeys` in issuer metadata.
- [x] **P7.2** Rotation: `retired` and `lost`. Bundles carry a proof for every key not lost; the verifier takes the union; the `lost` warning from 6.3.
- [x] **P7.3** Records with no tracking key: console and verifier wording.
- [x] **P7.4** Tests for threats T6 and T15: two samples of one batch always share a reference; a tag number alone yields nothing; a COA holder can list the batch from the chain; the counts match.
- [x] **P7.5** The timeline: purpose labels, revoked intakes, superseded COAs, and void records shown and marked with the date their key was invalidated. A missing or invalid batch proof shows as a warning in place of the timeline.

**Done when:** a batch with two intakes and three COAs, one superseded, displays correctly from the chain alone with the API switched off.

Notes:

- P7.1 (done 2026-11-11):
  - The production secret store: `SealedSecretStore` in `@vcoa/db` encrypts each secret with AES-256-GCM under `SECRETS_MASTER_KEY`, binds its name in, and keeps it in the file storage under `secrets/`. `secretStoreFromEnv` picks it, or plain files for development; the API and its CLI use it.
  - Encrypted backups, written into spec 10.2 in this task (the spec was silent): the `vrf-key-backup` document, scrypt and AES-256-GCM with every member bound in. An administrator downloads one from the console's settings with a fresh second factor; the operator has `vrf-key:backup` and `vrf-key:restore`. Restoring checks the issuer and the public key and refuses a key declared lost. Both are audited.
  - The generation tool is `vrf-key:create`. `vrfKeys` in the issuer metadata was already built from the keys table (P6.7); P7.2 changes how statuses map during a rotation.
  - Tests: the store (altered, swapped, wrong master key), the backup format (relabelled, wrong or short passphrase), the console route (step-up, roles, audit), and a restore after the store loses a secret; a browser test downloads a backup.
- P7.2 (done 2026-11-11):
  - Rotation and loss, written into spec 10.2 in this task. A new key waits as `pending` (migration 0009, which also allows at most one active and one waiting key per organization) while the old one keeps signing; the issuer document prepared with it lists it active and the old one retired, and when that document becomes active (the worker sees its hash on-chain, or an admin activates it) the statuses take effect (`applyPublishedKeyStatuses` in `@vcoa/db`). Declaring a key lost takes effect at once, with a waiting or new key taking over if it was in use, and needs the key's id typed again.
  - The console: replace the key in use, declare a key lost, and each key's status beside what readers see. The CLI: `vrf-key:rotate` and `vrf-key:lost`. Building the issuer document moved to [apps/api/src/issuer-document.ts](apps/api/src/issuer-document.ts), shared by settings, key changes, and the CLI.
  - Bundles already carried a proof under every key not lost (P4.5) and core already took the union and warned about a lost key (P1); the verifier's batch history now says in words when a key is lost. The verifier's timeline changes for P7.3 and P7.5 (the wording for no tracking ID; purpose labels, counts of replaced, withdrawn, and void records, and the date a void record's key was invalidated, from core's new `HistoryEntry.voidFrom`) came in the same commit, with their page tests; those tasks finish the rest.
  - Tests: rotation and loss through the API (which key makes each reference, which proofs a bundle carries), activation by the worker on a real chain, and a browser test that rotates the key from the console and the admin's wallet, after which an earlier COA's bundle proves its batch under both keys and the verifier shows its history.
- P7.3 (done 2026-11-12):
  - The verifier's wording came with P7.2: the lab recorded this COA without a batch tracking ID, so its history is not available, and what that means for the reader, in English and Spanish.
  - The console now says the same where a record is made (rule added to spec 9.1): a note under the intake form's scheme when it is None (and the field's description for screen readers), "None" with the note on the intake's page, a hint in the draft editor, and a warning finding on the draft from the API. Where the profile requires a key (Texas) the profile's error says so and there is no second warning.
  - Tests: the API finding (and its absence under us-tx-hemp), a browser test that records an intake with no tracking ID.
- P7.4 (done 2026-11-12), in [apps/worker/test/scenarios.test.ts](apps/worker/test/scenarios.test.ts) against a real local chain, the worker, and `coa-verify`:
  - T6, one batch, one reference: two samples of a lot typed differently ("HEMP-9|LOT-77", "hemp 9 | lot 77") share a reference, another lot does not, and a third sample after a key rotation (published from the admin's wallet and activated by the worker) still shares it; the registry's batch index holds all three.
  - T6, the holder's view: a batch of two intakes and three COAs, one superseded; a reader with only a saved bundle and the lab's server off lists all five from the chain with `coa-verify`, statuses included, and the counts match the lab's own records and the chain's index.
  - T15, a tag alone: every reference an outsider could compute from the tag (hashes of the id, the normalized id, the VRF message, and a valid construction under their own key) differs from the real one and finds nothing on-chain; no log or transaction sent to the registry contains the tag, the lot number, the lab sample ID, or the product name; what the chain does show is that records share an unnamed reference (10.3).
- P7.5 (done 2026-11-12), and with it Phase 7:
  - The timeline (most of it came with P7.2): each record's kind and purpose (compliance, R&D, retest, QA, regulatory, other), what became of it (replaced, withdrawn, void), a count of each beside the totals, the COA being read, and for a void record the date its key was declared invalid from (core's `HistoryEntry.voidFrom`). A revoked intake reads "Sample received · withdrawn". A missing or invalid proof is a warning in place of the timeline; a lost key is a warning above it. English and Spanish; page tests cover each.
  - The done-when needed a way for a reader to reach the chain without the lab's server: the verifier now takes a proof bundle saved from a result page, alone or with the PDF (`verifyBundle`), and checks it against the chain only (spec 9.4 gains the route and the rule). Every link vector's bundle, dropped, gives its verdict, PENDING becoming INVALID as 6.7 requires.
  - The done-when, in a browser ([specs/verifier.spec.ts](tests/e2e/specs/verifier.spec.ts), phone): the e2e lab's new `/__e2e/batch` control records two intakes (one a retest) and three COAs, one superseded. The reader opens the retest's COA, sees "2 samples and 3 COAs ... Of these: 1 replaced" and five entries, and saves the bundle; the lab's server is switched off; the bundle dropped on the home page gives the same verdict and the same five entries, with no request to the lab's API.
  - Owner checkpoint 2 is still open (deferred).

## Phase 8 — Public test networks, Ethereum seal, and policy demo (L)

- [x] **P8.1** Production signer behind the `Signer` interface (cloud key service, secp256k1), tested against a mock. **[OWNER]** cloud account.
- [ ] **P8.2** Infrastructure as code for a staging environment: API, worker, PostgreSQL, object storage, static hosting for console and verifier, secrets. **[OWNER]** cloud account and a domain.
- [ ] **P8.3** **[OWNER]** Choose two RPC providers per chain from different companies, after reading their acceptable-use terms for cannabis exclusions (spec 8.4, rules R1 and R2). No Coinbase account and no paid Coinbase service.
- [ ] **P8.4** Deploy the contract to Base Sepolia and Ethereum Sepolia at the same address; verify the source on both; commit the deployment records. **[OWNER approves]** Verifying the source publishes it, so the licence (spec O2) must be settled first.
- [ ] **P8.5** Register a test issuer on both chains using a test multi-signature wallet, to rehearse the real procedure. Publish `.well-known/coa-issuer.json` listing both registries with their roles. The binding check passes.
- [x] **P8.6** Ethereum seal (spec 8.5, 9.3): the daily job, seal and leaf-list storage, the public seal endpoints, seal proofs added to bundles, the verifier's "sealed into Ethereum" line, and `coa-verify seal`. A test alters a stored log and shows the rebuilt root no longer matches.
- [x] **P8.7** Monitoring and alerts: queue depth, confirmation latency, failures, signer balance on both chains, endpoint disagreement, and no seal for 48 hours (rule R3).
- [x] **P8.8** Backup and restore rehearsal. The tool that rebuilds chain state into the database.
- [ ] **P8.9** Soak test at 10,000 records a day for three days. Report cost and latency, and replace the estimates in spec 8.3 and 8.6 with measured figures.
- [x] **P8.10** Policy demo. A seeded environment with two fictional labs sharing one batch-reference authority, so the verifier shows a batch tested at both: lab shopping made visible. This is state mode (spec 14.1) in miniature, and needs only the wider trust policy from P1.5 and a verifier view that reads `batchIssuers`. Plus a one-page explainer in plain language. **[OWNER]** reviews wording before it is shown to anyone.

**Done when:** the owner can issue and verify a COA from a phone on the staging link, see it sealed into Ethereum Sepolia the next day, and walk through the two-lab demo. **Owner checkpoint 3.**

Notes:

- P8.1 (done 2026-11-12; the AWS account itself is the owner's, needed for staging in P8.2):
  - `KmsSigner` in the worker ([src/kms-signer.ts](apps/worker/src/kms-signer.ts)) behind the `Signer` interface: a secp256k1 key in AWS KMS (the spec's default for O4) that signs each transaction's digest and never leaves KMS. Its address comes from the key's public key; it makes `s` low (EIP-2), finds the recovery id by recovering its own address, and refuses a key that is not secp256k1 and a signature that does not recover.
  - The worker signs for a `kms:<key id>` signer through it, and for a development `secret:` key as before; either must match the registered address. `signer:register-kms` registers a key made in KMS as an organization's signer and prints the `setSigner` call; it and `signer:create` refuse a second active signer. The worker now reads the secret store as the API does (`secretStoreFromEnv`).
  - Tested against a stand-in for KMS: a local HTTP server speaking its JSON protocol, so the real `@aws-sdk/client-kms` runs end to end (the same release as the S3 client), backed by a throwaway key. The signed bytes equal the key's own signing, for legacy and EIP-1559 transactions, with a high or a low `s`; and a KMS-signed record is accepted by the registry on a local chain.
- P8.2 (in progress):
  - The owner chose Azure on 2026-11-12 (O4; spec 9.8, 10.2, 12, and 15 updated): Container Apps for the API and worker, PostgreSQL Flexible Server, Blob Storage with version-level immutability, Static Web Apps, Key Vault, and Bicep. Rough staging cost $30 to $50 a month.
  - Done so far: a Key Vault adapter for `KmsSigner` (an HSM-backed P-256K key, ES256K; the key version read first is the one that signs; tokens only to the vault's host, over HTTPS), chosen with `KEY_SERVICE` (azure by default, or aws); and `AzureBlobStorage` (`STORAGE_DRIVER=azure`, managed identity). Tested against stand-ins on localhost, including a record signed through Key Vault on a local chain; the Blob driver passes the storage tests the filesystem and S3 drivers do.
  - The web process, [apps/gateway](apps/gateway): the API, the console, and the verifier in one container, each on its own host, because the verifier must share an origin with the lab's public endpoints and the console with the API, which Static Web Apps cannot do (it forwards only a fixed `/api` path, and only on its paid tier). So staging needs no static hosting service, and the spec's Hosting row says so. A lab's verification host gets `/verifier.json` with its own issuer pinned and the deployment's RPC endpoints; a host that is no lab's gets nothing. The verifier's config type moved to a DOM-free file so the gateway can use the header rules; the verifier's build hash is unchanged.
  - Prepared up to the owner ([tools/infra](tools/infra)): [main.bicep](tools/infra/main.bicep) (registry; Key Vault Premium, RBAC only, purge protection, an HSM-backed P-256K key per lab that only the worker's identity can use; Blob Storage versioned with version-level immutability, no public access or shared keys; PostgreSQL 17 with certificate-verified TLS; Container Apps for the gateway and exactly one worker; secrets by Key Vault reference; nothing secret in an output), with tests that compile it with a pinned Bicep release (fetched once from Microsoft, checked against GitHub's SHA-256) and check those properties. The images ([tools/infra/Dockerfile](tools/infra/Dockerfile)), built and started by a new CI job since no development machine has Docker. [deploy-staging.yml](.github/workflows/deploy-staging.yml), run by hand: OpenID Connect sign-in, the shared resources, the images pushed to the registry, the apps, and the DNS records to add. The runbook in [tools/infra/README.md](tools/infra/README.md) lists the owner's steps.
  - **[OWNER]** next: an Azure subscription, the app registration that lets GitHub deploy, the `staging` environment's secrets and variables, a domain for the hosts, and the RPC providers (P8.3). P8.2 is ticked when staging is up.
- P8.6 (done 2026-11-12), tested on two local chains (a records chain and a seal chain with its own chain id):
  - The worker: once a period (daily by default, aligned to 00:00 UTC, down to hourly), every log the registry emitted for the issuer in finalized blocks since the last seal becomes a seal document chained to it, stored with its leaf list and queued for the seal chain. An empty range makes no seal; a seal not yet recorded holds back the next. The lab then runs again as its own sealer on the seal chain through the same outbox (`chain_ops.chain_id`, migration 0010), and its records are seals. `org:sealer` sets an organization's sealer; `signer:add-chain` puts the same key behind both chains (10.2).
  - The API: `GET /public/v1/seals` and `/public/v1/seals/{sealHash}` (document, transaction, ordered logs); a seal proof in each covered COA's bundle; the issuer document lists the sealer with role `seal`, which is how verifiers accept its seals by default (8.5, step 5).
  - Readers: core's verify() already checked seal proofs; the verifier now says "Sealed into Ethereum" with the time when one checks out. `coa-verify seal <domain>` rebuilds each published seal's root from the records chain's own logs (read from every endpoint, which must agree; `logs()` on a chain snapshot, also in the replay chain), checks the published leaf list against it, checks that the seal is recorded and not void under a sealer the issuer names, and walks the chain of seals.
  - The test in [apps/worker/test/scenarios.test.ts](apps/worker/test/scenarios.test.ts): a COA recorded, the day sealed, the bundle's seal proof passing in `coa-verify`, `coa-verify seal` finding every seal honest; then one stored log altered in the lab's database, and `coa-verify seal` reports that the published list no longer rebuilds the root while the records chain still does.
  - Not yet: `pnpm present` and the e2e stack run one chain and do not seal; the two-lab demo (P8.10) is the place to add a seal chain to them. Sealing on the public test networks waits for P8.4 and P8.5.
- P8.7 (done 2026-11-12):
  - The worker measures, once a minute, per organization and chain: queue depth (waiting, the oldest one's age, in flight), failures in the last day, confirmation latency over the last hour (approval to block time, 95th percentile and the share within the 60-second target of 9.3), the signer's balance and days left (both chains, since P8.6 runs the sealer through the same steps), and seal lag. Each pass is a structured `metrics` line for Log Analytics.
  - New alerts: `queue-stalled` (15 minutes), `slow-confirmation` (under 95% within 60 seconds, from 5 records an hour), `seal-overdue` (a record 48 hours without a recorded seal, critical: R3), and endpoint checks against witness endpoints from other providers (`CHAINS` takes `primary|witness`): `rpc-disagreement` (another hash for the finalized block, critical), `rpc-lag`, `rpc-unreachable`. The thresholds were not in the spec; 9.3 now has them.
  - Alerts reach the operator: each is written once to the structured log (`alerts.reported_at`, migration 0011), and the staging template's action group and two log alert rules email `operatorEmail` (critical within 5 minutes, warnings every 15).
  - Tests: each check and alert from rows written as the worker writes them, endpoint stand-ins that agree, disagree, lag, and fail, an alert logged exactly once, and the template's rules.
- P8.8 (done 2026-11-12; the rehearsal on Azure runs once staging is up):
  - The tool that rebuilds chain state into the database: `chain:reconcile --org <slug> [--fix]` (worker CLI; `reconcile()` in [src/reconcile.ts](apps/worker/src/reconcile.ts)). It reads every Recorded event of the issuer and every recorded seal, compares them with `chain_records`, the outbox, and `seals`, and reports six kinds of difference; with `--fix` it rebuilds what landed after the backup, re-queues what the chain does not have, makes anchors and statuses follow the chain, and reports what it cannot rebuild (records made after the backup, whose data only storage or the lab has). Spec 9.8 now says what it repairs.
  - The rehearsal, automated ([apps/worker/test/restore.test.ts](apps/worker/test/restore.test.ts), a real local chain with the API and the worker): the database backed up mid-stream (`Database.dump()`, and `openDatabase({ loadDataDir })`, for PGlite), more work after it, then restored; the check finds the pair that landed after the backup, the withdrawal, and the pair made after it; the fix repairs the first two; the worker on the restored database sends nothing twice; a record the database wrongly holds as recorded is re-queued and recorded for real.
  - The rehearsal on Azure: point-in-time restore to a new server, the check from the worker's container, then delete it; in [tools/infra/README.md](tools/infra/README.md), with what a real recovery adds.
- P8.9 (in progress; the harness is built and tested, the three-day run waits for staging and the test networks, P8.2 to P8.5):
  - [tools/soak](tools/soak): `pnpm soak run` drives a deployed lab's API with an API key at a target rate (Poisson arrivals; each one a new sample's intake, or the COA of a sample whose intake is at least 10 minutes old, so the two come in equal numbers), and reads every transaction of the issuer's records from finalized blocks: time from request to block, gas and fee a record (with the OP Stack layer-1 and operator fees), and the signer's balance, whose fall must equal the receipts' fees to the wei. Seals and their cost with `--seal-rpc`. Everything goes to an event log first, so a run resumes after a restart, and `pnpm soak report` rebuilds the report at any time. The README has the owner's steps for the staging run.
  - The report corrects block times for the chain's clock against the harness's, measured against the newest block all through the run (Hardhat's ran seconds behind, which made the first local run's median negative). It projects a month at 200, 2,000, and 10,000 records a day by weighing each volume's mix of transaction sizes (1 + Poisson arrivals while the first record waits 5 s) against the run's own transactions of those sizes, gas and layer-1 fee apart, gas priced at the run's median price. A size the run did not see at least 3 times is not projected: a straight-line fit tried first extrapolated batches of 50 down to one record and gave 600,000 gas a record. A local run shows gas and no dollar figure.
  - On this computer (`pnpm soak local`, 2,000 records at 100 times real time, 2-second blocks): every record on the chain, 4.5 s median and 7.1 s at the 95th percentile from request to block, 48 records a transaction, about 109,000 gas a record, and the receipts matching the balance to the wei. The API and worker on PGlite kept up at about 12 records a second, a million a day, with the driver lagging under 9 s. Batches that full say nothing about one-record transactions, so the projection rightly declines; the staging run at real speed gives the sizes that matter.
  - Found on the way: the API keys idempotency on a request's exact bytes, so a client retrying a multipart upload must resend the same body, boundary included; the harness encodes it once.
  - **[OWNER]** the run on staging, then the measured figures go into spec 8.3 and 8.6 and the report under `docs/soak/`.
- P8.10 (done 2026-11-12; the owner's review of the explainer's wording is still open):
  - Core: `batchAuthorityPolicy(authorities)` accepts batch proofs only from the named authorities, and `TrustConfig.batchAcrossIssuers` makes `batch.history` read the batch's records under every issuer in `batchIssuers`, each history entry tagged with its `issuerId`. The chain reader pages `batchIssuers` from the registry.
  - API: a shared batch authority (`BatchAuthority`; `localBatchAuthority` for demonstrations and tests). A lab whose setting `sharedBatchAuthority` is on takes its references only from it, never signing alone: with no authority configured, recording a sample is refused (503). The proof is asked for once per batch and kept (`authority_batches`, migration 0012), so a later change of the state's key never moves a batch, and bundles carry it. A real state service and the operator's command to turn the setting on come with a real state.
  - Verifier: a `state` block in `verifier.json` (the authority, its name, where its metadata is served, the labs' names). The authority's document is used only when it hashes to its on-chain `metadataHash`, and the CSP admits its host. The batch history then says how many labs, lists each lab's counts, names each entry's lab, and says that results are never shown. Every configured chain is now read, so seal proofs on the seal chain check in the browser.
  - The demo: `pnpm present --policy`, and a third lab in the e2e stack (`E2E_PORT + 40`). A fictional regulator registered as an issuer, with one VRF key in a document served at `/state/issuer.json`; a second lab that tests lot 77 first (and fails it, typed "hemp 9 | lot 77"); the demo lab then tests the same lot; and a second local chain (31338) standing in for Ethereum that the demo lab seals into every minute. This is where the P8.6 note said the demo would get a seal chain.
  - Browser tests ([specs/policy.spec.ts](tests/e2e/specs/policy.spec.ts)): the shopped COA shows a batch at 2 labs with each lab's counts and no results, "Sealed into Ethereum", and a clean page; a batch at one lab says 1 lab; and a regulator document with a substituted key is refused, leaving the batch proof warning.
  - [docs/policy-explainer.md](docs/policy-explainer.md): one page in plain language, marked as a draft until the owner approves its wording. Spec 14.1 now says how a lab joins and how a state's verifier checks the key and reads history.

## Phase 9 — Evidence, agent, audit (L)

The unchecked P8.2 to P8.5 above wait for the owner, so a session told to "continue with the next unchecked task" continues in this phase.

Started on 2026-11-15 before Phase 8's acceptance checks pass, with the owner's agreement: what is left of Phase 8 (P8.2 to P8.5, and P8.9's run) waits for the owner's Azure subscription, domain, and RPC providers, and nothing in this phase depends on staging. An exception to ground rule 2, not a change to it.

- [x] **P9.1** Evidence endpoint, leaf storage, batcher, proofs, root recording (6.4, 9.3).
- [x] **P9.2** Hourly audit-log checkpoints as evidence leaves.
- [x] **P9.3** `coa-agent` (9.6): `watch-coas`; `notarize` with settle time, state file, and offline spool. Packaged to run on a Windows instrument PC with nothing else installed.
- [x] **P9.4** Link evidence leaves to a COA in the console.
- [x] **P9.5** Audit package export, and `coa-verify audit` with `--files`.
- [x] **P9.6** Tests for threat T8: change any file and the mismatch is reported at the right leaf. A 10,000-leaf batch builds and proves within budget.
- [x] **P9.7** `coa-verify replay`: verify records from the published seals and leaf lists alone, with the records chain switched off (spec 8.5). This is the proof that the system survives the loss of Base.

**Done when:** scenario S7 passes end to end, and a COA verifies by replay with no access to the records chain.

Notes:

- P9.1 (done 2026-11-15):
  - The API ([routes/evidence.ts](apps/api/src/routes/evidence.ts)): `POST /api/v1/evidence` takes a leaf without its envelope and adds type, nonce, and the organization's issuer; the whole leaf is checked against 6.4 (code-point order, no duplicate or unsafe paths, the audit-log entry's form), and a `createdAt` more than 5 minutes ahead of the service's clock is refused. Only an API key with `evidence:write` may submit (the scope is now a permission; no staff role has it). `GET /api/v1/evidence/{leafHash}` gives the leaf and its state; `/proof` gives the proof once the batch's root is recorded, and `409` with the state before. Each submission is in the audit log.
  - The worker ([evidence.ts](apps/worker/src/evidence.ts)): once an interval (10 minutes; `evidenceIntervalSeconds`) per organization, the waiting leaves go into one RFC 6962 tree in the order they were stored, and in one transaction the batch is closed, every leaf gets its index and proof (set 500 at a time in one statement each), the root is queued as a record of kind EvidenceRoot, and the audit log says so. No leaves, no batch. The batch follows its root to recorded and finalized, and back to closed if a reorganization drops it.
  - Creation order: two leaves can be stored in the same millisecond, so migration 0013 gives each a sequence number, which the batcher reads them by.
  - Tests: the API's rules and permissions ([test/evidence.test.ts](apps/api/test/evidence.test.ts)), and on a local chain ([test/evidence.test.ts](apps/worker/test/evidence.test.ts)) a batch of three whose root is a Recorded event of kind 3 and whose proofs verify with core in order, a tampered manifest that no longer does, later leaves in the next interval, an empty interval with no batch, finality reaching the batches, and a proof refused while the root's transaction is held back.
- P9.2 (done 2026-11-16):
  - The worker ([checkpoint.ts](apps/worker/src/checkpoint.ts)): the first tick of each hour makes an evidence leaf of kind `audit-log` covering the entries from the one after the last checkpoint's to the head: path `audit-log/<first>-<last>`, size the number of entries, and the head's hash. It runs before the evidence batcher, so the leaf goes into the batch closed in the same tick. The leaf, the cursors, and an `audit.checkpoint` entry are written in one transaction. The first tick for an organization only starts the clock, so a new deployment does not send a transaction for every lab at once.
  - The worker's own entries alone call for no checkpoint (written into spec 9.3): each checkpoint leads to a batch, a transaction, and a seal, all logged by the worker, and each entry would otherwise call for the next checkpoint, every hour for ever: a transaction an hour, and an Ethereum seal a day, for an idle lab. They are covered by the next checkpoint something else calls for.
  - The API refuses `audit-log` leaves from clients (`422`, spec 9.2), so a checkpoint on-chain is always the service's own log.
  - The soak tool ([report.ts](tools/soak/src/report.ts)) reads each record's kind: evidence roots are counted apart from other records, a transaction of roots alone is in the totals and the balance check but not in the cost of a record, and the month's projection has a column for hourly checkpoints. Its README no longer describes the linear fit replaced during P8.9.
  - Tests: [test/checkpoint.test.ts](apps/worker/test/checkpoint.test.ts) (what a checkpoint commits, once an hour, each starting where the last ended; the worker's own entries call for none and are covered by the next; a rewritten entry breaks the chain, and a rebuilt chain no longer ends at the committed head); on a local chain ([test/evidence.test.ts](apps/worker/test/evidence.test.ts)) the checkpoint's proof verifies against the root on-chain, the log up to its head verifies with `verifyAuditChain` and ends at the committed hash, idle hours make none, and the next shares a batch with a submitted leaf; the API's refusal; the soak report's checkpoint accounting.
- P9.3 (done 2026-11-17):
  - `notarize` ([notarize.ts](apps/agent/src/notarize.ts)): each folder or file directly in the data folder is a run and one evidence leaf, with paths relative to the data folder. A run is notarized once nothing in it, folders included, has changed for the settle time and no file changed while it was hashed. The state file keeps each file's hash by size and modification time, and each run's last manifest, so a run is sent once and notarized again only if it changes. Links and junctions are not followed; `Thumbs.db`, `desktop.ini`, `.DS_Store`, and Office lock files are ignored.
  - The spool: every manifest is written to disk before it is sent, under an Idempotency-Key derived from its content, so an outage, a crash, or a lost answer neither loses it nor sends it twice; a refused one goes to `spool/failed/` with the API's answer. A leaf's `createdAt` is when its manifest was built.
  - `watch-coas` ([watch-coas.ts](apps/agent/src/watch-coas.ts)): a PDF and its same-named JSON sidecar (`draft`, and optionally `intakeId`, `coaId`, `stamp`) become a draft COA once both are still for 30 seconds, then move to `processed/` beside the API's answer; a refused pair goes to `failed/` with the reason, under one name so the pair stays together. The folder is the queue while the API is out of reach.
  - The command line ([cli.ts](apps/agent/src/cli.ts)): the key from `COA_AGENT_KEY` or `--key-file`, never an option; state per data folder under `%LOCALAPPDATA%\coa-agent`; `--dry-run` prints manifests without sending; exit 0, 1 (something refused), or 2 (usage). Spec 9.6 now says all of this: the spec named the commands and duties but not the sidecar, what a run is, or where the key and state live.
  - The executable ([scripts/package.ts](apps/agent/scripts/package.ts)): Vite bundles the agent into one CommonJS file, Node 24's single executable application support makes it a blob, and postject (MIT, new) injects it into a copy of node.exe: about 90 MB, nothing to install. The script starts it to check its version, which is `git describe`. CI builds it on Windows with the full history and keeps it as the `coa-agent-windows` artifact. Injecting invalidates node.exe's signature; signing with the company's certificate is an owner task at launch. Setup on an instrument PC, as a scheduled task, is in [apps/agent/README.md](apps/agent/README.md).
  - Tests (20): against the real API in memory, with a network that can fail or lose an answer after the API acted: settling, manifests and their paths, nothing twice, touched versus changed, the hash cache, links not followed, the spool through an outage (the leaf keeps its build time) and a lost answer (one leaf), refusals set aside; the COA folder's upload, waiting, refusals (the agent's and the API's), the outage, a lost answer (one draft), and name clashes; the command line's usage errors, key file, and a watch that stops cleanly; and the bundle run alone from outside the repository.
- P9.4 (done 2026-11-17):
  - The API ([routes/evidence.ts](apps/api/src/routes/evidence.ts)): `GET /api/v1/evidence` lists leaves newest first without their manifests, by lab sample, kind, or batch; `GET /api/v1/evidence-batches` lists batches with the transaction and block that recorded each root; a leaf's page adds where its root was recorded and the COAs whose draft or record links it. Migration 0014 indexes leaves by sequence, by batch, and by lab sample (GIN on `labSampleIds`).
  - The draft checks ([coas/draft.ts](apps/api/src/coas/draft.ts)): each leaf a COA links (6.2 `evidence`) must be the lab's own, of the kind the link states, and linked once, or approval is blocked; a leaf whose batch is not on-chain yet is a warning, since verifiers flag evidence recorded after the COA (`evidence.inclusion`). Approval freezes the links into the record. Spec 9.1 and 9.2 now say so. The public bundle carries no evidence proofs: they go in the audit package (P9.5), so manifests never reach the verifier.
  - The console ([pages/evidence.tsx](apps/console/src/pages/evidence.tsx)): an Evidence section for publishers, approvers, and auditors, with leaves filtered by lab sample and kind, the batches, and a leaf's page (its files, batch and anchor, the COAs it supports, and the proof to download). The COA editor gains an Evidence part: the sample's leaves found and linked with a label from their instrument and run, or a leaf linked by fingerprint, each with its state; the issued COA lists the evidence its record links.
  - Tests: the API's lists, paging, batches, anchors, the draft checks, and approval freezing the links ([test/evidence-links.test.ts](apps/api/test/evidence-links.test.ts)); the console's link helpers, routes, and sections; and a browser test ([console-evidence.spec.ts](tests/e2e/specs/console-evidence.spec.ts)) in which a publisher links the sample's two leaves, is warned about the one not yet on-chain, removes it, then finds both on the Evidence page and downloads the recorded one's proof. The e2e lab gained controls for sending evidence and making a draft.
- P9.5 (done 2026-11-17):
  - Core ([audit-package.ts](packages/core/src/audit-package.ts)), tests first: `verifyAuditPackage` checks a package's manifest (every file listed with its SHA-256, nothing unlisted, the issuer being checked), `issuer.json` against the on-chain metadata hash, each COA and intake bundle with `verify()` (a COA's evidence proofs supplied to `evidence.inclusion`), each evidence proof to a root recorded as an evidence root, and each run of the audit log as a whole hash chain ending at a checkpoint in the package. A run no checkpoint ends is a warning. The audit-log entry hash moved into core (`auditEntryHash`), and the database uses it, so the service and an auditor compute it one way.
  - The API ([routes/audit-packages.ts](apps/api/src/routes/audit-packages.ts)): `POST /api/v1/audit-packages` builds the zip (fflate, MIT, already in the tree) for a COA (with its corrections, intakes, linked evidence, and the evidence of its lab sample), a lab sample, or a date range, with the audit log in runs that each end at the first hourly checkpoint after them. Leaves not yet on-chain are left out and counted in the export's audit entry. Intake bundles are built now too, by the same code as COA bundles. The idempotency layer keeps a binary answer in base64 with its file name, so a repeated request gets the same zip, byte for byte.
  - The CLI ([run.ts](packages/cli/src/run.ts)): `coa-verify audit <package.zip | folder> [--files <dir>]`, the issuer pinned by flags or resolved from the package's `issuer.json` domain; `--files` re-hashes each raw-data leaf's files by their manifest paths and names a missing or changed file at its leaf and path. Exit codes 0, 20, 30; `--json` gives the report without the proofs.
  - The console: an Audit package section on the Audit page (one COA, a lab sample, or two dates), and an audit-package link on an issued COA's page for auditors and administrators.
  - Scenario S7 ([scenarios.test.ts](apps/worker/test/scenarios.test.ts)), half of the phase's acceptance check (the other is P9.7's replay), on a local chain: the lab agent notarizes a run of real files, the worker records its root, the COA links the leaf and is recorded, the hourly checkpoint seals the log, an auditor builds the package, and `coa-verify audit --files` gives VALID against the chain; one raw file changed afterwards makes it INVALID, with `run-42/data.raw: content differs`.
  - Tests: core (9), the API (6: scopes, manifest, runs, the skipped leaf, permissions, a byte-for-byte replay), the CLI (4), the console's package download in the browser, and S7.
- P9.6 (done 2026-11-17):
  - At the proofs ([evidence-tamper.test.ts](packages/core/test/evidence-tamper.test.ts)): in a batch of five leaves of four files each, changing any entry's path, size, or hash, adding or dropping an entry, or recomputing the leaf's hash to match, breaks that leaf's proof and no other.
  - At the files ([rehash.test.ts](packages/cli/test/rehash.test.ts)), on disk: for every file of every run (folders, a subfolder, an empty file, and a run that is one file), a changed byte, a grown file, a deleted file, and a renamed file are each reported at exactly that leaf and path, every other leaf passing; a change that keeps the size and modification time, which the agent's cache cannot see, is caught all the same.
  - Found while writing them: a file added to a run after it was fingerprinted passed silently. `--files` now names such files at their leaf as not in the evidence (added later, or never notarized), as a warning; the operating system's own files are left out as the agent leaves them out. Spec 9.5 and T8 say so.
  - At scale ([evidence-scale.test.ts](apps/worker/test/evidence-scale.test.ts)): 10,000 leaves of 20 files close into one batch, every proof stored and one root queued, in 3.0 s on PGlite on the development PC, against a budget of 30 s now in spec 11 (a twentieth of the 10-minute interval); all 10,000 proofs verify, in order, with paths of at most 14 hashes, in 1.3 s.
- P9.7 (done 2026-11-17):
  - Core ([replay.ts](packages/core/src/replay.ts)), tests first: `replaySeals` takes an issuer's published seals with their leaf lists and checks each (it hashes to its name, is for the issuer, its list rebuilds its root, and a trusted sealer recorded it, not void, on the seal chain), walks the chain of seals from the issuer's registration (gaps, overlaps, links), and replays the accepted logs into the issuer's state. `replayedChainAccess` gives `verify()` that state for the issuer's registry and the seal chain for seal proofs, and refuses any other read of the records chain. A chain of seals that does not start at the registration is reported, not replayed.
  - The CLI ([run.ts](packages/cli/src/run.ts)): `coa-verify replay <domain | base URL | seals folder> [bundle.json ...] --seal-rpc <url>`. The trusted sealers are `--sealer` flags, or those the lab's metadata on its domain names; a folder alone names none, since anyone can write one. `--rpc` is refused. Exit 20 when the seals do not check; otherwise each bundle's verdict.
  - In a bundle's verification, a record the rebuilt state lacks fails `chain.exists` (INVALID), as against the live chain; NOT_FOUND is a bare file's verdict. A record made since the last seal is therefore INVALID by replay: the window T14 names.
  - Tests: core (8: honest seals give the same verdict, record time, and batch history as the live chain; a changed leaf list; a seal the seal chain does not hold or holds under another sealer; a gap and an overlap; seals that skip the registration; another issuer's seal or a misnamed one; a record after the last seal; a read of another registry on the records chain refused), the CLI (4: from the lab's site with the chain access recorded, from a mirrored folder pinned, a changed leaf list, and the usage rules), and on local chains ([scenarios.test.ts](apps/worker/test/scenarios.test.ts)): a lab seals into a second chain standing in for Ethereum, and `coa-verify replay` verifies its COA VALID, seal proof included, asking for the seal chain alone; a COA approved after the seal is INVALID by replay and VALID on the records chain.
- **Phase 9 done** (2026-11-17): scenario S7 passes end to end, and a COA verifies by replay with no access to the records chain. Phase 8 still waits for the owner (P8.2 to P8.5 and P8.9's run).

## Phase 10 — Hardening (L)

Started on 2026-11-17, once Phase 9's checks passed, with Phase 8 still waiting for the owner's accounts (P8.2 to P8.5 and P8.9's run): the same exception to ground rule 2 as Phase 9, which the owner continued with ("let's continue", after Phase 10 was named as next).

- [x] **P10.1** A test for every threat in spec 10.1 that has a defence.
- [x] **P10.2** Complete [tools/pyverify](tools/pyverify), begun in P3.5: it reaches the same verdict as `core` on every vector, including batch proofs, seal proofs, and replay. If any part cannot be written from [docs/protocol.md](docs/protocol.md) alone, the document is incomplete; fix the document.
- [x] **P10.3** Security checklist, dependency audit, and secret scanning in CI.
- [ ] **P10.4** Contract: final static analysis. **[OWNER]** commission an independent review. Fix what it finds; if the contract changes, update the vectors and both implementations with it.
- [ ] **P10.5** Accessibility audit. Review of the Spanish text by a fluent speaker.
- [x] **P10.6** Validation pack (spec section 13): requirements traced to tests, the qualification script and its report, procedure templates, change log.
- [ ] **P10.7** Runbooks: deploy; rotate a signer; invalidate a signer on both chains and re-attest the genuine records; rotate a VRF key; restore; add an organization; force a transaction through Ethereum when Base's sequencer will not take it (rule R4), rehearsed on the test networks; move records to another chain (spec 8.7); respond to an incident.
- [ ] **P10.8** Client terms template covering the disclosures in spec 10.3. **[OWNER]** legal review.
- [ ] **P10.9** **[OWNER]** buy ASTM D8558-25. Write conformance notes against it.
- [x] **P10.11** A browser test for the session warning (spec 9.1, "Session length"): the browser's date held to just before the end, the dialog seen, "Stay signed in" extends the session, with and without a code. Done 2026-12-20 ([console-session-warning.spec.ts](tests/e2e/specs/console-session-warning.spec.ts)). The screen-reader check of the dialog (WCAG 2.2.1) stays in TODO.md with the pass P10.5 recommends.
- [ ] **P10.12** (next up, 2026-12-20) Use the production database login in the staging template and the production deployment: `migrate` as a job with the owner's login, the services on the service login (`DB_MIGRATE=0`); confirm the host lets the login have `BYPASSRLS`. Private endpoints wait for Phase 11.
- [ ] **P10.13** Contract source verification: the deploy script verifies the source on a block explorer and Sourcify for every chain it knows, and the deploy runbook says how. Prepared now; running it publishes the source, so it waits for P8.4's approval.
- [ ] **P10.14** Relabel the console's and verifier's strings for cotton ("certificate", "receipt", "classing office"), in English and Spanish, with a Spanish review. **[OWNER]** the co-op and the classing office supply the wording.
- [ ] **P10.15** Screen-reader pass over the console's session warning and passkeys page: does the alert dialog read, does focus return after "Stay signed in", are the passkey list and its removal announced (WCAG 2.2.1, 4.1.3)? Run it with the pass P10.5 recommends; script in [docs/accessibility.md](docs/accessibility.md#before-launch). **[OWNER]** or a tester with a screen reader.
- [x] **P10.10** Re-read every rule cited in the spec and in each shipped profile, and update citations.

**Done when:** all threat tests pass, `pyverify` agrees on every vector, and CI produces the validation pack.

Notes:

- P10.1 (done 2026-11-17):
  - Every threat in spec 10.1 with a defence has a test that names it (`T<n>:` at the start of a title, or of a comment on the test), and [scripts/check-threats.ts](scripts/check-threats.ts), now the last step of `pnpm test`, fails if one has none or a test names a threat the table does not have. All 23 are covered. The existing tests were mapped first (a search across every package), then labelled; the gaps got new tests.
  - New tests: core ([threats.test.ts](packages/core/test/threats.test.ts)): a file another issuer recorded as its own is not found under the lab (T1, T19); a change to a number, an array, or an object breaks a record, not only to text (T2); identical records hash apart, and one guessed in every field but its nonce is not found (T15); a pinned verifier keeps its verdict whatever a hijacked domain serves (T22); a voided COA stays in its batch's history and its original entry in the seal (T23, T14). The API ([threats.test.ts](apps/api/test/threats.test.ts)): a correction needs a reason (T5); guessing ids, record hashes, or files is rate-limited (T16); nothing of one lab's appears in anything another lab's staff can read, nor can they reach it by id (T20). The verifier: the lab's domain and its licence's regulator lookup beside a checked verdict (T3); the policy keeps scripts, plugins, frames, and forms out (T17). The contract ([CoaRegistry.multisig.t.sol](packages/contracts/test/CoaRegistry.multisig.t.sol)): a 2-of-3 wallet as the issuer's admin, one stolen key authorizing nothing, one lost key not stopping the other two, two lost freezing signer management while records stay valid (T10, T11). The worker: an admin transfer the service did not request is a critical alert (T10; `transferIssuerAdmin` added to the registry client).
  - Two defences the code did not have, found by asking for their tests:
    - T12: the verifier let `?rpc=` replace the lab's endpoints with a visitor's, which would let a link pass a forged COA on the lab's own page through two lying endpoints; only the Content Security Policy, blocking every other host, kept it from working at all. Now a visitor's endpoints are added to the configured ones and must agree with them, so they can make a check fail but never pass, and the policy lets the page reach them (spec 9.4).
    - T9: "volume and anomaly alerts" had only the alert on records the service did not make. A key misused through the service itself now shows as an `unusual-volume` alert: an hour with at least 50 intakes and COAs and more than five times the past week's hourly rate (spec 9.3).
  - Left to later tasks: forced inclusion through Ethereum (T13) is the runbook rehearsal in P10.7; the dependency audit in CI (T18) is P10.3; the console prepares no call to end or invalidate the operator's signer (T21), which the lab's admin makes from their own wallet, as the contract test shows.
- P10.2 (done 2026-11-17):
  - [tools/pyverify](tools/pyverify) is complete, standard library only, written from [docs/protocol.md](docs/protocol.md) and the vectors without reading the TypeScript: the 6.2 to 6.6 document shapes, BLS12-381 batch proofs (field and pairing arithmetic, hash-to-curve, canonical encodings, subgroup checks), RFC 6962 trees, seals, the registry's state rebuilt from its logs, every check of 6.7 in bundle, link, and file-only modes, and replay from seals. `python -m pyverify` has `bundle`, `link`, `file`, `replay`, and `vector`, with `coa-verify`'s exit codes. 74 tests run in about 4 seconds; they reproduce every vector (canonical JSON, ids, record hashes, batch references, Merkle trees, the seal, and every verdict scenario's verdict, checks in order, status, and history), replay every verdict scenario from its seals to the same result, and `pnpm demo` gets the same verdicts from it as from `coa-verify`.
  - Where the document was not enough, it was fixed (spec 6.1, 6.3, 6.5, 6.6, 6.7, 7.2, 8.5, 9.2, and so docs/protocol.md): the BLS point serialization; the `contact.email` and Jurisdiction patterns; the bundle's required members; the order checks are listed in and when verification stops; that chain reads use the computed hash; where `issuer.binding` runs when it is core; that extended checks run only for an accepted record; the conditions for `PENDING`; the registries file-only mode searches; an intake's `chain.fields`; "within rounding"; the history's source and order; the result's members; the revocation reason names and notice states; the published seal's shape; and replay's finality. [tools/pyverify/README.md](tools/pyverify/README.md) lists them.
  - pyverify was then run beside `core` on 180 scenarios (every one its tests verify, and variants of every verdict vector). They differed on 44, all on paths no vector covered, where pyverify had followed the document's gaps: an issuer resolved from its domain, PENDING with a failed off-chain check or within clock skew, extended checks after a core failure, an absent revocation notice. pyverify now agrees on all of them, and seven verdict vectors pin those paths (`VALID-domain`, `VALID-stale-metadata`, `REVOKED-no-notice`, `PENDING-clock-skew`, `INVALID-wrong-link`, `INVALID-file`, `ERROR-domain`); the existing vectors are unchanged byte for byte. The verifier app's vector harness now runs a domain-resolved vector unpinned, as the app does in production.
  - Two were defects in `core`, fixed with the document (ground rule 4; the owner is told): `chain.finality` read "earlier than" the finalized block, so a record in that block, and in replay the last sealed record, was reported as not final, and is now "not later than"; and with a pinned issuer, `batch.proof` ignored the verification host's document when the bundle carried stale metadata, though 6.7 said to use it.

- P10.3 (done 2026-11-17):
  - The security checklist is [docs/security.md](docs/security.md): every control, where it is enforced, and the test that proves it, the open items with where each will be settled, and the review before a release. It was drawn from an inventory of the code, which also found the gaps fixed below.
  - Dependency audit: [scripts/check-audit.ts](scripts/check-audit.ts) (`pnpm check:audit`) fails on any high or critical advisory unless [audit-policy.json](audit-policy.json) accepts it with a reason and a review date, and fails a development-only acceptance once its package reaches production. It runs in a new [Security workflow](.github/workflows/security.yml) on every push and weekly, apart from CI so a registry outage cannot fail a build. The production dependencies are clean; two development-only advisories with no fix are accepted until 2027-02-17 (zod 3 inside Hardhat, picomatch inside Vite).
  - Secret scanning: [scripts/check-secrets.ts](scripts/check-secrets.ts) (`pnpm check:secrets`) runs gitleaks 8.30.1, pinned and checked by SHA-256 like the Bicep compiler (the owner approved running it here), with [.gitleaks.toml](.gitleaks.toml): gitleaks' rules plus one for hexadecimal private keys, and public look-alikes (Azure's built-in role IDs, the test vectors' BLS key) allowed by exact value. It scans every commit, the staged changes, and each changed or new file; gitleaks' own unstaged mode missed changes in a scratch repository, so those files are scanned whole. The Security workflow scans the whole history. The repository's 110 commits had no finding beyond the role IDs.
  - Every GitHub Action is pinned to its release's commit SHA, and [scripts/workflows.test.ts](scripts/workflows.test.ts) keeps it so, with read-only tokens and no `pull_request_target`.
  - Gaps fixed: sign-in is limited per account, per address, and per user's second factor, and an unknown account costs the same scrypt as a wrong password (spec 9.1); the session token is replaced when the second factor is confirmed; the public rate limit keyed on the first `X-Forwarded-For` entry, which a client writes, and now keys on the proxy's; API answers carry `nosniff`, `no-referrer`, a do-nothing CSP for JSON, and `no-store` under `/api/`, and every route has a body limit (spec 9.2); `coa-agent` refuses a plain-HTTP API except on localhost (spec 9.6).
  - Left open, each with where it will be settled, in the checklist: TOTP secrets unencrypted at rest, keys without expiry, no password reset or passkeys, staging's database login and public network access, base images by tag, per-instance rate limits, static analysis outside CI (P10.4).

- P10.4 (in progress 2026-11-17; the independent review waits for the owner):
  - Final static analysis: Slither 0.11.6 with solc 0.8.38 gives the same 9 results as in P2.5 (the contract has changed since only in its licence comment), each accepted in [slither-accepted.json](packages/contracts/slither-accepted.json) with the reasoning in [SLITHER.md](packages/contracts/SLITHER.md). [scripts/check-slither.ts](scripts/check-slither.ts) (`pnpm check:slither`) runs it with Hardhat's compiler settings and fails on any other result; the Security workflow runs it on every push and weekly.
  - **[OWNER]** The independent review: [packages/contracts/REVIEW-BRIEF.md](packages/contracts/REVIEW-BRIEF.md) is the brief to send a reviewing firm (scope, what matters most, what exists, what is wanted). P10.4 is ticked when its findings are fixed or answered.

- P10.5 (in progress 2026-11-18; the Spanish review waits for the owner):
  - The accessibility audit is [docs/accessibility.md](docs/accessibility.md): WCAG 2.2 AA for the verifier (spec 9.4) and, by the same criteria, the console. It has every A and AA success criterion with its result and evidence, what was found and fixed, and what is open. Method: the axe scan every page already had, browser tests for what a scan cannot see ([verifier-a11y.spec.ts](tests/e2e/specs/verifier-a11y.spec.ts), [console-a11y.spec.ts](tests/e2e/specs/console-a11y.spec.ts)), and a read of every component against each criterion, the console's by a second reader too.
  - Verifier fixes:
    - a title per page, in the reader's language;
    - a first-level heading on every page;
    - the verdict and its warnings announced through status regions that exist before they speak;
    - focus on a new page's heading, and kept when "View the PDF" goes;
    - a mistyped ID's error tied to its field;
    - a skip link and a stronger focus ring;
    - long hashes that wrap;
    - new-tab links that say so;
    - a note to screen readers that the PDF preview is images.
  - Console fixes:
    - focus kept when the control that had it is replaced or disabled, in one place ([focus.ts](apps/console/src/focus.ts)) rather than at twenty-odd call sites;
    - focus on a new page's heading;
    - the editor's errors and warnings tied to their fields, named in words, rows numbered from 1, each item in the checks list a link to its field;
    - a session that ends mid-work signed into again over the page, keeping unsaved work;
    - status messages announced;
    - reflow at 320 pixels (a grid column that would not shrink, and filter rows that never collapsed);
    - revoking an API key asked twice;
    - gas urgency in words;
    - full hashes for screen readers and copying.
  - Spanish:
    - [docs/spanish-review.md](docs/spanish-review.md) has every string a reader sees, in both languages, with ten questions for the reviewer. It is generated from [apps/verifier/src/strings.ts](apps/verifier/src/strings.ts), split out of i18n.ts so Node can read it, and the verifier's tests fail when it is stale.
    - Grammar fixes made before the review: the subjunctive in two "does not prove" sentences, *la blockchain* used throughout, a redundant plural, and gender agreement for a sample in the batch history (*retirada*, *De estos registros*, *Sin validez*).
  - **[OWNER]** A fluent speaker reviews [docs/spanish-review.md](docs/spanish-review.md); P10.5 is ticked when their changes are made. A screen reader pass (about an hour, the script is in the audit) is recommended before launch.

- P10.6 (done 2026-11-18):
  - The pack's source is [docs/validation/](docs/validation/README.md): what it is and how a lab validates with it, the ISO/IEC 17025 clauses it answers, and the known limitations a lab's procedures must allow for.
  - User requirements ([requirements.md](docs/validation/requirements.md)): 45, drawn from the spec, each traced by file and title to the tests that show it (164 references, found by searching every package's tests and read before being named) and, where it can be checked from outside, to the qualification steps. Where the tests leave part of a requirement unshown, it says so and where else it is checked. [scripts/check-requirements.ts](scripts/check-requirements.ts), now in `pnpm test`, fails on a requirement with no test, a traced test renamed or gone, steps that disagree with the run's, or a link to nowhere.
  - Each test's result: with `VCOA_TEST_RESULTS` set, every Vitest package ([vitest.shared.ts](vitest.shared.ts)) and the browser tests write per-test JSON. Python, Solidity, and node:test report none; the pack counts them as passed with their suite only when CI marks `pnpm test` passed.
  - The qualification run, `coa-agent qualify` ([apps/agent/src/qualify/](apps/agent/src/qualify/qualify.ts); [qualification.md](docs/validation/qualification.md)): eleven steps (Q1 to Q11) from sign-in to the audit trail. It signs in as a member of staff, password and codes typed in, and checks the chain with `coa-verify`'s own code, run in process, through the lab's chosen endpoints. It hashes every file of the deployed verifier against its manifest and the release's hash. Its records have the purpose QA and name the run, and it withdraws its last test COA even after a failure. It writes a Markdown report, with a review and approval section, naming the JSON record by its SHA-256. Tested against a whole lab on a local chain ([tests/e2e/qualify.test.ts](tests/e2e/qualify.test.ts), every step passing in about 25 s; the test lab now writes the verifier's `build.json` as the real build does) and in parts ([apps/agent/test/qualify.test.ts](apps/agent/test/qualify.test.ts)).
  - Procedure templates ([procedures/](docs/validation/procedures/README.md)): nine SOPs, from validation and change control to incidents, in the console's own words.
  - [CHANGELOG.md](CHANGELOG.md): 0.9.0, 0.9.1, and Unreleased, each with its validation impact (re-qualify, assess, or none). CLAUDE.md's release steps now move Unreleased into a release's entry and attach the release's pack.
  - The pack ([scripts/validation-pack.ts](scripts/validation-pack.ts), `pnpm validation-pack`): this build's facts; the traceability matrix with each traced test's result, also as CSV; the test totals; the threat coverage; the sample qualification report; and the documents, their links pointed at the commit. CI's Linux job builds it after `pnpm test` and uploads it as `validation-pack`; with `--check` it fails if a traced test did not pass or did not run. CI cannot run until the owner's GitHub billing is fixed, so the pack was built here from a full local run: every traced test passed (164 of 164), with all 1,209 Vitest and browser tests (one PostgreSQL-only test skipped), the 91 contract tests, the 74 Python tests, and the repository's checks passing, and the sample qualification run passing all 11 steps. One `pnpm test` run here was stopped by Windows for low memory, so the run was finished in parts, one heavy suite at a time.
  - Found on the way, for the owner, and listed in the pack's known limitations; none changed here:
    - Spec 9.1 says the console prepares the admin's calls to invalidate a signer and to transfer admin. It prepares only signer authorization and metadata (known since P10.1, T21). The P10.7 runbook for invalidating a signer is the natural place to add them.
    - The console has no button to unpublish a COA (the API does it).
    - The lab agent's evidence carries no lab sample IDs.
    - A new draft starts with the overall result at Pass.
    - Since closed, after P10.10 (2026-11-19), without the owner: the unpublish button, no default overall result, and lab sample IDs on the agent's evidence when the lab gives a pattern for its file names (`--sample-ids`). [CHANGELOG.md](CHANGELOG.md), Unreleased, has each.

- P10.7 (in progress 2026-11-19; done up to the owner: the forced-inclusion rehearsal on the test networks waits for P8.4):
  - The runbooks are in [docs/runbooks/](docs/runbooks/README.md), with a table from each alert to the runbook that handles it. Writing them found three things a runbook could not yet do, each built and tested here.
  - **Moving to another chain (protocol change, the owner's decision of 2026-11-19).** Spec 8.7 promised that verifiers check every registry a lab has used, but 6.7 trusted one records registry, so after a move every old COA would have failed `record.issuer`. Now (6.5) a registry is the lab's when its verified metadata lists it and it has recorded a registry link naming the trusted one: a Statement whose hash anyone computes from the two references. Both sides are needed, so a lab can neither claim another's records nor push its own onto another's. 6.7 reads each record where it is and spans the lab's registries for intakes, evidence roots, and batch history; 8.5 replays each registry from its own seals. Core (tests first), pyverify, `coa-verify` (`--rpc <chain>=<url>`; files and replay across linked registries), and the web verifier. Three new vectors (`VALID-linked-registry`, `VALID-linked-intake`, `INVALID-unlinked-registry`); every existing vector unchanged byte for byte; pyverify agrees on all, live and replayed. On the service side, `org:move-chain` ([organizations.ts](packages/db/src/organizations.ts)) switches an organization and queues the two links; the worker runs each past registry as one more pass; a correction of an old COA is recorded beside it on the old registry (7.4 needs that), a withdrawal where the record is; the issuer document lists past registries with their last block, and the admin is shown the call for each. Each registry keeps its own chain of seals: the new one's from its registration (`org:move-chain --from-block`), the old one's going on, so changes made there are sealed too; the runbook's review found that the first version continued the old chain of seals onto the new registry, now fixed. Rehearsed on three local chains with sealing ([scenarios.test.ts](apps/worker/test/scenarios.test.ts), "moving to another chain").
  - **The issuer admin's calls (spec 9.1).** The console prepared only the signer's authorization and the issuer document; it now prepares ending the signer, invalidating it from a time, and handing over the admin role, on every registry each applies to ([admin-calls.tsx](apps/console/src/pages/admin-calls.tsx); `POST /api/v1/settings/admin-calls`, admins only, a fresh second factor, audited, never sending anything). The gap was noted in P10.1 (T21) and in the validation pack's known limitations, now removed.
  - **Re-attestation after a compromise (7.3, S8).** `signer:void-report` lists every action an invalidated key took since, each genuine only when the transaction is one the worker signed and the operation is confirmed in its outbox (10.2: the service's records decide, not the chain); `signer:reattest --yes` redoes the genuine ones in order, status changes included. Rehearsed with a stolen key forging a record beside genuine work: the forgery stays void.
  - **Rotating a signer without touching the database.** `signer:retire` records that the admin has ended or invalidated a signer on a chain, audited, so a new key can be registered; `signer:add-chain` also puts the key on a moved lab's new records chain; the console's end and invalidate calls take the signer's address, so an old key can be named after a rotation.
  - **Forced inclusion (rule R4, T13).** `chain:force` ([force.ts](apps/worker/src/force.ts)) plans the deposit of the worker's oldest waiting operations through Base's portal on Ethereum, batched as the worker would, and with `--send` signs it with the service's own key; the worker confirms the records from the chain once they land. Rehearsed on local chains with the derivation simulated. **[OWNER]** R4 asks for the rehearsal on the test networks: it needs the contract on Base Sepolia and Sepolia (P8.4) and a funded test signer; the checklist is in the runbook.
  - Requirements UR-46 (moving chains) and UR-47 (forced inclusion) added to the validation pack, and the new tests traced under UR-37 and UR-38.
  - The gaps that remain are listed in [docs/runbooks/README.md](docs/runbooks/README.md#gaps-found-while-writing-these): no key onto a chain a lab moved from, no command to reactivate a retired signer, `chain:reconcile` blind to a past registry and to seals recorded after a backup, `chain:force --send` needing the worker stopped where staging runs commands inside it, no `registerIssuer` printer, no re-encryption under a new secrets master key. RB-09's notification times are bracketed for the owner to set.
  - Since closed, after P10.10 (2026-11-19), without the owner: a new key onto a chain the lab moved from (`signer:add-chain`), `signer:reactivate`, `chain:reconcile` reading every registry the lab used and rebuilding seals recorded after a backup, `issuer:register-call` and `issuer:registered`, and `secrets:reseal` for a new master key. What remains is in [TODO.md](TODO.md).

- P10.8 (in progress 2026-11-19; the legal review waits for the owner):
  - The template is [docs/legal/client-terms-template.md](docs/legal/client-terms-template.md): the wording a lab adds to its terms with the producers it tests for, so they are told in advance what becomes public (ISO/IEC 17025 4.2; spec 10.3). A plain-language notice for quotes and submission forms; twelve clauses for the service terms; an acknowledgment line for the sample submission form; nine questions for counsel; and an appendix of what each kind of reader can see, field by field, so counsel can check the wording against the system.
  - It says spec 10.3's three things and what else a client should know before agreeing: the record is permanent; a correction shows the old COA as replaced and a withdrawal as withdrawn, with the reason's category on the chain and its text in the COA's data for link holders; the public record never holds contents, identities, or batch identifiers; names printed on a COA are visible to link holders; the purpose code makes a batch's retests visible; and, optionally, a state program's history across labs.
  - Linked from spec 10.3, the legal plan (a contract row and question 11 for counsel), the validation pack's ISO clause table, and SOP-03.
  - **[OWNER]** The owner's counsel reviews it before any lab is offered it; each lab's counsel then adapts it. P10.8 is ticked when the review's changes are made.

- P10.10 (done 2026-11-19):
  - Every rule the spec cites was re-read from its official or adopted text where one could be read: Texas's 25 TAC Chapter 300 from the Texas Register's adoption of 20 March 2026 (Cornell's copy is the 2020 text and must not be used), California from the regulator's text in effect on 1 October 2026, New York from the Office of Cannabis Management's adopted Part 130, Oregon and Florida from their official rule sites, Massachusetts's Administrative Order 5 from the Commission, Michigan from Cornell's copy, the federal hemp change from the public laws, and the ISO/IEC 17025:2017 clause numbers against the standard's text. No claim was contradicted by its rule; the corrections were in the details and the section numbers.
  - **The `us-tx-hemp` profile had two errors**, fixed: it required the sample's collection date, but §300.301(d)(6) asks for the date the lab received it (a COA drafted from an intake already carries that date); and it accepted a manufacturer or processor where §300.301(d)(2) also names the hemp cultivator, for a COA of the raw plant. Its citations now name each paragraph.
  - **For legal review (spec O6):** the March 2026 rule dropped "with the intent to deceive" from §300.301(e), so altering "the results of a laboratory test" is a violation in itself, and the rule sets no procedure for amending a COA. The profile still offers result corrections, made openly by a new COA naming the one it replaces; the profile's notes and question 12 in the [legal plan](docs/legal/legal-plan.md) ask counsel to confirm.
  - Section numbers corrected: Michigan's two-consecutive-tests rule is R 420.306(2), not R 420.305; Oregon's second-lab confirmation is OAR 333-007-0450(1), not 333-064-0110. Florida's 64-4.311 is a new rule in force since 28 May 2026, and its locked PDF allows reserved-link mode as well as as-is, so "as-is mode only" was too strict. Only HB 362 and HB 369 carry the short title "Texas Regulation of Cannabis Act"; SB 237 adds the same chapter without it. The federal hemp change took effect in part on 12 November 2026 and in full on 11 December 2026 (Public Law 119-37, as delayed by Public Law 119-103).
  - Pending rules to watch, added to [TODO.md](TODO.md): California's DCC-2026-02-R (one lab, one sample), Oregon's amendments from 1 March 2027, Michigan's rule set 2023-25 LR, Massachusetts's rewrite of its testing regulations, and DSHS's promised amendment of Chapter 300.

## Phase 11 — Launch (M, owner in the loop throughout)

- [ ] **P11.1** **[OWNER]** Company name, product name, and production domain (spec section 15). Confirm the protocol is ready to freeze (ground rule 4).
- [ ] **P11.2** **[OWNER]** Admin key ceremony for the first lab: hardware keys, written record, multi-signature wallets on Base and on Ethereum mainnet.
- [ ] **P11.3** **[OWNER approves]** Deploy the contract to Base and to Ethereum mainnet at the same address; verify the source on both; commit the deployment records.
- [ ] **P11.4** Production infrastructure and key-service signing key. **[OWNER]** fund the signer on both chains from a wallet or exchange whose terms allow it (rule R5).
- [ ] **P11.5** Register the issuer on both chains, publish metadata and the `.well-known` file, authorize the signer on both.
- [ ] **P11.6** Shadow period with the first lab: two weeks recording real COAs without printing QR codes, comparing every record.
- [ ] **P11.7** Go-live checklist.

**Done when:** the first production COA verifies from a phone, from the CLI, and from `pyverify`.

## Phase 12 — State mode and transparency (L)

- [x] **P12.1** The regulator's licensed-lab list as a `Statement`, and a verifier trust policy that reads it (14.1). Released as 0.12.0: `licensed-labs` (with a serial `seq`), the `issuer.licensed` check, `coa-verify --regulator`, `regulator` in the verifier's config, `statement_docs` (migration 0017).
- [x] **P12.2** The shared batch-reference authority as a small service with its own key handling and access control for licensed labs. Released as 0.12.1: `pnpm --filter @vcoa/api authority`, minted lab credentials, the regulator's list as the licence, and `httpBatchAuthority` for the lab. Key custody in production (a vault or KMS) is the operator's: the service reads a file or `AUTHORITY_KEYS`.
- [x] **P12.3** The regulator's read-only console, as `coa-verify report` (text, JSON, or one page with no script). Released as 0.12.2. A live console with a login is not built; audit-package requests are not on the chain.
- [x] **P12.4** Transparency reports with their commitment (14.3). Released as 0.12.3: the monthly report and Merkle commitment, `transparency.counted` on the COA page, and `coa-verify transparency` against the chain's logs.
- [x] **P12.5** Brand acknowledgments (14.2). Released as 0.12.4: `brand-ack` Statements, `brand.ack` beside "Match it to your product", `coa-verify --brand`.

---

## State rollout

Texas first. Every other state is a profile (spec 9.9) plus this checklist.

**Per-state checklist.**

1. Pull the current rule text for: COA contents; amendments and retests; retention; QR code or label link; lab licensing and accreditation.
2. Identify the track-and-trace system and which identifier names a batch.
3. Write the profile, with a citation for every setting.
4. Decide the QR mode. Confirm whether the COA file may be altered at all.
5. Check what the state says about confidentiality of results, since batch history discloses counts.
6. Collect ten or more real COAs from the state as test fixtures.
7. Review the profile with an accredited lab in that state.
8. **[OWNER]** Legal review.
9. Ship the profile with its tests.

**Proposed order, and why.** This is a recommendation for the owner to adjust; what is known about each state is in the table in spec 9.9.

| Order | State | Reason |
|---|---|---|
| 1 | Texas | Home market. The hemp rule already requires a QR code that verifies authenticity. A second profile follows if an adult-use program is enacted. |
| 2 | Massachusetts | Lab credibility is a public issue after enforcement and a 2026 shelf audit, and every COA is already uploaded to the state system, so the file check fits immediately |
| 3 | Michigan | Recent lab license revocations. The two-consecutive-pass rule for failed product is exactly what batch history displays. |
| 4 | California | The largest market, with a proposed one-lab-one-sample rule and shelf testing from 2027. Also the strictest on amendments, so its profile exercises the most rules. |
| 5 | New York | A QR code is already mandatory on every retail unit, so consumers are being trained to scan |
| 6 | Florida | Locked PDFs mean as-is mode only. Large vertically integrated operators are potential buyers. |
| 7 | Oregon, Colorado, then others | Mature markets. Oregon's state-run accreditation needs its own lookup handling. Colorado's rules are not yet reviewed. |

The states where the companies the owner named as buyers operate should move up this list once the owner is in conversation with one of them.

## Owner's track

Work that is not code and can run alongside the build.

| When | Task |
|---|---|
| Now | Collect ten or more Texas hemp COA PDFs from product label links, for test fixtures |
| Done 2026-11-12 | The licence question (spec O2): proprietary, all rights reserved ([LICENSE](LICENSE)); publishing any part is deferred to the owner, after the patent question ([docs/legal/legal-plan.md](docs/legal/legal-plan.md)) |
| By Phase 8 | Open a cloud account; choose a domain |
| By Phase 8 | Choose RPC providers after reading their terms. Plan to fund gas from a wallet or exchange whose terms allow it; a Coinbase account is not one, since its policy names marijuana-related businesses. |
| By Phase 8 | Find a design-partner lab: an ISO/IEC 17025 accredited lab testing Texas hemp products. Its feedback is worth more than any feature. |
| By Phase 8 | Have the one-page explainer and the two-lab demo reviewed before showing them to officials |
| By Phase 10 | Engage a lawyer for client terms, verifier wording, and the reading of 25 TAC §300.301(d)(10) |
| By Phase 10 | Commission the independent contract review; buy ASTM D8558-25 |
| By Phase 11 | Company formed; admin keys held by named people |

**What a buyer will ask for.** A lab or an operator evaluating the system will want: the validation pack; the independent review of the contract; the threat model with its tests; proof that a lab can leave and keep its records; and a reference lab. Phases 10 and 11 produce all but the last.

## Risks to watch

| Risk | Effect | Response |
|---|---|---|
| Clients dislike batch history being visible | Labs hesitate to adopt | The owner chose count-and-status, the mildest public form. Lead with labs and brands that want to be seen as clean. State mode removes the objection by making it universal. |
| The chain shows how many records each unnamed batch has, which amounts to a lab's retest rate | A lab may object to that being public | It is the price of a batch history nobody can leave a record out of (spec 6.3). Say so plainly in sales material and client terms; do not let anyone discover it later. |
| A competitor is assumed to do less than it does | Sales claims are wrong | Spec 2.4 is built from public material only. Re-check before any claim is published. |
| The Texas rule is read as satisfied by any QR code | The rule gives no advantage | It still gives no disadvantage. The case rests on what the system proves, and the rule is the opening. |
| Base changes its terms, fees, or licence, or its operator declines the registry's transactions | Cost, principle, or delay | The daily Ethereum seal keeps every record provable without Base. Forced inclusion covers refusal. Spec 8.7 is the way out, and the contract runs unchanged on any EVM chain. |
| Ethereum's proposed storage repricing (EIP-8037) is adopted and Base follows | Gas per record roughly triples | Still under a cent a record at Base's fee floor. Revisit the gas targets in spec 7.6 and the budget in 8.6; the soak test gives the baseline. |
| Payment processors exclude cannabis-related businesses (Stripe names them) | Charging customers for a hosted service is harder than usual | Version 1 has no billing. Choose a processor that accepts cannabis-adjacent software before building any. |
| Intake is recorded late or skipped | Batch history is weaker than claimed | The verifier flags late and missing intake commitments. Procedure and training are part of onboarding a lab. |
| The session date slips past the demo | Missed opening | Phases 0 to 8 are ordered for the demo; evidence and hardening come after |

## Status

| Phase | State |
|---|---|
| 0 Repository and tooling | Done; CI green on Windows and Linux |
| 1 Protocol core | Done |
| 2 Registry contract | Done |
| 3 CLI and walking skeleton | Done; owner checkpoint 1 |
| 4 Service | Done 2026-11-11; the two-worker test passes on CI's PostgreSQL |
| 5 Public verifier | Done 2026-11-11 |
| 6 Lab console | Done 2026-11-11; owner checkpoint 2 deferred, still open |
| 7 Batch history | Done 2026-11-12 |
| 8 Test networks, Ethereum seal, policy demo | In progress: P8.1, P8.6, P8.7, P8.8, and P8.10 done; P8.2 prepared up to the owner; P8.9's soak harness built and tested locally; P8.3, P8.4, P8.5, and P8.9's three-day run need the owner's Azure subscription, domain, RPC providers, and licence decision (O2) |
| 9 Evidence, agent, audit | Done 2026-11-17 (started 2026-11-15 with the owner's agreement, while Phase 8 waits on the owner): S7 passes end to end, and a COA verifies by replay with the records chain never read |
| 10 Hardening | In progress (started 2026-11-17, Phase 8 still waiting on the owner): P10.1 to P10.3, P10.6, and P10.10 done; P10.4, P10.5, P10.7, and P10.8 done up to the owner (the contract's independent review, the Spanish review, the forced-inclusion rehearsal on the test networks, the legal review of the client terms); CI waits on the owner's GitHub billing |
| 11 Launch | Not started |
| 12 State mode and transparency | Not started |
| Cotton traceability prototype (outside the numbered phases; [docs/cotton-traceability.md](docs/cotton-traceability.md)) | C1 to C3 done 2026-12-16, released in v0.10.0 and v0.10.1: one lot gin to mill; every party its own issuer under a lot authority; bale-level proofs at the classing step; the verifier's `/bale` page. Open items are in [TODO.md](TODO.md) |
