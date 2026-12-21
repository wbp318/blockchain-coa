# SOP-02 User access to Verified COA

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-02 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [QA manager] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

Who may use the lab console and the API, with which roles, and how access is granted, reviewed, and removed.

## Scope

Console accounts and their roles, API keys for `coa-agent` and other systems, and the automatic publishing setting. The issuer admin wallet is in [SOP-08](SOP-08-issuer-keys.md).

## Responsibilities

| Who | Does |
|---|---|
| [Lab director] | Authorizes each person's roles and each API key |
| Console administrators | Make the changes in **Settings** |
| Line managers | Request access, and report a leaver or a change of job the same day |
| [QA manager] | Runs the quarterly review |
| Every user | Keeps their password and authenticator app to themselves |

## Roles

A user may hold several roles. Every role can read the lab's intakes, COAs, and evidence.

| Console role | May | Typical holder |
|---|---|---|
| Sample receiver | Record intakes | Sample receiving staff |
| Publisher | Create, edit, and submit COA drafts | Staff who prepare reports |
| Approver | Approve COAs; correct and withdraw them; withdraw intakes; unpublish COAs | Staff authorized to release reports: [list] |
| Administrator | Users, API keys, settings, acknowledging alerts; the audit log and audit packages | [IT or QA lead] |
| Auditor | The audit log and audit packages, read-only | [QA staff, internal auditors] |

No staff role adds evidence. Only an API key with `evidence:write` does ([SOP-06](SOP-06-raw-data-evidence-and-lab-agent.md)).

## Separation of duties

The system lets one person hold several roles, and it does not stop a person approving a COA they prepared. [Lab name] adopts these rules:

1. The person who prepares and submits a COA does not approve it. The audit log records who submitted and who approved each one, and the quarterly review checks it.
2. Each person gets only the roles their work needs.
3. Administrators do not hold the Approver role [where staffing allows; otherwise name who may hold both].
4. There are at least two administrators. An administrator cannot disable their own account or remove their own Administrator role, so one needs another.

[A lab too small for rule 1 states here who may approve their own work and how a second person reviews it afterwards.]

The qualification run ([SOP-01](SOP-01-validation-and-change-control.md)) signs in as one person who holds the Sample receiver, Publisher, Approver, and Auditor roles. Give those roles to a named account for [Validation analyst], enable it only for the run (**Enable** and **Disable** beside it), and disable it afterwards. The audit log shows everything it did.

## Procedure

### Granting access

1. The line manager requests access on [access request form], naming the roles. [Lab director] authorizes them once the person's training in the relevant SOPs is recorded.
2. An administrator opens **Settings > Users** and chooses **Add a user**: name, email, roles, and the first password the console generates (at least 12 characters). **Add the user** asks for the administrator's code ("Confirm it's you").
3. The console shows the password once, with the organization ID used to sign in. Give both to the person directly, not by email.
4. At first sign-in the person sets up an authenticator app. The **Users** list then shows their second factor as "Set up".

### Signing in and the second factor

1. Each sign-in needs the organization ID, email, password, and a second factor: a 6-digit code from the person's authenticator app, or, where the deployment has passkeys on, a passkey (fingerprint, face, or PIN on the person's own device or security key).
2. Approving, correcting, and withdrawing COAs, withdrawing intakes, and any change in **Settings** ask for a fresh code when the last one is more than 5 minutes old.
3. Never share an account, a password, or an authenticator app.
4. A session lasts 12 hours from sign-in and does not end when idle. Five minutes before the end a dialog offers **Stay signed in**, which asks for a fresh code and extends it, up to 24 hours in all; unsaved work is kept if the session does end, and signing in again over the page returns to it. Lock the screen when away, and use **Sign out** on a shared computer.
5. Where passkeys are on, a person adds, names, and removes their own passkeys under **Your account**, **Your passkeys**; each asks for a fresh check, and the last second factor cannot be removed.
6. After 10 failed sign-ins on one account, or 5 wrong codes, within 15 minutes, sign-in is refused until that window ends.

### Changing and removing access

1. To change roles, an administrator chooses **Roles** beside the user, ticks the new set, and chooses **Save roles**, on an authorized request as for granting.
2. When a person leaves, or no longer needs access, an administrator chooses **Disable** beside them the same working day. Their sessions end at once. The account stays in the list and in the audit log; accounts are never deleted.
3. Revoke any API key the person could have copied, and replace it.
4. If they hold an issuer admin wallet key, follow [SOP-08](SOP-08-issuer-keys.md).
5. For a lost or replaced authenticator, an administrator first confirms the request comes from the person [the lab's way of confirming identity], then chooses **Reset second factor** beside them, with a fresh code. Their sessions end at once, and at their next sign-in they set up an authenticator app again. An administrator's own second factor is reset by another administrator.
6. For a forgotten password, an administrator confirms the request as in step 5, chooses **Reset password** beside the person, and gives them the new password shown, in person or by [the lab's secure channel]; it is not shown again. Their sessions end at once.
7. Each user changes their own password under **Your account**, with the current one and a fresh code, [when the lab's policy says, and] at once if they think it is known to someone else. Their sessions on other computers end.

### API keys

1. One key per computer or system, named for it in "What it is for" (for example "LC-7 instrument PC, notarize"). An administrator creates it in **Settings > API keys > Create an API key**.
2. Give the narrowest scope:
   - `coa-agent notarize`: "Add evidence" (`evidence:write`) only;
   - `coa-agent watch-coas`: "Create and edit COA drafts" (`coa:write`) only;
   - a system that records intakes: "Record intakes" (`intake:write`).

   Add "Read everything" (`read`) only for a system that reads. Never give "Approve COAs" (`coa:publish`) unless automatic publishing has been decided (below).
3. The key is shown once. Copy it straight into the key file on the computer that uses it ([SOP-06](SOP-06-raw-data-evidence-and-lab-agent.md)). Do not email it or keep another copy.
4. Keys do not expire. Revoke a key when its computer is retired, when it may have been exposed, or when it is unused: choose **Revoke**, then confirm. Revoking cannot be undone. Whatever uses it stops at once.
5. No API key can change settings, or correct, withdraw, or unpublish a COA.

### Automatic publishing

Automatic publishing is off by default (**Settings > Organization**). When it is on, an API key with "Approve COAs" approves COAs without a person, and the audit log records the key as the approver. It is for a lab whose LIMS already enforces approval.

Turn it on only by a documented decision of [Lab director], made as a configuration change under [SOP-01](SOP-01-validation-and-change-control.md). The decision names the LIMS, how its approval step is validated, and the key that approves. Turning it off is recorded the same way.

### Quarterly access review

Each [January, April, July, October], [QA manager] and an administrator:

1. In **Settings > Users**, check every active account: the person still works here, their roles match their job and their authorization, and their second factor is "Set up". Disable or change as needed.
2. In **Settings > API keys**, check every active key: still needed, scopes still narrow, and "Last used" recent. Revoke any key unused for [90 days] unless its use is known.
3. In the **Audit log**, set **What** to **Users**, then to **API keys**, for the quarter. Each change must match an authorized request.
4. Set **What** to **Signing in and out**. Look into repeated failed sign-ins and wrong codes.
5. Export the quarter's log (**Export as CSV**) and check, for each COA approved, that the person who submitted it did not approve it.
6. Record the review, what was found, and what was done, and sign it.

## Records

| Record | Where | Kept |
|---|---|---|
| Access requests and authorizations | [quality system] | [7 years] after the account is disabled |
| Quarterly reviews, with the exports used | [quality system] | [7 years] |
| Decision on automatic publishing | [quality system], with its change request | [7 years] |
| Every sign-in, user change, and key change | The system's audit log, append-only | As the system keeps it |

## References

- ISO/IEC 17025:2017: 6.2 (personnel; 6.2.6, authorization), 7.11.3 (protection from unauthorized access), 7.8.1 (review and authorization before release), 4.2 (confidentiality), 8.4 (records).
- [SPEC.md 9.1](../../../SPEC.md#91-lab-console), [SPEC.md 9.2](../../../SPEC.md#92-api), [SPEC.md 9.6](../../../SPEC.md#96-lab-agent); the sign-in controls in [docs/security.md](../../security.md).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
