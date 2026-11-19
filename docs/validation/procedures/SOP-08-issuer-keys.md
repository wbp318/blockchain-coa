# SOP-08 Issuer keys

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-08 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [Lab director] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

Control the keys behind [Lab name]'s identity on the chain: the issuer admin wallet the lab holds, the service's signer the lab authorizes, and the batch reference keys and their backups.

## Scope

| Key | Held by | Used for |
|---|---|---|
| Issuer admin wallet | The lab. Recommended: a 2-of-3 multi-signature wallet on hardware keys, one kept offline | Authorizing, ending, and invalidating signers; setting the lab's public details on the chain; transferring admin. A few times a year |
| The service's signing key | The operator's cloud key service, used only by the anchor worker | Sending the lab's records to the chain |
| Batch reference keys | The service's secret store, with the lab's offline backups | Turning tracking IDs into batch references |

Staff never handle cryptocurrency in daily work. The signer's gas balance is the operator's. Console accounts and API keys are in [SOP-02](SOP-02-user-access.md).

## Responsibilities

| Who | Does |
|---|---|
| [Lab director] | Owns this SOP; authorizes every use of the admin wallet |
| [Key holder 1], [Key holder 2] | Each holds one hardware key and signs admin transactions |
| [Offline key custodian] | Keeps the third key offline at [location] |
| Console administrators | Prepare changes in **Settings > Lab and blockchain**; download key backups |
| Operator | Runs the signing key; after an invalidation, re-attests the genuine records |

## Procedure

### Setting up the admin wallet

1. Set up, with the operator, a 2-of-3 multi-signature wallet whose three owners are hardware keys, on each chain the lab's issuer uses (Base for records, Ethereum for seals). Rehearse the whole procedure on the test networks first.
2. Give one key to [Key holder 1], one to [Key holder 2], and put the third offline in [location]. No one holds two. Each device's PIN and recovery words are kept apart from it.
3. Make a written record, signed by the key holders and a witness: date, people present, each hardware key's model and serial number, each owner address, the wallet address and threshold on each chain, and the registry address and issuer ID on each chain. Keep it at [location], with a copy offline.

### Using the admin wallet

The console never holds the admin key. For a change that needs it, the console shows the transaction in plain words with the fields to paste into the wallet: **Network**, **To**, and **Data**, with a value of 0 and nothing else.

1. [Lab director] authorizes the change, under change control ([SOP-01](SOP-01-validation-and-change-control.md)) unless it is an emergency ([SOP-09](SOP-09-incidents.md)).
2. Each signer checks the **Network**, that **To** is the registry address in the setup record, and that the plain-words description matches the change.
3. Two key holders sign; one sends. Sending costs a small network fee, paid by the account that sends; fund it as agreed with the operator.
4. The console's page updates once the anchor worker sees the transaction, usually within a minute ("Done: the blockchain has it").
5. Record what was changed, why, the transaction hash, who signed, and the date.

### The service's signer

1. **Settings > Lab and blockchain > The service's signer** shows its address and whether it is "Authorized from" a date, "Not authorized: records cannot be sent", or "Invalidated from" a date.
2. To authorize a new signer, send the call the console prepares under **Authorize the service's signer** (records chain). The operator supplies the same signer's call for the seal chain; send it the same way.
3. To end a signer normally, for example when changing operator, authorize the new signer first, then end the old one: under **When the signer must stop, or the admin changes**, choose **End the signer…**, check that **Signer address** is the old key's (it starts with the signer the service last reported), give the end time, and choose **Prepare the calls**. The console asks for a fresh code and prepares one call for each registry the signer is on (the records chain, the seal chain, and any chain the lab moved from). Send each from the admin wallet. Ending voids nothing.
4. Invalidating a signer voids everything it did from a chosen time, and it can never be authorized again. Use it only for misuse ([SOP-09](SOP-09-incidents.md)). Choose **Invalidate the signer…**, check that **Signer address** is the misused key's, give the last time the key is known to have been safe, confirm, and send each call the console prepares. Then tell the operator, who re-attests the genuine records with a new signer.
5. To hand the issuer admin role to a new wallet, choose **Hand over the admin role…** and give the new address. Send each call from the current admin wallet; nothing changes until the new wallet accepts (`acceptIssuerAdmin`). Record who holds the new wallet's keys.
6. The console prepares these calls and never sends them: the service never holds the admin key. Each preparation is in the audit log.

### The lab's public details

1. **Settings > Lab and blockchain > The lab's public details** holds what readers' verifiers show about the lab: legal name, name readers see, licenses, accreditations, and contact email.
2. To change them (for example a renewed accreditation), choose **Change the details**, then **Prepare the change**. Send the call shown under **Set the new details on the blockchain**. The new details apply once the chain has them.
3. The fingerprint should show "On the blockchain". "The blockchain has a different one" is an incident ([SOP-09](SOP-09-incidents.md)).

### Batch reference keys: backups

1. Once a key is in use, an administrator chooses **Download a backup** beside it under **Batch reference keys**, enters a passphrase of at least 12 characters twice, and chooses **Download the backup**. It asks for a fresh code, and the download is in the audit log.
2. Keep the file offline at [location A], and the passphrase apart from it at [location B], with [a different custodian]. One without the other is useless, and the passphrase cannot be reset.
3. Record the key ID, date, file name, both locations, and who made it, in [key backup register].
4. If the service loses a key's secret, the operator restores it from the backup. Hand over the file and passphrase as [controlled handover], and record it.

### Batch reference keys: replacing one

1. Replace the key in use when it may have been exposed. Someone holding it could count the lab's records per batch; nothing can be forged with it.
2. Choose **Replace the key in use**, then **Make the new key**. The console prepares the lab's details with the new key. Send that change from the admin wallet; the new key starts once the chain has it, and the old one keeps working until then.
3. Back up the new key as above.

### Batch reference keys: declaring one lost

1. Only when neither the service nor any backup has the key's secret. If a backup exists, the operator restores it instead.
2. [Lab director] approves in writing. An administrator chooses **Declare lost**, types the key's ID, and chooses **Declare it lost**. This is public and permanent: every reader of the lab's COAs is warned that a batch's history may be split.
3. If it was the key in use, a new key takes over at once. Send the lab's new details from the admin wallet straight away: until the chain has them, readers cannot check the history of batches first seen in the meantime.

### An admin wallet key lost or stolen

1. One key lost or exposed: one key alone can authorize nothing. Use the other two to replace it in the wallet's owner list, and update the setup record. Check the dashboard for signer or admin changes the service did not make.
2. Two keys lost: signer management is frozen; records already made stay valid. Two keys stolen: whoever holds them controls the issuer. Recovery is a new issuer ID, announced through the lab's domain and its regulator; the old one's history stays readable. Follow [SOP-09](SOP-09-incidents.md) with the operator.

## Records

| Record | Where | Kept |
|---|---|---|
| Admin wallet setup record | [location], copy offline | For the life of the issuer, then [7 years] |
| Each use of the admin wallet | [key log] | As above |
| Key backup register and declarations of loss | [key backup register] | As above |
| Key changes and backup downloads | The system's audit log, and the public chain | As the system keeps it; the chain for good |

## References

- ISO/IEC 17025:2017: 7.11.3 (data safeguarded against tampering and loss), 6.2 (authorization of personnel), 6.6 (externally provided services), 8.4 (records).
- [SPEC.md 10.2](../../../SPEC.md#102-keys), [SPEC.md 7.3](../../../SPEC.md#73-signers-void-actions-and-re-attestation), [SPEC.md 6.3](../../../SPEC.md#63-batch-reference), [SPEC.md 5.1](../../../SPEC.md#51-organizations-and-deployment), [SPEC.md 9.1](../../../SPEC.md#91-lab-console); threats T10 and T11 in [SPEC.md 10.1](../../../SPEC.md#101-threat-model).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
