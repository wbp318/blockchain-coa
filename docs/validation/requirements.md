# User requirements and their tests

What a lab needs the system to do, each requirement traced to the automated tests that show it does, and to the step of the lab's own qualification run that checks it on the lab's deployment ([qualification.md](qualification.md)). An accredited lab validates software in its reporting path before using it (ISO/IEC 17025:2017, 7.11.2); this is the user requirements specification and traceability matrix for that.

The requirements are drawn from [SPEC.md](../../SPEC.md), which is the source of truth: where the two differ, the spec wins and this file is corrected. Each names the spec sections it comes from.

**How it is kept.** [scripts/check-requirements.ts](../../scripts/check-requirements.ts), part of `pnpm test`, fails if a requirement has no test, if a test named here no longer exists under that title, if a qualification step named here is not one the qualification run has, or if a spec link points nowhere. A test is named by its file and its title as written in the source (for a Python or Solidity test, its function name). Every CI run builds the validation pack ([README.md](README.md)), whose traceability matrix gives each test's result in that run.

**Format.** Each requirement is a level-3 heading `UR-nn Name`, a paragraph stating it, a `Source:` line, an optional `Qualification:` line naming the qualification steps that check it, a `Tests:` list of `- [file](link) › title`, and, where the tests leave part of it unshown, a `Not shown by these tests:` line saying what and where else it is checked. Requirements are never renumbered; one that is withdrawn keeps its number, marked withdrawn.

## Recording

### UR-01 Intake commitment

Each sample is recorded on the chain when it is received, before it has results, with its purpose, so that the lab cannot later hide a sample or change why it was tested.

Source: spec [S1](../../SPEC.md#4-users-and-core-scenarios), [6.2.2](../../SPEC.md#622-intake-record), [9.3](../../SPEC.md#93-anchor-worker)

Qualification: Q3

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › S1 intake and S2 publish: PENDING until recorded, then VALID by link and by file
- [apps/api/test/intakes.test.ts](../../apps/api/test/intakes.test.ts) › builds the record, fixes the batch reference, queues it, and audits it
- [tests/e2e/specs/console-intakes.spec.ts](../../tests/e2e/specs/console-intakes.spec.ts) › record an intake, see it recorded on the chain, find it, and withdraw it
- [packages/contracts/test/CoaRegistry.invariant.t.sol](../../packages/contracts/test/CoaRegistry.invariant.t.sol) › invariant_I1_recordsImmutable

### UR-02 COA record

When a COA is approved, the fingerprints of its PDF and of its data are recorded on the chain under the lab's issuer, in a later block than its intake, and the lab gets a verification link, QR artwork, and a proof bundle.

Source: spec [S2](../../SPEC.md#4-users-and-core-scenarios), [6.2.1](../../SPEC.md#621-coa-record), [6.8](../../SPEC.md#68-verification-link-and-qr-code), [9.3](../../SPEC.md#93-anchor-worker)

Qualification: Q4

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › S1 intake and S2 publish: PENDING until recorded, then VALID by link and by file
- [apps/worker/test/worker.test.ts](../../apps/worker/test/worker.test.ts) › a COA never shares a transaction with its intake, so the intake is recorded first
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › reserve, upload, submit, approve: the record is frozen, hashed, and queued
- [tests/e2e/specs/console-outputs.spec.ts](../../tests/e2e/specs/console-outputs.spec.ts) › an issued COA's outputs: QR artwork, the proof bundle, and the print sheet

### UR-03 Every COA names its intake

A COA names the intake of its sample, or the approver chooses a reason it does not, which is kept in the audit log and shown to readers.

Source: spec [9.1](../../SPEC.md#91-lab-console)

Tests:
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › without an intake the approver must give a reason, which is kept and audited
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › a record that names no intake is a warning

Not shown by these tests: that the verifier page shows a COA has no intake; core's warning is tested, the page's wording is not.

### UR-04 Frozen once approved

A draft can be edited until it is approved. An approved record's data, nonce, and hash never change.

Source: spec [9.1](../../SPEC.md#91-lab-console), [7.5](../../SPEC.md#75-invariants)

Tests:
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › reserve, upload, submit, approve: the record is frozen, hashed, and queued
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › an incomplete draft is kept, with findings, and cannot be submitted until complete
- [packages/contracts/test/CoaRegistry.invariant.t.sol](../../packages/contracts/test/CoaRegistry.invariant.t.sol) › invariant_I1_recordsImmutable

Not shown by these tests: that the database itself refuses a change to an approved record; the API's refusal (409) is tested.

### UR-05 Profile checks

A draft is checked against the lab's jurisdiction profile. Errors stop it being approved; warnings are shown; each finding is tied to its field.

Source: spec [9.9](../../SPEC.md#99-jurisdiction-profiles), [9.1](../../SPEC.md#91-lab-console)

Tests:
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › us-tx-hemp: the profile's requirements are errors, with citations
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › no tracking ID: a warning that readers will see no batch history (plan P7.3)
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › an incomplete draft is kept, with findings, and cannot be submitted until complete
- [packages/core/test/profiles.test.ts](../../packages/core/test/profiles.test.ts) › a compliance, retest, or regulatory COA states pass or fail; a research report need not
- [tests/e2e/specs/console-a11y.spec.ts](../../tests/e2e/specs/console-a11y.spec.ts) › the editor's errors are tied to their fields, and a session that ends keeps the page

### UR-06 The file as uploaded

The PDF is hashed in the browser and again on the server, and the two must agree. A stamped PDF carries its QR code before it is approved; a locked or digitally signed PDF is refused for stamping, with what to do instead.

Source: spec [9.1](../../SPEC.md#91-lab-console), [6.8](../../SPEC.md#68-verification-link-and-qr-code)

Tests:
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › the hash computed before upload must match; the file must be a PDF; nothing is kept otherwise
- [apps/api/test/stamped.test.ts](../../apps/api/test/stamped.test.ts) › the stored file carries the COA's link; its hash is recorded, the original's kept
- [apps/api/test/stamped.test.ts](../../apps/api/test/stamped.test.ts) › a locked or signed PDF is refused in plain words; an unknown stamp is a bad request
- [tests/e2e/specs/console-coas.spec.ts](../../tests/e2e/specs/console-coas.spec.ts) › stamped: the service adds a QR code page; the stamped file is the one on record

Not shown by these tests: the hash the browser computes; the API test supplies it, and the console's end-to-end test shows only the fingerprint.

### UR-07 Nothing approved is lost

Every change to be recorded is written in the same database transaction as its audit entry. Recording is retried safely, never twice; one failed record does not hold up the others; a recorded block is followed until it is final.

Source: spec [9.3](../../SPEC.md#93-anchor-worker), [11](../../SPEC.md#11-non-functional-requirements)

Tests:
- [apps/api/test/intakes.test.ts](../../apps/api/test/intakes.test.ts) › a failure after the batch and intake are written rolls all of it back
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › the worker killed mid-batch and restarted: nothing lost, nothing recorded twice
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › one bad operation in a batch fails alone; the COAs around it are recorded
- [apps/worker/test/worker.test.ts](../../apps/worker/test/worker.test.ts) › waits for the batch window, sends one transaction, confirms, then finalizes

### UR-08 Recording time

95% of approvals reach the chain within 60 seconds under normal chain conditions, and the operator is warned when they do not.

Source: spec [9.3](../../SPEC.md#93-anchor-worker), [11](../../SPEC.md#11-non-functional-requirements)

Qualification: Q4

Tests:
- [apps/worker/test/monitor.test.ts](../../apps/worker/test/monitor.test.ts) › latency over the last hour against the target: 95% within 60 seconds
- [tools/soak/test/local.test.ts](../../tools/soak/test/local.test.ts) › a short run: every record on the chain, intakes first, and the fees all accounted for
- [tools/soak/test/report.test.ts](../../tools/soak/test/report.test.ts) › times to the chain, the target, fees with the layer-1 fee, and the balance check

Not shown by these tests: 95% within 60 seconds on a real network. The monitor computes the measure and the local soak test records every time; the qualification run times one record on the lab's deployment, and the three-day soak run (plan P8.9) measures it on a test network.

### UR-09 Capacity

An organization can record 10,000 records a day, and an evidence batch of 10,000 leaves closes within 30 seconds.

Source: spec [11](../../SPEC.md#11-non-functional-requirements)

Tests:
- [tools/soak/test/local.test.ts](../../tools/soak/test/local.test.ts) › a short run: every record on the chain, intakes first, and the fees all accounted for
- [apps/worker/test/evidence-scale.test.ts](../../apps/worker/test/evidence-scale.test.ts) › a batch of ${LEAVES.toLocaleString("en-US")} leaves closes within its budget, and every proof verifies

Not shown by these tests: a full day of 10,000 records; the local soak test runs at that rate for a short time. The three-day soak run (plan P8.9) is the measurement.

## Corrections and withdrawals

### UR-10 Correction

A corrected COA names the one it replaces and gives a reason, with an authorization where the lab's profile requires one. The old COA then verifies as superseded and leads the reader to the new one.

Source: spec [S5](../../SPEC.md#4-users-and-core-scenarios), [6.2.4](../../SPEC.md#624-supersession), [9.1](../../SPEC.md#91-lab-console)

Qualification: Q8

Tests:
- [tests/e2e/specs/console-corrections.spec.ts](../../tests/e2e/specs/console-corrections.spec.ts) › correct a COA: a new draft from it, approved, and the old one shown as replaced
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › a corrected reissue: prefilled draft, revision + 1, supersedes on-chain, old COA superseded
- [apps/api/test/threats.test.ts](../../apps/api/test/threats.test.ts) › a correction needs a reason: without one, no superseding draft is made
- [packages/core/test/profiles.test.ts](../../packages/core/test/profiles.test.ts) › always: authorization required for any supersession

Not shown by these tests: an authorization required by a profile, end to end; no shipped profile requires one, and the rule is tested in core.

### UR-11 Withdrawal

A COA withdrawn with a reason verifies as withdrawn from then on, and the reason is shown.

Source: spec [S6](../../SPEC.md#4-users-and-core-scenarios), [9.1](../../SPEC.md#91-lab-console)

Qualification: Q9

Tests:
- [tests/e2e/specs/console-corrections.spec.ts](../../tests/e2e/specs/console-corrections.spec.ts) › withdraw a COA, with its reason, and the verifier says so
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › S6 withdrawal: a revoked COA verifies as revoked
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › revoking an issued COA: notice, outbox row, and the bundle carries the notice
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › revoked, with the notice checked against the on-chain reason hash

Not shown by these tests: the withdrawal reason on the verifier page.

### UR-12 Intake revocation

An intake entered in error is revoked on the chain with a reason, and still counts, shown as revoked, in its batch's history.

Source: spec [6.2.2](../../SPEC.md#622-intake-record), [9.1](../../SPEC.md#91-lab-console)

Tests:
- [apps/api/test/intakes.test.ts](../../apps/api/test/intakes.test.ts) › an approver revokes with a reason: notice, outbox row, audit; once only
- [tests/e2e/specs/console-intakes.spec.ts](../../tests/e2e/specs/console-intakes.spec.ts) › record an intake, see it recorded on the chain, find it, and withdraw it
- [apps/worker/test/worker.test.ts](../../apps/worker/test/worker.test.ts) › a revocation waits for its record, then is sent alone
- [apps/verifier/test/pages.test.tsx](../../apps/verifier/test/pages.test.tsx) › batch history: each record's purpose and fate, void ones dated, a lost key's warning

Not shown by these tests: a revoked intake read back from the chain into a batch history; the page test uses a history built by hand.

### UR-13 Unpublishing

A lab can stop serving a COA's file and bundle. The public endpoint then answers that it is gone, and the record on the chain remains.

Source: spec [9.8](../../SPEC.md#98-storage-and-retention), [9.2](../../SPEC.md#92-api)

Tests:
- [apps/api/test/public.test.ts](../../apps/api/test/public.test.ts) › an unpublished COA is 410 by every route; unpublishing needs an approver, a fresh factor, and is audited
- [tests/e2e/specs/console-corrections.spec.ts](../../tests/e2e/specs/console-corrections.spec.ts) › unpublish a COA: the service stops serving it, and its link says so

Not shown by these tests: that an unpublished COA still verifies from the chain.

## Public verification

### UR-14 Verify from a QR code

Anyone holding the link sees, with no account: the verdict in words, colour, and icon; the lab and when the record was made; the product, batch, and tracking id to compare with the label; the results; the batch history; the document; what a verification does not prove; and the technical details.

Source: spec [S3](../../SPEC.md#4-users-and-core-scenarios), [9.4](../../SPEC.md#94-public-verifier), [3.3](../../SPEC.md#33-what-a-successful-verification-proves-and-what-it-does-not)

Qualification: Q2, Q5

Tests:
- [tests/e2e/specs/verifier.spec.ts](../../tests/e2e/specs/verifier.spec.ts) › a link: ${name}
- [apps/verifier/test/pages.test.tsx](../../apps/verifier/test/pages.test.tsx) › ${v.name}: the verdict in words, the limits, and the technical details
- [apps/verifier/test/pages.test.tsx](../../apps/verifier/test/pages.test.tsx) › a valid COA: who, the product to match, results, batch history
- [tests/e2e/specs/verifier.spec.ts](../../tests/e2e/specs/verifier.spec.ts) › the document: the PDF is drawn, and only after the reader asks

Not shown by these tests: the verdict's colour and icon, and the lab's name and record time, as rendered; the qualification run shows them on the lab's deployment.

### UR-15 Verify a file

A COA file dropped into the verifier is hashed in the browser, never uploaded, and found on the chain or not.

Source: spec [S4](../../SPEC.md#4-users-and-core-scenarios), [9.4](../../SPEC.md#94-public-verifier)

Qualification: Q6

Tests:
- [tests/e2e/specs/verifier.spec.ts](../../tests/e2e/specs/verifier.spec.ts) › the recorded file is VALID, and is never sent anywhere
- [tests/e2e/specs/verifier.spec.ts](../../tests/e2e/specs/verifier.spec.ts) › a file no lab recorded is NOT_FOUND
- [apps/verifier/test/verify.test.ts](../../apps/verifier/test/verify.test.ts) › is never uploaded: no request carries a body, and only its hash's lookups leave

### UR-16 Forgeries are detected

A fabricated COA, an altered file, an altered record, or a record another issuer made does not verify as the lab's.

Source: spec [G1](../../SPEC.md#31-goals), [6.7](../../SPEC.md#67-verification-algorithm), [10.1](../../SPEC.md#101-threat-model)

Qualification: Q6

Tests:
- [tests/e2e/specs/verifier.spec.ts](../../tests/e2e/specs/verifier.spec.ts) › a file no lab recorded is NOT_FOUND
- [packages/core/test/threats.test.ts](../../packages/core/test/threats.test.ts) › T19: a file another issuer recorded as its own is not found under the lab
- [packages/core/test/threats.test.ts](../../packages/core/test/threats.test.ts) › a change to a number, an array, or an object of the record breaks it, not only to text
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › a record issued under another issuer than the trusted one

### UR-17 Recording in progress

Between approval and recording, the verifier says the record is being recorded, never that it is valid.

Source: spec [9.2](../../SPEC.md#92-api), [6.7](../../SPEC.md#67-verification-algorithm)

Qualification: Q4

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › S1 intake and S2 publish: PENDING until recorded, then VALID by link and by file
- [tests/e2e/specs/verifier.spec.ts](../../tests/e2e/specs/verifier.spec.ts) › a link: ${name}
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › link mode, no anchor, issued in the last 24 hours, not yet on-chain
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › not when the bundle claims an anchor, or the COA is older than 24 hours

### UR-18 Independent of the lab's servers

A saved proof bundle verifies against the chain without the lab's server, batch history included. `coa-verify` verifies a COA from a terminal. A COA verifies from the lab's Ethereum seals alone, with no access to the chain it was recorded on.

Source: spec [G5](../../SPEC.md#31-goals), [9.4](../../SPEC.md#94-public-verifier), [9.5](../../SPEC.md#95-cli-and-audit-package), [8.5](../../SPEC.md#85-the-ethereum-seal-normative)

Qualification: Q5

Tests:
- [tests/e2e/specs/verifier.spec.ts](../../tests/e2e/specs/verifier.spec.ts) › a batch's history from the chain alone, with the lab's server off
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › T6: a COA holder lists the whole batch from the chain alone, and the counts match
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › replay (plan P9.7): a COA verifies from the seals alone, the records chain never read
- [packages/cli/test/cli.test.ts](../../packages/cli/test/cli.test.ts) › a bundle, pinned issuer: VALID, with each check printed

### UR-19 Chain reads that agree

The verifier reads the chain from at least two independent endpoints, which must agree. An endpoint a visitor adds can make a check fail, never pass.

Source: spec [9.4](../../SPEC.md#94-public-verifier)

Qualification: Q5

Tests:
- [packages/chain/test/reader.test.ts](../../packages/chain/test/reader.test.ts) › disagreement is an error, never an answer
- [packages/chain/test/reader.test.ts](../../packages/chain/test/reader.test.ts) › requires two endpoints unless a single one is allowed
- [apps/verifier/test/config.test.ts](../../apps/verifier/test/config.test.ts) › are added to every chain's configured ones, never in their place
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › the chain cannot be read

Not shown by these tests: a browser run with endpoints that disagree; the reader's refusal is tested below it.

### UR-20 Batch history

The verifier shows how many samples and COAs the lab recorded for the batch, with revoked and void records marked. A missing or invalid batch proof is a warning, never left out silently.

Source: spec [9.4](../../SPEC.md#94-public-verifier), [6.3](../../SPEC.md#63-batch-reference), [6.7](../../SPEC.md#67-verification-algorithm)

Qualification: Q5

Tests:
- [tests/e2e/specs/verifier.spec.ts](../../tests/e2e/specs/verifier.spec.ts) › a batch's history from the chain alone, with the lab's server off
- [apps/verifier/test/pages.test.tsx](../../apps/verifier/test/pages.test.tsx) › batch history: each record's purpose and fate, void ones dated, a lost key's warning
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › a missing proof fails the check and is never hidden; the verdict stands
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › a void record stays in the history, marked with the time its key was invalidated from

### UR-21 A safe verifier page

The verifier has a strict Content Security Policy and Subresource Integrity on every asset; it shows a COA's text as text only, opens PDFs with scripting disabled, sets no cookies, loads no analytics, and is not indexed.

Source: spec [9.4](../../SPEC.md#94-public-verifier)

Qualification: Q7

Tests:
- [apps/verifier/test/headers.test.ts](../../apps/verifier/test/headers.test.ts) › no plugins, frames, forms, or base; scripts only the page's own; no framing of it
- [apps/verifier/test/build.test.ts](../../apps/verifier/test/build.test.ts) › BLS and the PDF viewer are separate chunks, loaded only when needed
- [apps/verifier/test/pages.test.tsx](../../apps/verifier/test/pages.test.tsx) › text from the COA is rendered as text, never as markup
- [apps/gateway/test/gateway.test.ts](../../apps/gateway/test/gateway.test.ts) › the verifier's pages, with a CSP that allows only this origin and the RPC endpoints

Not shown by these tests: that no cookie is set (the qualification run checks it); PDF scripting is off by the viewer's build options, tested only as the sandbox being absent from the build.

### UR-22 Verifier speed

A verdict is visible within 2.5 seconds at the 75th percentile on a mid-range phone on 4G. The verifier's size and time to a verdict are measured on every build, which fails when they exceed their budgets.

Source: spec [9.4](../../SPEC.md#94-public-verifier), [11](../../SPEC.md#11-non-functional-requirements), [13](../../SPEC.md#13-testing-and-validation)

Tests:
- [tests/e2e/specs/budget.spec.ts](../../tests/e2e/specs/budget.spec.ts) › time to verdict on a slow phone over 4G
- [apps/verifier/test/build.test.ts](../../apps/verifier/test/build.test.ts) › BLS and the PDF viewer are separate chunks, loaded only when needed
- [apps/verifier/test/verify.test.ts](../../apps/verifier/test/verify.test.ts) › the verdict is reported before the extended checks finish

Not shown by these tests: the 75th percentile on a real phone; the budget test takes the best of up to three emulated cold loads on a throttled 4G profile.

### UR-23 Accessible, in English and Spanish

Both web applications meet WCAG 2.2 AA. The verifier is in English and Spanish.

Source: spec [9.1](../../SPEC.md#91-lab-console), [9.4](../../SPEC.md#94-public-verifier)

Tests:
- [tests/e2e/specs/verifier-a11y.spec.ts](../../tests/e2e/specs/verifier-a11y.spec.ts) › every page in ${lang}: its own title and first-level heading, the language marked, and axe clean
- [tests/e2e/specs/console-a11y.spec.ts](../../tests/e2e/specs/console-a11y.spec.ts) › every page: axe clean in dark mode, and nothing scrolls sideways at 320 pixels
- [tests/e2e/specs/verifier-a11y.spec.ts](../../tests/e2e/specs/verifier-a11y.spec.ts) › the whole check with a keyboard alone: focus visible at every stop and never lost
- [apps/verifier/test/spanish-review.test.ts](../../apps/verifier/test/spanish-review.test.ts) › every string has a Spanish translation, and none is left in English by mistake

Not shown by these tests: conformance a person must judge: a screen reader pass is still to be done ([docs/accessibility.md](../accessibility.md)), and the Spanish text waits for a fluent speaker's review ([docs/spanish-review.md](../spanish-review.md)).

### UR-24 A reproducible verifier

The verifier builds to the same bytes on every machine, and its hash is published with each release, so a deployed verifier can be checked against the release.

Source: spec [9.4](../../SPEC.md#94-public-verifier)

Qualification: Q7

Tests:
- [apps/verifier/test/build.test.ts](../../apps/verifier/test/build.test.ts) › the build is reproducible: two builds, one hash

Not shown by these tests: Windows and Linux building the same bytes, which is CI's reproducible-build job, not a test file; or that a release's notes carry the hash, which is the release procedure.

### UR-25 Command-line verification

`coa-verify` gives the verdict and every check's outcome, in text or JSON, with the exit codes in spec 9.5.

Source: spec [9.5](../../SPEC.md#95-cli-and-audit-package)

Tests:
- [packages/cli/test/cli.test.ts](../../packages/cli/test/cli.test.ts) › a bundle, pinned issuer: VALID, with each check printed
- [packages/cli/test/cli.test.ts](../../packages/cli/test/cli.test.ts) › --json prints the whole result
- [packages/cli/test/cli.test.ts](../../packages/cli/test/cli.test.ts) › the exit codes are the spec's
- [packages/cli/test/cli.test.ts](../../packages/cli/test/cli.test.ts) › superseded and revoked give their own exit codes

### UR-26 A second implementation

A verifier written separately from the published protocol, in another language, reaches the same verdict as the system's own on every test vector.

Source: spec [13](../../SPEC.md#13-testing-and-validation), [11](../../SPEC.md#11-non-functional-requirements)

Tests:
- [tools/pyverify/tests/test_vectors.py](../../tools/pyverify/tests/test_vectors.py) › test_every_scenario
- [tools/pyverify/tests/test_cli.py](../../tools/pyverify/tests/test_cli.py) › test_every_scenario_exits_with_its_verdict
- [tools/pyverify/tests/test_replay.py](../../tools/pyverify/tests/test_replay.py) › test_every_scenario_reaches_the_same_result_through_seals

## Access

### UR-27 Roles

Each role can do only what spec 9.1 gives it, enforced by the API, and the console offers each user only what they may do.

Source: spec [9.1](../../SPEC.md#91-lab-console)

Tests:
- [apps/api/test/auth.test.ts](../../apps/api/test/auth.test.ts) › only an admin creates users, and only with a fresh second factor
- [apps/api/test/intakes.test.ts](../../apps/api/test/intakes.test.ts) › an auditor cannot create an intake
- [apps/console/test/roles.test.ts](../../apps/console/test/roles.test.ts) › navigation by role
- [tests/e2e/specs/console-corrections.spec.ts](../../tests/e2e/specs/console-corrections.spec.ts) › a publisher alone is not offered correction or withdrawal

Not shown by these tests: every route against every role; roles are enforced and tested route by route.

### UR-28 Second factor

Signing in needs a second factor. Approving, correcting, withdrawing, and changing settings need one confirmed in the last five minutes.

Source: spec [9.1](../../SPEC.md#91-lab-console)

Qualification: Q1

Tests:
- [apps/api/test/auth.test.ts](../../apps/api/test/auth.test.ts) › until the second factor, only the second-factor routes work
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › needs the approver role and a fresh second factor
- [tests/e2e/specs/console-corrections.spec.ts](../../tests/e2e/specs/console-corrections.spec.ts) › correct a COA: a new draft from it, approved, and the old one shown as replaced
- [apps/api/test/organization.test.ts](../../apps/api/test/organization.test.ts) › administrators only, with a fresh code
- [apps/api/test/auth.test.ts](../../apps/api/test/auth.test.ts) › the TOTP secret is kept in the secret store; the database holds only its reference

Not shown by these tests: a stale second factor refused on correction and withdrawal at the API; the browser tests show the console asking for a fresh one.

### UR-29 Sign-in limits

Failed sign-ins are limited per account, per address, and per user's codes, and a refusal never shows which accounts exist.

Source: spec [9.1](../../SPEC.md#91-lab-console)

Tests:
- [apps/api/test/hardening.test.ts](../../apps/api/test/hardening.test.ts) › ten wrong passwords lock the account for the window, even against the right one
- [apps/api/test/hardening.test.ts](../../apps/api/test/hardening.test.ts) › one address trying many accounts is stopped, whatever it writes in X-Forwarded-For
- [apps/api/test/hardening.test.ts](../../apps/api/test/hardening.test.ts) › five wrong second-factor codes stop the user's attempts for the window
- [apps/api/test/auth.test.ts](../../apps/api/test/auth.test.ts) › a wrong password, unknown user, or unknown organization gives the same 401

### UR-30 API keys

A key is shown once, stored only as a hash, limited to its scopes, and can be revoked. A key approves a COA only when the lab has turned automatic publishing on, and never corrects or withdraws one.

Source: spec [9.2](../../SPEC.md#92-api), [9.1](../../SPEC.md#91-lab-console)

Tests:
- [apps/api/test/auth.test.ts](../../apps/api/test/auth.test.ts) › an API key is shown once, works with its scopes, never as admin, and can be revoked
- [apps/api/test/admin.test.ts](../../apps/api/test/admin.test.ts) › listed without their secret; a revoked key shows when
- [apps/api/test/coas.test.ts](../../apps/api/test/coas.test.ts) › an API key approves only when the organization enables automatic publishing
- [tests/e2e/specs/console-settings.spec.ts](../../tests/e2e/specs/console-settings.spec.ts) › an API key, shown once, works for a LIMS until it is revoked

Not shown by these tests: that a key is stored only as a hash (the list never shows the secret), or that a key cannot correct or withdraw a COA.

### UR-31 Each lab's data is its own

Nothing of one lab's can be read or reached by another lab's staff or keys, enforced by the database as well as by the application.

Source: spec [5.1](../../SPEC.md#51-organizations-and-deployment), [9.7](../../SPEC.md#97-data-model)

Tests:
- [apps/api/test/threats.test.ts](../../apps/api/test/threats.test.ts) › nothing of one lab's appears anywhere another lab's staff can read, nor can they reach it by id
- [packages/db/test/database.test.ts](../../packages/db/test/database.test.ts) › an organization sees only its own rows, and cannot write another's
- [packages/db/test/database.test.ts](../../packages/db/test/database.test.ts) › every table with org_id, now or added later, has row-level security and the org policy
- [packages/db/test/database.test.ts](../../packages/db/test/database.test.ts) › without an organization, the app role sees nothing

Not shown by these tests: another lab's API key refused in a shared database; the cross-lab tests sign in as staff.

## Audit trail and evidence

### UR-32 Audit trail

Every sign-in, create, edit, submit, approval, correction, withdrawal, export, settings change, and use of a key is logged with who did it and when. No entry can be changed or deleted.

Source: spec [9.7](../../SPEC.md#97-data-model)

Qualification: Q11

Tests:
- [apps/api/test/audit.test.ts](../../apps/api/test/audit.test.ts) › every mutating route, called successfully, appends to the audit log
- [apps/api/test/audit.test.ts](../../apps/api/test/audit.test.ts) › a failed sign-in is recorded
- [apps/api/test/intakes.test.ts](../../apps/api/test/intakes.test.ts) › an API key with intake:write can create one, and is recorded as the actor
- [packages/db/test/database.test.ts](../../packages/db/test/database.test.ts) › the audit log is append-only, for the app role and for the owner

Not shown by these tests: the who and when of each kind of action; every mutating route is shown to append an entry.

### UR-33 A tamper-evident log

Each audit entry is chained by hash to the one before it, the console shows whether the chain is intact, and an hourly checkpoint commits it on the chain, so a change is evident to an outside party as well as to the lab.

Source: spec [9.7](../../SPEC.md#97-data-model), [9.3](../../SPEC.md#93-anchor-worker)

Qualification: Q11

Tests:
- [apps/api/test/audit.test.ts](../../apps/api/test/audit.test.ts) › changing, removing, or reordering an entry is detected
- [tests/e2e/specs/console-audit.spec.ts](../../tests/e2e/specs/console-audit.spec.ts) › an auditor reads, filters, and exports the audit log; exports are recorded
- [apps/worker/test/evidence.test.ts](../../apps/worker/test/evidence.test.ts) › the hourly checkpoint: its proof verifies on-chain, and so does the log up to its head
- [apps/worker/test/checkpoint.test.ts](../../apps/worker/test/checkpoint.test.ts) › a rewritten entry breaks the chain, and a rebuilt chain no longer ends at the checkpoint

Not shown by these tests: the console's message for a broken chain; the browser test shows an intact one.

### UR-34 Audit packages

An auditor exports a package for a COA, a sample, or a range of dates, and `coa-verify audit` checks all of it against the chain. The export is itself logged.

Source: spec [S7](../../SPEC.md#4-users-and-core-scenarios), [9.5](../../SPEC.md#95-cli-and-audit-package)

Qualification: Q10

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › an auditor's package: bundles, raw-data evidence, and the audit log check against the chain; a changed raw file is named
- [apps/api/test/audit-packages.test.ts](../../apps/api/test/audit-packages.test.ts) › a COA's: its bundle and PDF, its intake, its evidence, and the log to its checkpoint
- [apps/api/test/audit-packages.test.ts](../../apps/api/test/audit-packages.test.ts) › by lab sample and by date range
- [packages/cli/test/cli.test.ts](../../packages/cli/test/cli.test.ts) › a changed package is INVALID, a broken zip is ERROR, and no package is a usage error

### UR-35 Raw-data evidence

The lab agent fingerprints each instrument run without uploading its files, the fingerprints are recorded on the chain in batches, and re-hashing the lab's data finds any changed, missing, or added file at its run.

Source: spec [6.4](../../SPEC.md#64-evidence-batches), [9.6](../../SPEC.md#96-lab-agent)

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › an auditor's package: bundles, raw-data evidence, and the audit log check against the chain; a changed raw file is named
- [apps/agent/test/notarize.test.ts](../../apps/agent/test/notarize.test.ts) › a run still for the settle time becomes an evidence leaf; a run still changing waits
- [apps/agent/test/notarize.test.ts](../../apps/agent/test/notarize.test.ts) › lab sample IDs in a run's file paths go in its leaf, and the console finds it by sample
- [apps/worker/test/evidence.test.ts](../../apps/worker/test/evidence.test.ts) › one batch an interval: its root on-chain as an evidence root, and every proof verifies
- [packages/cli/test/rehash.test.ts](../../packages/cli/test/rehash.test.ts) › a changed byte in any file, at the same size
- [packages/cli/test/rehash.test.ts](../../packages/cli/test/rehash.test.ts) › any file deleted, or renamed
- [packages/cli/test/rehash.test.ts](../../packages/cli/test/rehash.test.ts) › a file added to a run later is named as not in the evidence, without failing the run

### UR-36 Evidence linked to a COA

A COA links only the lab's own evidence, each of the kind the link states and once. A link to evidence not yet on the chain is a warning.

Source: spec [9.1](../../SPEC.md#91-lab-console)

Tests:
- [apps/api/test/evidence-links.test.ts](../../apps/api/test/evidence-links.test.ts) › each linked leaf must be the lab's, of its kind, once; one not on-chain is a warning
- [apps/api/test/evidence-links.test.ts](../../apps/api/test/evidence-links.test.ts) › approval freezes the links into the record, and the leaf names the COA
- [tests/e2e/specs/console-evidence.spec.ts](../../tests/e2e/specs/console-evidence.spec.ts) › linking evidence to a COA, and the evidence pages

## Keys and operation

### UR-37 A compromised key

The lab's admin can invalidate the signing key from a chosen time. What it recorded from then on verifies as void, and the genuine records, re-attested with a new key, keep their original times.

Source: spec [S8](../../SPEC.md#4-users-and-core-scenarios), [7.3](../../SPEC.md#73-signers-void-actions-and-re-attestation)

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › S8 key compromise: records after the invalidation are void until a new key re-attests them
- [packages/contracts/test/CoaRegistry.t.sol](../../packages/contracts/test/CoaRegistry.t.sol) › test_invalidateSigner_rules
- [packages/contracts/test/CoaRegistry.t.sol](../../packages/contracts/test/CoaRegistry.t.sol) › test_rule3_identicalVoid_reattests_keepingOriginalTime
- [packages/core/test/verify.test.ts](../../packages/core/test/verify.test.ts) › re-attested by a new signer, it is VALID again with its original time
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › T9: the void report tells the genuine actions from a forgery; only the genuine are redone, in order
- [apps/api/test/admin-calls.test.ts](../../apps/api/test/admin-calls.test.ts) › invalidating the signer from a time: one call on the records chain and one on the seal chain
- [apps/worker/test/signers.test.ts](../../apps/worker/test/signers.test.ts) › invalidated: recorded with its time, and never again

### UR-38 The lab owns its identity

The lab's admin wallet controls its issuer and the service never holds that key: the console prepares the admin's transactions for the admin to make. A 2-of-3 wallet works as the admin, one stolen key authorizing nothing.

Source: spec [5.1](../../SPEC.md#51-organizations-and-deployment), [10.2](../../SPEC.md#102-keys)

Tests:
- [tests/e2e/specs/console-lab.spec.ts](../../tests/e2e/specs/console-lab.spec.ts) › the signer is authorized; new details are prepared, sent from the admin's wallet, and confirmed
- [apps/api/test/public.test.ts](../../apps/api/test/public.test.ts) › the service's signer: its address, whether the chain has authorized it, and the call
- [packages/contracts/test/CoaRegistry.multisig.t.sol](../../packages/contracts/test/CoaRegistry.multisig.t.sol) › test_T10_oneStolenKeyAuthorizesNothing
- [packages/contracts/test/CoaRegistry.multisig.t.sol](../../packages/contracts/test/CoaRegistry.multisig.t.sol) › test_T11_oneKeyLost_theOtherTwoManageSigners
- [tests/e2e/specs/console-lab.spec.ts](../../tests/e2e/specs/console-lab.spec.ts) › the admin's calls for when the signer must stop are prepared for the admin's wallet, never sent
- [apps/api/test/admin-calls.test.ts](../../apps/api/test/admin-calls.test.ts) › ending the signer normally, and handing over the admin role

Not shown by these tests: that the service never holds the admin key, which is a matter of design: nothing in the code accepts one.

### UR-39 Batch reference keys

The key behind batch references can be backed up encrypted, rotated, and declared lost, without stopping recording or unlinking existing batches.

Source: spec [10.2](../../SPEC.md#102-keys), [6.3](../../SPEC.md#63-batch-reference)

Tests:
- [apps/api/test/vrf-keys.test.ts](../../apps/api/test/vrf-keys.test.ts) › an administrator with a fresh second factor downloads one; it is audited
- [apps/api/test/vrf-rotation.test.ts](../../apps/api/test/vrf-rotation.test.ts) › the new key waits while the old one signs; once the document is active, it signs
- [apps/api/test/vrf-rotation.test.ts](../../apps/api/test/vrf-rotation.test.ts) › the key in use: a replacement signs at once, and the document says lost
- [tests/e2e/specs/console-lab.spec.ts](../../tests/e2e/specs/console-lab.spec.ts) › the administrator replaces the batch reference key; earlier COAs still prove their batch

### UR-40 Monitoring

The operator is alerted to a low gas balance, delayed or failed records, changes on the chain the service did not make, unusual volume, disagreeing chain endpoints, and a record waiting too long for its seal.

Source: spec [9.3](../../SPEC.md#93-anchor-worker)

Tests:
- [apps/worker/test/worker.test.ts](../../apps/worker/test/worker.test.ts) › a low balance raises one alert a day
- [apps/worker/test/monitor.test.ts](../../apps/worker/test/monitor.test.ts) › queue depth is measured; an operation waiting 15 minutes is a stalled queue
- [apps/worker/test/worker.test.ts](../../apps/worker/test/worker.test.ts) › an operation the registry refuses fails alone; the rest of the batch is recorded
- [apps/worker/test/worker.test.ts](../../apps/worker/test/worker.test.ts) › registry changes the service did not make are alerts; its own records are not
- [apps/worker/test/monitor.test.ts](../../apps/worker/test/monitor.test.ts) › sixty records in an hour from a lab that makes one an hour: an alert, once a day
- [apps/worker/test/monitor.test.ts](../../apps/worker/test/monitor.test.ts) › the worker alerts every organization on a chain whose endpoints disagree
- [apps/worker/test/monitor.test.ts](../../apps/worker/test/monitor.test.ts) › a record not in a recorded seal after 48 hours is critical; a seal clears it

### UR-41 Backup and restore

After a database restore, a tool compares every record with the chain, reports any difference, and repairs what the chain shows.

Source: spec [9.8](../../SPEC.md#98-storage-and-retention), [11](../../SPEC.md#11-non-functional-requirements)

Tests:
- [apps/worker/test/restore.test.ts](../../apps/worker/test/restore.test.ts) › a restored database is rebuilt from the registry; nothing is recorded twice
- [packages/db/test/database.test.ts](../../packages/db/test/database.test.ts) › dump() is a backup: a database opened from it has what it had then, and nothing after

Not shown by these tests: the worker's `chain:reconcile` command itself; the tests call its function.

### UR-42 Retention

Files and bundles are kept for 7 years by default, in storage that cannot be overwritten in production, and an organization can only lengthen the period.

Source: spec [9.8](../../SPEC.md#98-storage-and-retention)

Tests:
- [tools/infra/test/main.test.ts](../../tools/infra/test/main.test.ts) › storage: nothing public, no shared keys, TLS 1.2; versioned, every version locked
- [apps/api/test/organization.test.ts](../../apps/api/test/organization.test.ts) › read by anyone signed in; changed by an administrator, and audited
- [apps/api/test/organization.test.ts](../../apps/api/test/organization.test.ts) › refused: shorter retention, an unknown profile, a colour that is not #rrggbb

Not shown by these tests: the 7-year lock in production storage; the staging template locks every version, and the organization's period is tested as a setting.

### UR-43 Confidentiality

The chain holds only hashes and keyed batch references: no content, no client's identity, and nothing that names a real batch.

Source: spec [10.3](../../SPEC.md#103-privacy-and-disclosure), [6.3](../../SPEC.md#63-batch-reference)

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › T15: a tag number alone finds nothing, and the chain never holds the tag
- [packages/core/test/threats.test.ts](../../packages/core/test/threats.test.ts) › two identical records hash apart, and a record guessed in every field but its nonce is not found

Not shown by these tests: the absence of every party's name from the chain; the tests check the tracking ID, sample ID, and product name.

### UR-44 A well-behaved API

A write repeated with the same idempotency key acts once. Errors follow RFC 9457. Bodies are limited in size, and every answer carries the security headers in spec 9.2 and is never cached.

Source: spec [9.2](../../SPEC.md#92-api)

Tests:
- [apps/api/test/idempotency.test.ts](../../apps/api/test/idempotency.test.ts) › a repeat with the same key gets the first answer and acts once
- [apps/api/test/idempotency.test.ts](../../apps/api/test/idempotency.test.ts) › every error is application/problem+json with a request id the logs can find
- [apps/api/test/hardening.test.ts](../../apps/api/test/hardening.test.ts) › 1 MiB for ordinary routes; COA uploads and evidence keep the upload limit
- [apps/api/test/hardening.test.ts](../../apps/api/test/hardening.test.ts) › every API answer: nosniff, no referrer; JSON cannot act as a page; /api/ is never cached

### UR-45 Threat defences

Every threat in spec 10.1 that has a defence has a test that attempts it and fails.

Source: spec [10.1](../../SPEC.md#101-threat-model), [13](../../SPEC.md#13-testing-and-validation)

Tests:
- [packages/core/test/threats.test.ts](../../packages/core/test/threats.test.ts) › T19: a file another issuer recorded as its own is not found under the lab
- [packages/core/test/threats.test.ts](../../packages/core/test/threats.test.ts) › T14: the voided COA stays in its batch's history, and its original entry is in the seal
- [apps/api/test/threats.test.ts](../../apps/api/test/threats.test.ts) › a guesser trying ids, record hashes, or files is rate-limited like anyone else
- [apps/worker/test/worker.test.ts](../../apps/worker/test/worker.test.ts) › T10: an admin transfer the service did not request is a critical alert

### UR-46 Moving to another chain

A lab can move its records to another chain. Its COAs from before the move keep verifying under its current details, its batch histories span both chains, and corrections and withdrawals of its old records are made where those records are. No lab can claim another lab's records by listing that lab's registry.

Source: spec [8.7](../../SPEC.md#87-changing-chains-later), [6.5](../../SPEC.md#65-issuer-identity), [6.7](../../SPEC.md#67-verification-algorithm)

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › old COAs keep verifying, new records go to the new chain, and a correction of an old COA goes where it is
- [packages/core/test/linked-registries.test.ts](../../packages/core/test/linked-registries.test.ts) › a COA on the old registry verifies under the new one, read from where it is recorded
- [packages/core/test/linked-registries.test.ts](../../packages/core/test/linked-registries.test.ts) › T1: without the old registry's link, its records are not the lab's
- [packages/core/test/linked-registries.test.ts](../../packages/core/test/linked-registries.test.ts) › replayed registry by registry, each from its own seals, the records chains never read (8.5)
- [tools/pyverify/tests/test_vectors.py](../../tools/pyverify/tests/test_vectors.py) › test_every_scenario

Not shown by these tests: a move between two real public chains; the operator's runbook ([docs/runbooks/RB-08-move-to-another-chain.md](../runbooks/RB-08-move-to-another-chain.md)) is rehearsed on local chains, sealing included.

### UR-47 Recording when the sequencer refuses

When the records chain's sequencer will not take the service's transactions, the operator can send them through Ethereum, where the chain must include them within 12 hours, and the service then confirms them as recorded.

Source: spec [8.4](../../SPEC.md#84-why-base-and-what-it-costs-in-trust), [10.1](../../SPEC.md#101-threat-model)

Tests:
- [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts) › T13: while the sequencer refuses the service, deposits carry the waiting records; the worker then confirms them from the chain

Not shown by these tests: the chain's own derivation of the deposit, which the local rehearsal simulates; rule R4's rehearsal on the test networks waits for the contract there (plan P8.4; [docs/runbooks/RB-07-forced-inclusion.md](../runbooks/RB-07-forced-inclusion.md)).

### UR-48 Passwords and lost second factors

A user can change their own password with the current one and a fresh second factor. An administrator can give another user a new password or clear their lost second factor, never their own; each ends that user's sessions and is recorded in the audit log.

Source: spec [9.1](../../SPEC.md#91-lab-console)

Tests:
- [apps/api/test/auth.test.ts](../../apps/api/test/auth.test.ts) › a user changes their own password: the current one and a fresh code; other sessions end
- [apps/api/test/auth.test.ts](../../apps/api/test/auth.test.ts) › wrong current passwords are limited with the user's codes
- [apps/api/test/admin.test.ts](../../apps/api/test/admin.test.ts) › a forgotten password: an admin sets a new one, and the user's sessions end
- [apps/api/test/admin.test.ts](../../apps/api/test/admin.test.ts) › a lost authenticator: an admin resets the user's second factor, and they set it up again
- [tests/e2e/specs/console-settings.spec.ts](../../tests/e2e/specs/console-settings.spec.ts) › a forgotten password: the admin sets a new one, shown once, and the user signs in with it
- [tests/e2e/specs/console-settings.spec.ts](../../tests/e2e/specs/console-settings.spec.ts) › a user changes their own password from their account

Passkeys have API tests with a software authenticator ([apps/api/test/passkeys.test.ts](../../apps/api/test/passkeys.test.ts)) and a browser test with Chromium's virtual authenticator for adding and removing one on the console's account page ([console-passkeys.spec.ts](../../tests/e2e/specs/console-passkeys.spec.ts)), but none with a real security key or a phone. Not shown by these tests: a user resetting a forgotten password without an administrator, which the service does not offer, since it sends no email.
