# Validation pack

What an accredited lab needs to validate this system before using it to issue COAs, and to keep it validated through each release: ISO/IEC 17025:2017, 7.11.2 asks a lab to validate the systems in its reporting path before use, and to keep them so. It is what an assessor asks to see, and what a lab's QA manager works from. It is also the evidence a buyer's engineers look for in diligence.

It is built by every CI run, from the commit that run tested, as the `validation-pack` artifact: the documents below, the traceability matrix with each traced test's result in that run, the test totals, the threat coverage, and the report of a qualification run against the whole system on a local chain. A release's pack is the one built for its commit. `pnpm validation-pack` builds one locally ([scripts/validation-pack.ts](../../scripts/validation-pack.ts)).

## How a lab validates the system

1. **What the system must do.** The user requirements ([requirements.md](requirements.md)): 45 statements of what a lab needs, drawn from the specification, each traced to the automated tests that show it and, where it can be checked from outside, to a step of the qualification run. The traceability matrix in the built pack gives each test's result for that build. The lab reviews the requirements against its intended use and records any it adds.
2. **That the software does it.** The automated tests, run by CI on every change: unit, integration, contract, and browser tests, a test for every threat in the threat model, a second verifier written separately in another language, and the scenarios S1 to S8 end to end. The pack's `tests.md` and `traceability.md` are their results.
3. **That the lab's deployment does it.** The qualification run ([qualification.md](qualification.md)), which the lab runs on its own deployment: a test sample through intake, a COA, a correction, a withdrawal, an audit package, and the audit trail, each checked on the chain with the same checks an auditor uses, and a dated report the lab signs.
4. **How the lab uses it.** The procedure templates ([procedures/](procedures/README.md)), which the lab adapts and adopts in its quality system: validation and change control, user access, intake, issuing, corrections and withdrawals, raw-data evidence, audit trail review, keys, and incidents.
5. **Keeping it validated.** The change log ([CHANGELOG.md](../../CHANGELOG.md)) says, for each release, what changed and its validation impact: whether a lab must run the qualification again. [SOP-01](procedures/SOP-01-validation-and-change-control.md) says how a lab assesses and accepts a release.

The security checklist ([docs/security.md](../security.md)) and the accessibility audit ([docs/accessibility.md](../accessibility.md)) are in the pack too.

## Contents of the built pack

| File | What it is |
|---|---|
| `README.md` | This build: version, commit, CI run, verifier build hash, and the totals; then this page |
| `requirements.md` | The user requirements, each with its sources, tests, and qualification steps |
| `traceability.md`, `traceability.csv` | Each requirement's tests with their results in this build; the CSV for a spreadsheet |
| `tests.md` | Every test run in this build, by package |
| `threats.md` | Every threat in the threat model that has a defence, and the tests that attempt it |
| `qualification.md` | The qualification procedure |
| `sample-qualification/` | The report of this build's qualification run against a local chain, in Markdown and JSON |
| `procedures/` | The procedure templates |
| `CHANGELOG.md` | Every release, with its validation impact |
| `security.md`, `accessibility.md` | The security checklist and the accessibility audit |

## ISO/IEC 17025:2017 clauses

Engineering alignment, not legal or accreditation advice; clause numbers should be confirmed against the lab's copy of the standard.

| Clause | What it asks | Where the pack answers it |
|---|---|---|
| 7.11.2 | Information systems validated for functionality before use, and after changes | The requirements and traceability, the qualification run, [SOP-01](procedures/SOP-01-validation-and-change-control.md), the change log |
| 7.11.3 | Protected from unauthorized access, safeguarded against tampering and loss, failures recorded and acted on | UR-27 to UR-33, UR-40, UR-41; the security checklist; [SOP-02](procedures/SOP-02-user-access.md), [SOP-07](procedures/SOP-07-audit-trail-review-and-audit-packages.md), [SOP-09](procedures/SOP-09-incidents.md) |
| 7.11.4 | A system managed off site, or by a provider, meets the same requirements | The operator's evidence in this pack; the lab's own qualification run on the hosted deployment |
| 7.5 | Technical records enough to repeat the work, with changes traceable | UR-35 (raw-data evidence), UR-32 and UR-33 (the audit trail), [SOP-06](procedures/SOP-06-raw-data-evidence-and-lab-agent.md) |
| 7.8.8 | Amendments to reports identified, with the reason | UR-10 and UR-11, [SOP-05](procedures/SOP-05-corrections-withdrawals-unpublishing.md) |
| 4.2 | Customers told in advance what will be made public | UR-43; the client terms the lab's service agreement carries (plan P10.8, with a lawyer's review) |
| 8.3, 8.4 | Documents and records controlled and kept | The procedure templates; UR-42 (retention) |

## Known limitations

What the system does not do yet that a lab's procedures must allow for. Each procedure that meets one says what to do instead.

- **Unpublishing has no button in the console.** The API does it (`POST /api/v1/coas/{coaId}/unpublish`, an approver with a fresh second factor); [SOP-05](procedures/SOP-05-corrections-withdrawals-unpublishing.md) says how.
- **The console prepares only two of the issuer admin's transactions**: authorizing the service's signer, and setting the issuer document. Ending or invalidating a signer and transferring the admin role are made from the admin's wallet without a call prepared by the console, though the specification (9.1) says the console prepares them. [SOP-08](procedures/SOP-08-issuer-keys.md) gives the steps with the operator.
- **No password or second-factor reset, and no passkeys.** A user who loses either is disabled and given a new account ([SOP-02](procedures/SOP-02-user-access.md)). The security checklist lists both as open.
- **Evidence from the lab agent carries no lab sample IDs**, so it is found by its fingerprint, not by **Find evidence for sample** ([SOP-06](procedures/SOP-06-raw-data-evidence-and-lab-agent.md)).
- **A new draft in the console starts with the overall result at Pass.** Publishers check it against the PDF before submitting ([SOP-04](procedures/SOP-04-issuing-a-coa.md)).
- **What the automated tests leave to people.** Each requirement says what its tests do not show; the main ones are a screen reader pass and a fluent speaker's review of the Spanish text (UR-23), recording time on a real network (UR-08), and a full day at capacity (UR-09), which the three-day soak run on a test network measures (plan P8.9).
