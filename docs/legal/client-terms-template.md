# Client terms template: what the lab makes public

> **Not legal advice, and not ready to use.** This is a template for a lawyer to review (plan P10.8, **[OWNER]**): first the owner's counsel, before it is offered to any lab, then each lab's own counsel, for its state and its existing terms. Every bracketed item is the lab's to fill in. The facts about the system are drawn from [SPEC.md](../../SPEC.md) and the code as of 2026-11-19; the appendix lists them field by field so counsel can check the wording against them.

A lab that uses Verified COA puts fingerprints of its work on a public blockchain, and gives every COA a link that anyone holding it can open. ISO/IEC 17025:2017, 4.2.1 asks a lab to tell its customers in advance what information it intends to place in the public domain, and spec [10.3](../../SPEC.md#103-privacy-and-disclosure) says the lab's terms must say three things:

1. Fingerprints of intakes and reports are recorded publicly, grouped by batch without naming it.
2. Anyone holding a COA link can see how many samples and reports exist for that batch, and their status.
3. The COA is visible to anyone who has its link.

This template says those three, and the rest a client would want to know before agreeing: that the record is permanent, what a withdrawal shows, what the public record never shows, and what personal data is kept where.

## How a lab uses it

- **Part A**, the plain-language notice, goes where a client sees it before sending a sample: the quotation, the sample submission or chain-of-custody form, the client portal, the website's terms.
- **Part B**, the clauses, goes into the lab's service agreement or terms and conditions, adapted by the lab's counsel. Clause numbers are the template's own.
- **Part C** is an acknowledgment line for the sample submission form, so the lab has a record that each client was told.
- **Part D** lists the questions counsel should settle. Delete it from the lab's copy.

The lab keeps the version of its terms each client accepted, with the date, as a record under its document control ([SOP-01](../validation/procedures/SOP-01-validation-and-change-control.md)); its intake procedure confirms the client has accepted them before a sample is recorded ([SOP-03](../validation/procedures/SOP-03-sample-intake.md)).

## Part A: plain-language notice

> **How [Lab name] publishes certificates of analysis**
>
> [Lab name] records a digital fingerprint of every sample it receives and every certificate of analysis (COA) it issues on a public blockchain, a shared ledger that anyone can read and no one can change. This lets anyone holding your COA confirm that it is the one we issued and that it has not been altered.
>
> - **The fingerprints are public.** Each is a short code computed from the record. It does not reveal the record: not your name, your product, your results, or your batch number. Each fingerprint carries the date and a code for the purpose of the testing (for example compliance, research and development, or a retest), and fingerprints for the same batch are grouped together under a code that does not name the batch.
> - **Anyone with your COA's link can see the COA,** with its data and the PDF, and how many samples and COAs we have recorded for that batch, with their dates, purposes, and whether each is current, replaced, or withdrawn. A QR code printed on a package is such a link.
> - **The record is permanent.** We cannot delete a fingerprint. If we correct a COA, the old one shows as replaced and points to the new one; if we withdraw one, it shows as withdrawn, to anyone who checks it.
> - **What we never publish:** the contents of a sample record or a COA, who you are, or which real batch a group of records belongs to. Only someone holding a COA for a batch can see that batch's history, and only as counts and statuses, never other results.
>
> By submitting a sample you agree to this. Our full terms are at [link].

## Part B: clauses for the lab's service terms

**B1. Verification records.** The Laboratory uses a verification service, Verified COA, which records on a public blockchain a cryptographic fingerprint (a hash) of each intake record the Laboratory makes when it receives a sample and of each certificate of analysis ("COA") it issues, and gives each COA a verification link. The purpose is to let any person holding a COA confirm that the Laboratory issued it, that it is unaltered, and whether it is current.

**B2. What is recorded publicly.** For each intake record and each COA, the public blockchain holds: its fingerprint; the date and time it was recorded; whether it is an intake record or a COA; a code for the purpose of the testing that the Client declares at submission (compliance, research and development, retest, quality assurance, regulatory, or other); for a COA, the fingerprint of its PDF file; and a batch reference. The batch reference is a code derived from the Client's batch or tracking identifier with a key held by [the Laboratory | the Laboratory's service provider | the state's designated authority], so that records for the same batch share a reference; it does not reveal the identifier, and the identifier cannot be worked out from it. These items can be read by anyone, at any time, and show, among other things, how many records the Laboratory has made for each unnamed batch, with their kinds, purposes, and dates.

**B3. What is not recorded publicly.** The public blockchain does not hold the contents of any intake record or COA, the Client's identity or any other party's, the Client's batch, lot, or tracking identifiers, or any test result. A fingerprint cannot be reversed to reveal the record it was computed from.

**B4. Who can see a COA.** A COA, including its PDF and the data recorded with it (such as the product, the batch or lot, the parties named on it, and the results), can be viewed by any person who has its verification link, its QR code, or its file. The Laboratory gives the link and QR code to the Client, and the Client decides with whom to share them. A QR code or link printed on a product's packaging or label makes the COA available to anyone who sees it. [The Laboratory will provide the COA and its link only to the Client and to persons the Client authorizes in writing, except as required by law or by its accreditation body.]

**B5. Batch history.** Any person who holds a COA's link can also see, for that COA's batch, how many intake records and COAs the Laboratory has recorded, and for each its kind, purpose, date, and whether it is current, replaced, withdrawn, or void. They cannot see the contents or results of any other record. [*Only if the Laboratory takes part in a state program that shares batch references across laboratories (spec 14.1):* Where the Laboratory participates in [the State program], batch references are derived with a key held by [the State authority], and a person holding a COA for a batch can also see the number, kinds, and dates of other participating laboratories' records for that batch, and which laboratory made each, but not their contents or results.]

**B6. Permanence; corrections and withdrawals.** Records on the public blockchain cannot be altered or deleted by the Laboratory, the service provider, or anyone else. If the Laboratory corrects a COA, the corrected COA names the one it replaces, and the original will show as replaced to anyone who checks it, with a link to the correction. If the Laboratory withdraws a COA or an intake record, it will show as withdrawn to anyone who checks it. The category of the reason (issued in error; sample or data invalid; withdrawn at a regulator's direction; duplicate; or other) is recorded publicly, and the reason's text is included in the COA's verification data, available to anyone holding its link. The Laboratory may stop serving a COA's file and data on request [or as these terms allow]; its fingerprint and status remain on the blockchain. [The Laboratory will notify the Client before it corrects or withdraws a COA, except where a regulator directs otherwise.]

**B7. What a verification shows.** A successful verification shows that the Laboratory recorded the COA, that it has not been altered since, when it was recorded, and whether it is current, replaced, or withdrawn. It does not show that the measurements are accurate, that a product in hand came from the tested batch, or that the sample was representative of the batch. [The Client will not represent a verification as more than this.]

**B8. Personal information.** Names of people that appear on a COA, such as its approvers, samplers, and the Client's contacts, are part of the COA and visible as clause B4 describes. They are not recorded on the blockchain except inside a fingerprint, which cannot be reversed. The Laboratory keeps intake records, COAs, and their files for [7] years from issue [or longer if the law requires], and handles personal information as described in [its privacy notice].

**B9. Raw data.** The Laboratory may record fingerprints of its instrument data and work records on the public blockchain in batches, to prove later that they have not changed. Those records do not identify the Client, a sample, or a result.

**B10. Audits and regulators.** The Laboratory may provide records relating to the Client's samples, including COAs, intake records, and raw-data fingerprints with their proofs, to its accreditation body, to auditors, and to regulators, where its accreditation or the law requires.

**B11. Continuity.** A COA's verification does not depend on the Laboratory's own servers: anyone holding its file, its link, or its saved verification data can check it against the public blockchain, including after the Laboratory stops using the service.

**B12. Client's agreement.** By submitting a sample, the Client agrees to the recording and publication described in clauses B1 to B11, and confirms that it has authority to agree for any other party named on the sample submission.

## Part C: acknowledgment on the sample submission form

> ☐ I have read [Lab name]'s notice on how it publishes certificates of analysis ([link or attached]). I understand that fingerprints of this sample's records are recorded on a public blockchain, that anyone with this sample's COA link can see the COA and the batch's record count and statuses, and that these records are permanent.
>
> Name: ____________________ &nbsp; Title: ____________________ &nbsp; Date: __________

## Part D: questions for counsel

1. **The standard.** Does recording fingerprints and the purpose code count as placing information "in the public domain" under ISO/IEC 17025:2017, 4.2.1? This template assumes it does. The clause number was checked against the standard's text on 2026-11-19.
2. **The purpose code and the retest rate.** Anyone can read, for a lab, how many records each unnamed batch has and with which purposes; anyone holding a COA sees the same for its batch, so a reader can see that a product's batch was retested (spec [6.3](../../SPEC.md#63-batch-reference), decision D5). Is the disclosure in B2 and B5 enough for a client's informed agreement, and does any state's rule on the confidentiality of test results limit it?
3. **Withdrawals.** The reason's category is public and its text is visible to link holders (B6). Should the lab's terms limit what it writes as a reason, or require notice to the client first?
4. **Who controls the link.** B4's bracketed sentence makes the lab responsible for not giving the link to others. Is that the right allocation, given that the client puts it on its packaging?
5. **Personal information.** Names on a COA are visible to link holders. Which state privacy laws apply to client contacts and samplers (for example the Texas Data Privacy and Security Act), and is a privacy notice required beside these terms?
6. **State programs.** The optional sentence in B5 applies only where a state runs shared batch references (spec 14.1). Should it be a separate consent?
7. **Liability.** B7 states what a verification shows. Should the lab's terms also limit its liability for reliance on a verification by people who are not its clients?
8. **Consent mechanics.** Is the acknowledgment in Part C, or acceptance of terms at the first submission, enough, and how should the lab handle clients who submitted samples before it adopted the service?
9. **The operator.** Where a vendor operates the service for the lab, does the lab need to name it, and do these terms need a matching clause in the vendor's agreement with the lab (the legal plan's terms of service, [legal-plan.md](legal-plan.md) section 6)?

## Appendix: what is public, field by field

What each kind of reader can see, from the system as built ([SPEC.md 10.3](../../SPEC.md#103-privacy-and-disclosure), [7.2](../../SPEC.md#72-data), [6.6](../../SPEC.md#66-proof-bundle)).

| Item | Anyone, from the blockchain | Anyone holding a COA's link | Never public |
|---|---|---|---|
| Intake record (sample received) | Its fingerprint, time, purpose code, batch reference; if withdrawn, the reason's category | For its batch: that it exists, its purpose, date, and status | Its contents: the client, the product, the tracking and lot identifiers, the sample's condition |
| COA | Its fingerprint and its PDF's fingerprint, time, purpose code, batch reference, the COA it replaces (by fingerprint); if withdrawn, the reason's category | The COA's data (product, batch or lot, tracking identifier, parties named, results, approvers), the PDF, the issuer's details, the withdrawal reason's text, the batch proof | Nothing more about it |
| Other records of the same batch | That the unnamed batch has so many records, with kinds, purposes, times, and statuses | Count, kind, purpose, date, and status of each | Their contents and results |
| Raw-data evidence | A fingerprint (a Merkle root) per batch of instrument runs, and its time | Fingerprints of the evidence the COA links, if any | File names, sizes, and contents, except in an audit package |
| The lab | Its signing address, its record counts by kind and purpose over time, the location of its public details | Its name, licences, and accreditations, from its public details | |
| The client | Nothing | What the COA itself says | |

The batch reference is computed with a key the client never sees, from the client's tracking identifier; knowing a tracking identifier does not let anyone find its records without a COA (threat T15, [SPEC.md 10.1](../../SPEC.md#101-threat-model)).
