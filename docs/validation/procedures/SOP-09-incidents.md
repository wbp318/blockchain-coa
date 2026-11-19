# SOP-09 Incidents involving Verified COA

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-09 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [QA manager] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

Respond to an incident involving Verified COA, tell the people who must know, and record it with its corrective action.

## Scope

A COA reported as not verifying or looking forged; suspected misuse of the signing key or the admin wallet; a record delayed or failed; a mistaken COA that reached a client; and other faults the system reports. Complaints and nonconforming work in general follow [the lab's complaints procedure] and [the lab's nonconforming work procedure].

## Responsibilities

| Who | Does |
|---|---|
| [QA manager] | Leads each incident; keeps the record; closes it |
| Approvers | Correct or withdraw affected COAs ([SOP-05](SOP-05-corrections-withdrawals-unpublishing.md)) |
| [Lab director] | Decides on notices to clients and regulators; authorizes use of the admin wallet |
| Operator, at [contact], within [response time] | Investigates the service; invalidates and re-attests with the lab after misuse |

## Procedure

Open a record in [incident log] at once: date and time, who reported it, what was seen, the COA or intake IDs, and the evidence.

### A COA reported as not verifying, or as forged

1. Ask for what the reporter holds: the link or QR code, or the file exactly as they received it (not a screenshot, a printout, or a re-saved copy), and where they got it.
2. Check it in the verifier at [verification address]: open the link, or drop the file. Check it again with `coa-verify` on [QA workstation], keeping the `--json` output:

   ```
   coa-verify <link> --rpc <endpoint 1> --rpc <endpoint 2>
   coa-verify <file.pdf> --base-url <verification address> --rpc <endpoint 1> --rpc <endpoint 2>
   ```

3. Find the lab's COA by its report number under **COAs**. Compare the file's SHA-256 (in PowerShell, `Get-FileHash <file> -Algorithm SHA256`) with the fingerprint under **Files** on the COA's page.
4. Act on the verdict:

| Verdict | Means | Response |
|---|---|---|
| Authentic and current | The lab recorded this exact COA and it stands | Tell the reporter. Remind them to compare the product, batch, and tracking ID with the label: a genuine COA can be attached to the wrong product |
| Authentic, but replaced | Genuine, since corrected | Point them to the correction |
| Withdrawn by the lab | Genuine, since withdrawn | Confirm it must not be used |
| Recording in progress | The lab's service says it is being recorded; not verified yet | Check it in the console; see "Recording delayed or failed" |
| Does not match the lab's record | Something differs from what the lab recorded | Treat it as altered until shown otherwise |
| Not on record | No record of this exact file | A re-saved or printed copy never matches: ask for the original. If its content differs from the lab's COA, or the lab has no such COA, it is altered or fabricated |
| Could not check | The chain or the lab's domain could not be read, or endpoints disagreed | Try again with other endpoints; if it persists, tell the operator |

5. A QR code that opens a site other than [verification address] is not the lab's verifier, whatever the page says.
6. For an altered or fabricated COA: tell the reporter not to rely on it; tell the client whose product it names; tell the regulator where the lab's rules require it; and keep the file and where it was found.

### Suspected misuse of the signing key

The worker raises an alert, on the dashboard and to the operator, for: a record, revocation, or re-attestation the service did not make; a signer or admin change the service did not request; and an hour with at least 50 intakes and COAs and more than five times the past week's hourly rate (the signing key may be misused).

1. Tell the operator at once.
2. With the operator, establish from the service's database and audit log which records the service made, and when the misuse began. Which records are genuine is decided from the service's own records, not from the chain.
3. [Lab director] authorizes, and the key holders invalidate the signer from that time on both chains ([SOP-08](SOP-08-issuer-keys.md)). Everything it did from then on is void for every reader, and stays visible as void. Nothing before that time changes.
4. Authorize a new signer ([SOP-08](SOP-08-issuer-keys.md)). The operator re-attests the genuine records from the void window with it; they keep their original times.
5. Check a sample of affected COAs in the verifier, and tell the clients whose COAs were affected.
6. An admin change or signer the lab did not make means the admin wallet may be compromised: follow [SOP-08](SOP-08-issuer-keys.md).

### Recording delayed or failed

1. A COA showing "Approved, recording", or an intake showing "Recording", for more than [15 minutes]: check **Being recorded** and **Alerts** on the dashboard. The operator is alerted when a record has waited 15 minutes. Ask the operator for the cause and when it will clear.
2. Issuing does not wait for the chain: the COA can still be delivered ([SOP-04](SOP-04-issuing-a-coa.md)), and readers see "Recording in progress". If it is not recorded within 24 hours of its issue time, readers' verifiers stop showing it as in progress and its check fails until it is recorded. Tell the client if that happens.
3. "Failed to record" means the chain refused the record; the operator has been alerted. Do not deliver the COA, and tell the client if it was already delivered. Once the operator gives the cause, issue the COA again as a new draft ([SOP-04](SOP-04-issuing-a-coa.md)). A failed intake cannot be used: record a new one ([SOP-03](SOP-03-sample-intake.md)).

### A mistaken COA reached the client

1. Tell the client at once to stop using it.
2. Correct or withdraw it ([SOP-05](SOP-05-corrections-withdrawals-unpublishing.md)).
3. Find the cause under [the lab's nonconforming work procedure], and check other COAs that could share it: same template, analyst, or run.

### Other faults

- The **Audit log** says its hash chain is broken: tell the operator at once, and record a deviation ([SOP-01](SOP-01-validation-and-change-control.md)).
- **The lab's public details** show "The blockchain has a different one": readers' verifiers fail the lab's identity check until it is fixed. If no one at the lab sent a change, treat it as misuse of the admin wallet.

### Telling people

| Whom | When | How |
|---|---|---|
| Operator | Every incident involving the system | [contact], within [N hours] |
| Client | Its COA is affected | In writing, within [N days] |
| Regulator | Where the state's rules or the lab's license require it | [rule, contact] |
| Accreditation body | Where its rules require it | [contact] |

### Closing the incident

1. Record the cause, the COAs affected, the actions, and who was told.
2. Raise a corrective action under [the lab's corrective action procedure], and check later that it worked.
3. [QA manager] closes the record.

## Records

| Record | Where | Kept |
|---|---|---|
| Incident record, with verifier and `coa-verify` output, files, and alerts | [incident log] | [7 years] |
| Notices to clients and regulators | [incident log] | [7 years] |
| Corrective actions | [corrective action log] | [7 years] |

## References

- ISO/IEC 17025:2017: 7.9 (complaints), 7.10 (nonconforming work), 8.7 (corrective actions), 7.11.3 (system failures and actions recorded), 7.8.8 (amendments to reports), 4.2 (confidentiality).
- [SPEC.md 6.7](../../../SPEC.md#67-verification-algorithm), [SPEC.md 7.3](../../../SPEC.md#73-signers-void-actions-and-re-attestation), [SPEC.md 9.3](../../../SPEC.md#93-anchor-worker), [SPEC.md 9.5](../../../SPEC.md#95-cli-and-audit-package), [SPEC.md 10.1](../../../SPEC.md#101-threat-model), [SPEC.md 3.3](../../../SPEC.md#33-what-a-successful-verification-proves-and-what-it-does-not); scenario S8 in [SPEC.md 4](../../../SPEC.md#4-users-and-core-scenarios).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
