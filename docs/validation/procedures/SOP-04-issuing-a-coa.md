# SOP-04 Issuing a COA with Verified COA

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-04 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [Technical manager] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

Publish each finished COA in Verified COA, have it approved, confirm it is recorded on the chain, and deliver the client what it needs to let others verify it.

## Scope

Every COA [Lab name] issues to a client. Producing the report and its technical review before publication follow [the lab's reporting procedure]. Corrections and withdrawals are in [SOP-05](SOP-05-corrections-withdrawals-unpublishing.md).

## Responsibilities

| Who | Does |
|---|---|
| Publisher | Uploads the PDF, enters the data, links evidence, checks the preview, submits |
| Approver, not the person who submitted ([SOP-02](SOP-02-user-access.md)) | Reviews and approves; confirms the COA is recorded |
| [QA] | Approves each stamped layout once, and checks each stamped PDF before approval |
| [Client services] | Delivers the link, QR artwork, PDF, and proof bundle |

## How the QR code reaches the COA

The jurisdiction profile sets the default ([SPEC.md 6.8](../../../SPEC.md#68-verification-link-and-qr-code)). [Lab name] uses: [mode, per profile].

| Mode | How | When |
|---|---|---|
| As is | The PDF is recorded exactly as produced; the link and QR artwork go to the client beside it | The COA need not carry the code, or must stay a locked or unmodified file |
| Reserved link | Reserve the link first; the report tool prints its QR code on the COA | The COA must carry the code (Texas, 25 TAC §300.301(d)(10)) and the report tool can print it |
| Stamped | The service adds the code to the PDF, as a last page or in the first page's bottom-right corner | The COA must carry the code and the report tool cannot print it |

A stamped page becomes part of the report. [QA] approves each stamped layout once, as a change under [SOP-01](SOP-01-validation-and-change-control.md), before it is used.

## Procedure

### Reserving the link

1. Where the profile expects the COA to carry its own QR code, **COAs > New COA** offers **Reserve the link and QR code** under "2. The COA as a PDF". Choose it.
2. Download the QR code (PNG or SVG) and place it on the COA in the report tool.
3. Before uploading, scan the printed code with a phone. The address it reads must end with the reserved COA ID shown in the console.
4. A reservation not yet used is listed under **COAs** as reserved. Open it and choose **Upload its PDF** to continue.

### Starting the draft

1. Open the sample's intake and choose **Publish a COA for this sample**, or choose **COAs > New COA** and find the intake under "1. The sample".
2. Use **This sample has no intake** only for a sample received before intakes were recorded, or whose intake was missed. The approver must then give a reason, and readers' verifiers show that the sample was not recorded before its results. Record why in [deviation log].
3. Under **PDF file**, choose the final PDF. The console shows its name, size, and fingerprint; the service hashes it again and refuses a mismatch.
4. Under **The QR code**, choose "It is already on the PDF, or goes on the packaging separately" for as-is and reserved-link modes, or one of the two stamped options. A locked (encrypted) or digitally signed PDF cannot be stamped: publish it as is with the QR code delivered beside it, or reserve the link and have the report tool print the code.
5. Choose **Create the draft**. The editor opens, filled in from the intake and the lab's public details.

### Entering the data

1. Complete **Report**, **Sample**, **Lab and parties**, and **Results**. Analytes can be typed, or pasted or loaded with **Import from CSV or JSON…**.
2. Every value must match the PDF. The system does not read the PDF, and readers see these values on the verification page beside it. Two fields start with values the publisher must check: **Issued** starts at the time the draft was made, and each requested panel starts as tested. **Overall result** starts empty, and the draft cannot be submitted until the publisher chooses it as the PDF states. Under the Texas profile a compliance, retest, or regulatory COA must say Pass or Fail, and the console offers only those (25 TAC §300.101(10)).
3. List every panel the COA reports, with its outcome.
4. Choose **Save draft**. The **Checks** panel lists errors, which must be fixed before submitting, and warnings under "Worth checking". Each error links to its field and cites the rule. Fix each warning, or record in [review record] why it stands.
5. Link the evidence behind the results ([SOP-06](SOP-06-raw-data-evidence-and-lab-agent.md)).

### Checking before submission

1. Choose **Preview as readers see it**. Check the product, batch or lot, tracking ID, results, and expiry as readers will see them. **Back to editing** returns.
2. Stamped mode: under **The PDF**, choose **Open** and check the stamped file. Nothing is covered, and every page keeps any header the state requires. Scan the QR code: the address must end with this COA's ID, the last part of the console's address for the page. Record the check in [review record].
3. If the PDF must change, use **Replace the PDF** and choose the QR code option again.
4. Choose **Submit for approval**. Editing a submitted COA returns it to draft.

### Approving

1. The approver opens it from **COAs waiting for approval** on the dashboard.
2. Review the PDF against the data, the preview, the checks and warnings, the evidence links, and, for stamped mode, the recorded QR check. When anything is wrong, return it to the publisher, whose edit puts it back to draft.
3. If the COA has no intake, choose **Why there is no intake**.
4. Choose **Approve and record** and enter a fresh code. The COA is now frozen: it cannot be edited, only corrected by a new COA or withdrawn.
5. Approve promptly once the report is final. Readers' verifiers warn when a record reaches the chain more than 24 hours after its issue time.

### Confirming it is recorded

1. The COA's page shows "Approved, recording", then "Recorded", usually within a minute. Use **Refresh**.
2. If it still shows "Approved, recording" after [15 minutes], or shows "Failed to record", follow [SOP-09](SOP-09-incidents.md). Until it is recorded, readers who open its link see "Recording in progress".

### Delivering to the client

1. From the COA's page, under **Share and print** and **Files**, send the client:
   - the verification link;
   - **QR code for print (PNG, 1024 px)** and **QR code as a vector (SVG)**, and a printout from **Print a sheet with the QR code** if the client wants one;
   - **The COA (PDF)**, downloaded from this page. It is the exact file recorded; for stamped mode it is the stamped file, not the original. A copy that is re-saved or printed to PDF will not match a file check;
   - **The proof bundle (JSON)**, which checks the COA without the lab's site.
2. Deliver once the COA shows "Recorded". When a delivery deadline falls first, deliver while it is recording, and tell the client the link shows "Recording in progress" until then.
3. Before sending, open the verification link and confirm it shows "Authentic and current" with the right lab, product, and batch.
4. Tell the client to pass the PDF on unchanged and to print the link or QR code on its label as its rules require.
5. Record the delivery in [delivery record].

## Records

| Record | Where | Kept |
|---|---|---|
| The COA's record, PDF, proof bundle, and chain status | The system | Retention period in **Settings > Organization**, default 7 years from issue |
| Who created, edited, submitted, and approved it, and when | The system's audit log | As the system keeps it |
| Warning justifications, stamped-layout approvals, QR checks | [review record] | [7 years] |
| Delivery to the client | [delivery record] | [7 years] |

## References

- ISO/IEC 17025:2017: 7.8.1 (review and authorization before release), 7.8.2 (report content), 7.11.6 (data transfers checked), 7.5 (technical records), 8.4 (records).
- [SPEC.md 6.8](../../../SPEC.md#68-verification-link-and-qr-code), [SPEC.md 9.1](../../../SPEC.md#91-lab-console), [SPEC.md 6.7](../../../SPEC.md#67-verification-algorithm) (`time.issue`), [SPEC.md 3.3](../../../SPEC.md#33-what-a-successful-verification-proves-and-what-it-does-not), [SPEC.md 10.4](../../../SPEC.md#104-regulatory-alignment).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
