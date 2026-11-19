# SOP-05 Corrections, withdrawals, and unpublishing in Verified COA

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-05 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [QA manager] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

Change the standing of a COA after it is issued: correct it with a new COA that replaces it, withdraw it, or stop serving its file. An issued COA is never edited; each of these steps leaves a public, permanent trace.

## Scope

Every issued COA and every intake in Verified COA. Deciding that a report is wrong, and amending it, follow [the lab's procedure for amended reports and nonconforming work]; this SOP is how that decision is carried out in the system.

## Responsibilities

| Who | Does |
|---|---|
| [QA manager] | Decides which action applies, and whether the regulator must authorize or be told |
| Approver | Starts a correction, approves it, withdraws, unpublishes |
| Publisher | Prepares the corrected draft and its PDF |
| [Client services] | Tells the client and sends the new materials |

## Choosing the action

| Situation | Action |
|---|---|
| The COA has an error, and a corrected report for the same sample replaces it | Correct it (supersede) |
| The COA should not stand, and nothing replaces it: issued in error, sample or data found invalid, a duplicate, or the regulator directs it | Withdraw it (revoke) |
| A new sample of the same batch is tested | Neither. Record a new intake (purpose Retest) and issue a new COA; the earlier COA stays current as the record of the earlier sample |
| The file and bundle should no longer be served, for example at the client's request | Unpublish, after withdrawing if the COA should not be relied on |
| An intake was entered in error | Withdraw the intake ([SOP-03](SOP-03-sample-intake.md)) |

Where the state limits amendments, follow its rule before starting. California, for example, permits amending a COA only for minor errors, only with the regulator's prior approval, and treats any error in reported results as not minor (4 CCR §15726(h)). [Lab name]'s rule: [state rule, or "none known"].

## Procedure

### Correcting a COA

1. Get any authorization the state requires, and record it.
2. An approver opens the issued COA and chooses **Correct this COA…**.
3. Under **What kind of correction**, choose: a minor correction (the results do not change), a correction to the results, an administrative change, or another reason. Some profiles do not allow correcting results: the console then says to withdraw the COA and issue a new one.
4. Under **What is being corrected, and why**, write the reason. It goes into the corrected COA's record, which readers of that COA can see, so leave out anything confidential.
5. Where the profile requires it, enter the regulator's authorization: **Authority**, **Reference**, and **Date**. Where the regulator authorized it but the profile does not ask, keep the authorization in [the amendment record] and name it in the reason.
6. Choose **Start the correction** and enter a fresh code. A new draft opens, filled in from the old record, with its revision one higher. A COA can have only one correction open at a time.
7. The publisher uploads the corrected PDF (**Upload the COA (PDF)**); a correction needs its own file. The PDF itself must identify the change, the reason, and the report it replaces, as [the lab's reporting procedure] and the state's rules require (New York, for example, requires a revised COA to identify what it replaces, 9 NYCRR 130.23).
8. Edit the data to match the corrected PDF, then check, submit, and approve it as in [SOP-04](SOP-04-issuing-a-coa.md).
9. Once the correction shows "Recorded", open both links. The old COA must show "Authentic, but replaced", leading to the new one, and the new one "Authentic and current".
10. The new COA has a new link and QR code. Send the client everything listed in [SOP-04](SOP-04-issuing-a-coa.md), and ask it to replace the old QR code or link on its labels where it can. Labels with the old code still lead readers to the correction.

### Withdrawing a COA

1. An approver opens the COA and chooses **Withdraw this COA…**.
2. Choose a **Reason**: entered in error, sample or data found invalid, directed by a regulator, duplicate, clean-up after a key compromise, or other. Write the **Explanation** for the public: the proof bundle that anyone holding the link can download carries it, so leave out anything confidential.
3. Choose **Withdraw the COA** and enter a fresh code. This cannot be undone.
4. Check the link now shows "Withdrawn by the lab", with the reason.
5. Tell the client in writing that the COA is withdrawn, why, and that it must not be used. Tell the regulator where its rules or a direction require it.

### Unpublishing a COA

Unpublishing stops the service serving the COA's PDF and proof bundle; the public endpoint then answers that it is gone. The record on the chain remains, and it is only a hash. Unpublishing does not withdraw: anyone holding the exact file can still check it against the chain. A COA that should not be relied on is withdrawn first.

1. [QA manager] records the decision and the reason.
2. [Approver] opens the COA, chooses **Unpublish this COA…**, writes why, and chooses **Unpublish the COA**, confirming with a fresh code. The page then says when it was unpublished. A withdrawn or replaced COA can be unpublished too.
3. Check that the verification link no longer serves the COA, and that the **Audit log** shows "unpublished a COA" for it. The system has no step to serve it again.

### After any of these

1. Record what was done, when, by whom, and who was told, in [the amendment record].
2. If the cause is a nonconformity, handle it under [the lab's nonconforming work procedure] and [SOP-09](SOP-09-incidents.md).

## Records

| Record | Where | Kept |
|---|---|---|
| The old and new records, the link between them, withdrawals with their reasons | The system and the public chain | Retention period in **Settings > Organization**, default 7 years; the chain keeps the hashes for good |
| Who corrected, withdrew, or unpublished, and when | The system's audit log | As the system keeps it |
| Decisions, regulator authorizations, client and regulator notices | [the amendment record] | [7 years] |

## References

- ISO/IEC 17025:2017: 7.8.8 (amendments to reports), 7.10 (nonconforming work), 4.2 (confidentiality), 8.4 (records).
- [SPEC.md 6.2.4](../../../SPEC.md#624-supersession), [SPEC.md 9.1](../../../SPEC.md#91-lab-console), [SPEC.md 9.8](../../../SPEC.md#98-storage-and-retention), [SPEC.md 10.4](../../../SPEC.md#104-regulatory-alignment); scenarios S5 and S6 in [SPEC.md 4](../../../SPEC.md#4-users-and-core-scenarios).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
