# SOP-07 Audit trail review and audit packages

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-07 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [QA manager] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

Review Verified COA's audit trail and alerts on a schedule, and answer an auditor's or regulator's request with an audit package that has been checked before it leaves the lab.

## Scope

The **Audit log** page, the dashboard's alerts, the hourly audit-log checkpoints on the **Evidence** page, audit packages, and `coa-verify audit`.

## Responsibilities

| Who | Does |
|---|---|
| [QA manager] | Owns the reviews; approves each audit package before it is sent |
| Auditors and administrators (console roles) | Run the reviews; build and check audit packages |
| Administrators | Act on and acknowledge alerts |
| [Lab director] | Authorizes giving a package to anyone outside the lab |

## The audit trail

The audit log records every sign-in, create, edit, submission, approval, correction, withdrawal, export, settings change, and use of a key, with who and when. Entries cannot be changed or deleted, and each is linked to the one before by its hash. Each hour with activity, the service commits the latest entry's hash to the chain as an evidence leaf of kind "Audit-log checkpoint", so a change would be evident to an outside party as well as to the lab.

## Procedure

### Daily: alerts

1. An administrator opens the **Dashboard** and reads **Alerts** (Critical, Warning, or Note), the **Failed to record** count under **On the blockchain**, and **Gas for recording**.
2. A Critical alert goes straight to [SOP-09](SOP-09-incidents.md). Look into a Warning within [1 working day].
3. Alerts also reach the operator. The lab acts on what concerns it: a record, revocation, or signer change the service did not make ([SOP-09](SOP-09-incidents.md)), a record that failed, or an unusual volume of records. Gas is the operator's: if **Gas for recording** says "Top up soon" for more than [5 days], tell the operator. Lab staff never send cryptocurrency.
4. When the alert has been dealt with, choose **Acknowledge** and record the alert, the action, and who in [alert log]. Acknowledging does not fix anything.

### [Weekly] review of the audit log

1. Open **Audit log**. The banner must say "The hash chain is intact: no entry has been changed or removed." If it says the chain is broken at an entry, tell the operator at once and follow [SOP-09](SOP-09-incidents.md).
2. Set **From** and **To** to the period and choose **Show**. With **What**, look at:
   - **COAs**: approvals, corrections, withdrawals, and unpublishing. Each matches a request in the lab's records. An approval's **Data** shows `noIntakeReason` when the COA had no intake; check each against [deviation log]. Approvals by "An API key" appear only if automatic publishing is on ([SOP-02](SOP-02-user-access.md)).
   - **Intakes**: withdrawals, each with a reason.
   - **Users**, **API keys**, and **Settings**: each change matches an authorized request or change record.
   - **Signing in and out**: repeated failed sign-ins or wrong codes.
   - **Exports of this log**: every export and audit package was authorized.
3. Choosing a name under **Who** shows only that person's actions.
4. On the **Evidence** page, set **Kind** to "Audit-log checkpoint". Checkpoints keep appearing while the lab is active, and reach "Recorded" or "Final".
5. Record the review, its findings, and actions, and sign. **Export as CSV** for the period can be kept with it; the export is itself logged.

### Answering a request for an audit package

1. Record the request in [audit request log]: who asks, on what authority, what for, and by when. Confirm the requester's identity. [Lab director] authorizes the release.
2. Choose the narrowest scope that answers the request:
   - one COA, with its corrections, intake, and evidence;
   - everything for one lab sample;
   - everything between two dates. This holds every COA, intake, evidence item, and audit-log entry in the range, including other clients' work, so use it only when the request needs it and the requester may see it.
3. Build it on the **Audit log** page under **Audit package**, with **Build the audit package**, or, for one COA, with **The audit package (zip)** on the COA's page. Building it is recorded in the audit log.
4. Evidence whose batch is not yet on the chain is left out, and audit-log entries after the last hourly checkpoint are not yet sealed by one. For recent work, wait at least [an hour] after the last activity before building.
5. Check it on [QA workstation] with two RPC endpoints from different providers:

   ```
   coa-verify audit audit-package.zip --rpc <endpoint 1> --rpc <endpoint 2>
   ```

   Add `--chain`, `--registry`, and `--issuer` from the issuer setup record ([SOP-08](SOP-08-issuer-keys.md)) to pin the lab's issuer. Where the auditor will re-hash raw data, also run it with `--files <a copy of the raw data folder>`. The result must be `VALID` (exit code 0). A run of entries that no checkpoint ends is a warning. Keep the output (`--json`).
6. If the result is `INVALID` or `ERROR`, do not send the package. Record a deviation ([SOP-01](SOP-01-validation-and-change-control.md)) and tell the operator.
7. Send the package, and copies of raw data if asked, by [secure transfer]. Tell the auditor it can be checked independently with `coa-verify audit`, and with `--files` against the raw data.
8. Record what was sent, to whom, when, the package's SHA-256, and the check's output.

### Raw data after notarization

Never edit raw data after it is notarized. An auditor's re-hash names every changed, missing, or added file ([SOP-06](SOP-06-raw-data-evidence-and-lab-agent.md)).

## Records

| Record | Where | Kept |
|---|---|---|
| The audit log and its checkpoints | The system and the public chain | As the system keeps it; the chain keeps the checkpoints for good |
| Alert log and audit log reviews | [alert log], [quality system] | [7 years] |
| Audit requests, authorizations, packages sent, and their checks | [audit request log] | [7 years] |

## References

- ISO/IEC 17025:2017: 7.5 (technical records), 7.11.3 (data protected against tampering; failures recorded), 4.2 (confidentiality, including information given to regulators), 8.4 (records), 8.8 (internal audits).
- [SPEC.md 9.5](../../../SPEC.md#95-cli-and-audit-package), [SPEC.md 9.7](../../../SPEC.md#97-data-model), [SPEC.md 9.3](../../../SPEC.md#93-anchor-worker), [SPEC.md 9.1](../../../SPEC.md#91-lab-console); scenario S7 in [SPEC.md 4](../../../SPEC.md#4-users-and-core-scenarios).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
