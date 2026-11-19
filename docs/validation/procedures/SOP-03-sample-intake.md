# SOP-03 Sample intake in Verified COA

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-03 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [Sample receiving supervisor] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

Record each sample in Verified COA when the lab takes custody of it, before any result exists, so its receipt and its declared purpose are committed to the public chain.

## Scope

Every sample [Lab name] receives for testing that may lead to a COA, whatever its purpose. Physical receipt, labelling, storage, and chain of custody follow [the lab's sample receipt procedure].

## Responsibilities

| Who | Does |
|---|---|
| Sample receivers (console role Sample receiver) | Record each intake at receipt |
| Approvers | Withdraw an intake entered in error |
| [Sample receiving supervisor] | Checks each day's intakes against the day's receipts |

## Before the first sample from a client

The client has accepted [the lab's service terms] (template: [docs/legal/client-terms-template.md](../../legal/client-terms-template.md)), which tell it in advance what becomes public: fingerprints of intakes and reports are recorded publicly, grouped by batch without naming it; anyone holding a COA's link can see how many samples and reports the lab recorded for that batch, and their status; and the COA is visible to anyone who has its link ([SPEC.md 10.3](../../../SPEC.md#103-privacy-and-disclosure)).

## Procedure

### Recording an intake

1. Record the intake at the receiving bench when the lab takes custody, and before any analysis starts. Readers' verifiers warn when an intake was recorded more than 4 hours after the received time on its COA.
2. In the console open **Intakes > New intake** (or **Record an intake** on the dashboard).
3. **The sample**:
   - **Lab sample ID**: the lab's identifier, exactly as on the container and in the LIMS.
   - **Product name**: as the client gives it.
   - **Type of product**.
   - **Purpose of the test**: see below. It is required and cannot be changed later.
   - **Received**: when the lab took custody. Correct the pre-filled time if receipt was earlier.
4. **Tracking**: choose the **Scheme** the batch is tracked under, and enter the **Tracking ID** as the hint under the field describes. The same batch must always get the same tracking ID, so that all its samples and COAs are linked:
   - Metrc: the source package tag of the batch that was sampled, not the sample package's own tag. Put the sample package's tag in **Sample package ID**.
   - Lot number, where there is no track-and-trace system: the producer's identifier, then `|`, then the producer's lot number. The profile's hint says which identifier names the producer; under the Texas consumable hemp profile it is the producer's license or registration number.
5. Enter **Batch or lot number as printed** from the client's paperwork.
6. If there is no tracking ID, choose **None**. Readers of the sample's COAs will then see that its batch history is unavailable: they cannot tell how many samples and COAs the lab recorded for the batch. Where the profile requires a tracking ID, **None** is not offered.
7. **Collection and condition**: when and by whom the sample was collected, **Containers received**, and **Condition on arrival** (Accepted, Accepted with a deviation, or Rejected). For a deviation or a rejection, describe it in **Notes on the condition**.
8. **Client and tests**: the client's name and license number, and the tests requested.
9. Check every field against the container and the paperwork, then choose **Record intake**. Nothing on this form can be changed afterwards.
10. The intake's page opens. Its state shows "Recording", then "Recorded", then "Final" when the chain finalizes its block. If it still shows "Recording" after [15 minutes], or shows "Failed to record", tell [supervisor]; see [SOP-09](SOP-09-incidents.md). An intake that failed to record cannot be used for a COA: record a new one.

[Lab rule: record a sample rejected on arrival too, with Condition on arrival set to Rejected, if the lab took custody of it.]

### Choosing the purpose

Declare the purpose from the client's request, before any result exists. It is recorded on the chain and shown in the batch's history.

| Purpose | Use for |
|---|---|
| Compliance | Testing a batch for release or sale under the state's rules |
| Research and development | Testing not used for compliance |
| Retest | A new sample of a batch already tested, taken under whatever authorization the state requires |
| Quality assurance | The lab's own QA samples, including the qualification run ([SOP-01](SOP-01-validation-and-change-control.md)) |
| Regulatory | Testing ordered by a regulator |
| Other | Anything else; say what in [the lab's receipt record] |

A COA starts with its intake's purpose. Never change a COA's purpose to suit its result.

### An intake entered in error

An intake is never edited, deleted, or reused. One entered in error stays in the batch's history, shown as withdrawn.

1. The receiver tells an approver which intake is wrong and why, and records it in [receipt log].
2. The approver opens the intake and chooses **Withdraw this intake…**, picks a **Reason** (for example "Entered in error" or "Duplicate"), writes an **Explanation**, and chooses **Withdraw intake**. It asks for a fresh code. This cannot be undone.
3. The receiver records a new intake with the correct details, as above.
4. If a COA already names the withdrawn intake, readers see a warning that its intake was withdrawn. The approver decides under [SOP-05](SOP-05-corrections-withdrawals-unpublishing.md) whether that COA must be corrected.

### Daily check

At the end of each day, [Sample receiving supervisor] compares **Intakes** (search, or filter by **State**) with the day's custody forms: every sample received has one intake, every intake is "Recorded" or "Final", and none is waiting or failed.

## Records

| Record | Where | Kept |
|---|---|---|
| Intake record, its chain status, and linked COAs | The system | Retention period in **Settings > Organization**, default 7 years |
| Who recorded or withdrew each intake, and when | The system's audit log | As the system keeps it |
| Custody forms and the daily check | [receipt log] | [7 years] |

## References

- ISO/IEC 17025:2017: 7.4 (handling of test items; deviations from specified conditions recorded on receipt), 7.5 (technical records), 4.2 (confidentiality), 8.4 (records).
- [SPEC.md 6.2.2](../../../SPEC.md#622-intake-record), [SPEC.md 6.3](../../../SPEC.md#63-batch-reference), [SPEC.md 6.7](../../../SPEC.md#67-verification-algorithm) (`intake.timing`), [SPEC.md 9.1](../../../SPEC.md#91-lab-console), [SPEC.md 10.3](../../../SPEC.md#103-privacy-and-disclosure).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
