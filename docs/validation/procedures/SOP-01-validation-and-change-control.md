# SOP-01 Validation and change control of Verified COA

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-01 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [QA manager] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

How [Lab name] validates Verified COA before using it to issue reports, keeps it validated through each release and each change to its configuration, reviews it once a year, and handles deviations.

## Scope

The deployment [Lab name] uses: the lab console, the service behind it run by [operator], the public verifier at [verification address], `coa-agent` on the lab's computers, and the lab's settings in the console. The lab's LIMS and report tool are validated under [the lab's software validation procedure].

## Responsibilities

| Who | Does |
|---|---|
| [QA manager] | Owns this procedure; reviews each qualification report and release assessment; keeps the records |
| [Validation analyst] | Runs the qualification and records the results |
| [Lab director] | Approves the system for use, each release, and each configuration change |
| [Operator] | Supplies the validation pack and change log for each release, and gives notice before a release reaches the lab's deployment, as the lab's agreement with it says |

## Procedure

### Initial validation

1. Write down the intended use: which steps of the reporting path the system covers (intakes, COA publication, raw-data evidence, audit packages), the jurisdiction profile in use, and which optional parts the lab will not use (for example `coa-agent watch-coas` or automatic publishing).
2. Get the validation pack for the release deployed: the overview ([README.md](../README.md)), the user requirements UR-01 to UR-45 with the tests traced to each ([requirements.md](../requirements.md)), and the traceability matrix with each test's result in that release's CI run. Check that the pack's release is the deployed release.
3. Review each requirement against the intended use and mark it relevant or not. Add any requirement of the lab's own, with how the lab will test it.
4. Review the jurisdiction profile. It decides what the console asks for and cites the rules it comes from ([SPEC.md 9.9](../../../SPEC.md#99-jurisdiction-profiles)). Confirm it matches the lab's reading of its rules. A profile is reviewed by a lawyer or the regulator before a lab relies on it.
5. Record the configuration baseline. An administrator copies from **Settings**:
   - **Organization**: the jurisdiction profile, "Keep records for (years)", and whether automatic publishing is on;
   - **Lab and blockchain**: the lab's public details and their fingerprint, the service's signer and its status, and the batch reference keys and their status;
   - **Users** and **API keys**: every account with its roles, and every key with its scopes.

   Add the registry address and issuer ID from the issuer setup record ([SOP-08](SOP-08-issuer-keys.md)), and the `coa-agent` version and settings on each computer ([SOP-06](SOP-06-raw-data-evidence-and-lab-agent.md)).
6. Run the qualification on the lab's own deployment, as [qualification.md](../qualification.md) describes (`coa-agent qualify`). It signs in as a person holding the Sample receiver, Publisher, Approver, and Auditor roles ([SOP-02](SOP-02-user-access.md)), exercises the whole flow, and writes a dated report. It makes real records on the public chain under the lab's issuer, with the purpose QA, and withdraws its test COA at the end. Those records stay on the chain for good and count in the lab's public record totals, so run it only when this SOP calls for it, at a time [QA manager] agrees.
7. Review the report. Every step must pass. A step that fails is a deviation (below): fix the cause, then run the qualification again.
8. Write a validation summary: the intended use, the pack's release, the requirements review, the configuration baseline, the qualification report, the deviations and how each was closed, and the statement that the system is approved for use from [date]. [Validation analyst] signs as performer, [QA manager] as reviewer, [Lab director] as approver.
9. Train staff in SOP-02 to SOP-09 and record the training before giving anyone a role ([SOP-02](SOP-02-user-access.md)).
10. Issue no COA to a client with the system until steps 1 to 9 are done.

### Accepting a new release

1. On notice of a release, read its entry in the change log ([CHANGELOG.md](../../../CHANGELOG.md)). Its validation impact says whether a lab must re-run the qualification.
2. Assess the release against the intended use and the baseline: requirements added or changed, pages or steps the SOPs name, and changes to the jurisdiction profile. Record the assessment.
3. Re-run the qualification when the change log requires it, or when the assessment finds a change that affects the lab's use.
4. Confirm the qualification report shows the deployed verifier matches the build hash in the release notes (requirement UR-24).
5. Where the release changes a page or step an SOP names, revise the SOP and train staff before they use the release.
6. [Lab director] approves the release for use. Keep the assessment, any qualification report, and the change log entry together.
7. If a release reaches the lab's deployment before it is approved, record a deviation. [QA manager] decides whether issuing continues while it is assessed.

### Changes the lab makes

A change to the configuration is validated before it is used, as a release is. This includes: the jurisdiction profile; turning automatic publishing on or off ([SOP-02](SOP-02-user-access.md)); the retention period; the lab's public details; authorizing or ending a signer, or replacing a batch reference key ([SOP-08](SOP-08-issuer-keys.md)); `coa-agent` on a new computer, or a new folder or option on one; and a new report template that prints the QR code, or a new stamped layout ([SOP-04](SOP-04-issuing-a-coa.md)).

1. Describe the change and why, on [change request form].
2. Assess its effect and decide which checks to repeat: the whole qualification, some steps of it, or a documented test of the changed part.
3. [Lab director] approves before the change is made.
4. Make the change, run the checks, update the baseline, and close the request. Settings changes appear in the audit log as "changed the organization's settings"; the annual review compares them with the change requests.

### Annual review

Each [month], [QA manager] reviews:

1. Releases accepted since the last review, and their records.
2. Deviations and incidents ([SOP-09](SOP-09-incidents.md)) and their corrective actions.
3. The quarterly access reviews ([SOP-02](SOP-02-user-access.md)) and audit trail reviews ([SOP-07](SOP-07-audit-trail-review-and-audit-packages.md)).
4. The configuration in **Settings** against the baseline, and the audit log filtered to **Settings** against the change requests.
5. Whether the intended use or the lab's rules have changed, and whether the SOPs still match the console.

The review concludes that the system stays validated, or names what must be done: a qualification run, an SOP revision, or a configuration change. [Lab director] signs it.

### Deviations

A deviation is a qualification step that fails; the system behaving otherwise than a requirement in [requirements.md](../requirements.md) says; a release or configuration change used before approval; or a broken audit-log hash chain or critical alert ([SOP-07](SOP-07-audit-trail-review-and-audit-packages.md)).

1. Record it in [deviation log]: date, who found it, what was seen, the release, and the evidence (the report, screenshots, `coa-verify --json` output).
2. Find the COAs and intakes it may affect, from the COAs list and the audit log.
3. Tell the operator when the cause may be in the system.
4. Decide the immediate action: continue, stop using the affected part, or stop issuing.
5. Handle affected COAs under [SOP-05](SOP-05-corrections-withdrawals-unpublishing.md) and [SOP-09](SOP-09-incidents.md).
6. Investigate and correct under [the lab's corrective action procedure]. [QA manager] closes the deviation when the correction is verified.

## Records

| Record | Where | Kept |
|---|---|---|
| Validation summary, requirements review, configuration baseline and its updates | [quality system] | [7 years] after the last COA issued under them |
| Signed qualification reports | [quality system] | As above |
| Release assessments with their change log entries | [quality system] | As above |
| Change requests | [quality system] | As above |
| Annual reviews | [quality system] | [7 years] |
| Deviation records | [deviation log] | [7 years] |

## References

- ISO/IEC 17025:2017: 7.11.2 (validation before use, and of changes, including configuration), 7.11.3 (integrity; failures and corrective actions recorded), 7.11.4 (a system run by an external provider), 6.6 (externally provided services), 7.10 (nonconforming work), 8.7 (corrective actions), 8.3 and 8.4 (document and record control).
- [SPEC.md 13](../../../SPEC.md#13-testing-and-validation), [SPEC.md 9.9](../../../SPEC.md#99-jurisdiction-profiles), [SPEC.md 10.4](../../../SPEC.md#104-regulatory-alignment).
- The validation pack: [README.md](../README.md), [requirements.md](../requirements.md), [qualification.md](../qualification.md), [CHANGELOG.md](../../../CHANGELOG.md).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
