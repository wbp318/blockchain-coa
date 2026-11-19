# Operating procedure templates

Templates for the standard operating procedures a lab needs once Verified COA is in its reporting path. They are part of the validation pack ([README.md](../README.md)), beside the user requirements ([requirements.md](../requirements.md)), the qualification run ([qualification.md](../qualification.md)), and the change log ([CHANGELOG.md](../../../CHANGELOG.md)).

A lab copies each one into its own quality system, replaces every bracketed placeholder (`[Lab name]`, `[QA manager]`, `[7 years]`), removes what it does not use, and approves it under its own document control before staff work to it.

| SOP | Covers | Suggested owner |
|---|---|---|
| [SOP-01](SOP-01-validation-and-change-control.md) | Validating the system before first use, accepting each release, configuration changes, the annual review, and deviations | [QA manager] |
| [SOP-02](SOP-02-user-access.md) | Accounts, the five roles, separation of duties, the second factor, leavers, the quarterly access review, API keys, and automatic publishing | [QA manager], with the console's administrators |
| [SOP-03](SOP-03-sample-intake.md) | Recording each sample at receipt, its purpose and tracking ID, its condition, and withdrawing an intake entered in error | [Sample receiving supervisor] |
| [SOP-04](SOP-04-issuing-a-coa.md) | Issuing a COA: the QR code, the PDF, the data, evidence links, review, approval, recording, and delivery to the client | [Technical manager] |
| [SOP-05](SOP-05-corrections-withdrawals-unpublishing.md) | Correcting a COA, withdrawing one, unpublishing one, and telling the client | [QA manager] |
| [SOP-06](SOP-06-raw-data-evidence-and-lab-agent.md) | Installing and running `coa-agent`, checking evidence, linking it to COAs, and keeping raw data unchanged | [Data and IT lead] |
| [SOP-07](SOP-07-audit-trail-review-and-audit-packages.md) | Reviewing the audit log and alerts, and answering an auditor's or regulator's request with an audit package | [QA manager] |
| [SOP-08](SOP-08-issuer-keys.md) | The issuer admin wallet, the service's signer, and the batch reference keys and their backups | [Lab director] |
| [SOP-09](SOP-09-incidents.md) | A COA reported as not verifying or forged, misuse of the signing key, delayed or failed recording, a mistaken COA, and who to tell | [QA manager] |

## How to use them

- Each SOP covers only what the lab does with this system. It assumes the lab already has procedures for sampling, testing, reporting, complaints, nonconforming work, and records, and refers to them as `[the lab's ... procedure]`.
- Page, button, and field names are the console's for the release this pack belongs to. When a release changes one, its change log says so; update the SOP before staff use the release ([SOP-01](SOP-01-validation-and-change-control.md)).
- What the console asks for on an intake or a COA depends on the lab's jurisdiction profile ([SPEC.md 9.9](../../../SPEC.md#99-jurisdiction-profiles)). The SOPs say where.
- The **operator** is whoever runs the deployment: the lab itself, or a vendor serving it ([SPEC.md 4](../../../SPEC.md#4-users-and-core-scenarios)). Where a step says "tell the operator", put the operator's contact and the agreed response times in the lab's copy.
- Record retention: the system keeps files and bundles 7 years from issue by default, and a lab can only lengthen it ([SPEC.md 9.8](../../../SPEC.md#98-storage-and-retention)). The SOPs use `[7 years]` for the lab's own records; set it to the longest period the lab's rules require.
- Some steps name a feature the console does not have yet (unpublishing a COA, ending or invalidating a signer, resetting a password). Each says what to do meanwhile; revise it when a release adds the feature.

## Notes

- The ISO/IEC 17025:2017 clause numbers in each SOP's references were checked against the standard's text on 2026-11-19 (plan P10.10).
- This is engineering alignment and not legal advice. The regulatory rules named are only those in [SPEC.md 10.4](../../../SPEC.md#104-regulatory-alignment) and the jurisdiction profiles. A lab confirms its own state's rules, and each profile is reviewed by a lawyer or the regulator before a lab relies on it.
