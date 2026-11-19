# RB-05 Rotate a VRF key

Replace a lab's batch reference key, and keep its keys safe: back one up, restore one the secret store has lost, or, when nothing has it any more, declare it lost. The VRF key turns a batch's tracking ID into the unreadable batch reference on the chain, so that anyone holding one of its COAs can see the batch's history and nobody else can ([SPEC.md 6.3](../../SPEC.md#63-batch-reference), [SPEC.md 10.2](../../SPEC.md#102-keys)). Someone who stole it could count the lab's records per batch; nothing can be forged with it. Every change of key is published in the lab's issuer document, so readers' verifiers know which keys to accept, and a new key starts making references only once the document listing it is on the chain.

## When to use it

| Case | Part |
|---|---|
| The key may have been exposed, or the lab replaces it on a schedule of its own | A, rotate |
| A key has started making references and has no offline backup yet | B, back up |
| The service cannot read a key's secret from the secret store | C, restore |
| Neither the secret store nor any backup has a key's secret | D, declare lost |

## Who does it

| Who | Does | Needs |
|---|---|---|
| Lab admin | Rotates, backs up, and declares lost in the console; sends the new issuer document from the wallet | The console's `admin` role and a fresh code for each; the wallet on the records chain |
| Lab director | Approves declaring a key lost, in writing ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md)) | |
| Backup custodians | Keep each backup file offline and its passphrase apart from it | [SOP-08](../validation/procedures/SOP-08-issuer-keys.md), "Batch reference keys: backups" |
| Operator | Restores from a backup; can also rotate, back up, and declare lost from the command line | The gateway's container, which holds the secret store's settings ([README](README.md#where-the-operators-commands-run)) |

## Preconditions

- The lab's issuer document is on the chain. Before it is, a new key simply waits and the lab's first document lists it.
- No other key is waiting. Only one key may wait for the chain at a time.

## Part A: rotate

1. **The lab admin makes the new key.** In the console, **Settings > Lab and blockchain**, **Batch reference keys**, **Replace the key in use**, then **Make the new key**. It asks for a fresh code. The new key is listed as "New, waiting for the blockchain", and the old one keeps making references. The console prepares the lab's details with the new key listed as active and the old one as retired.

   The operator's equivalent, in the gateway's container ([apps/api/src/cli.ts](../../apps/api/src/cli.ts)):

   ```bash
   node --conditions=source apps/api/src/cli.ts vrf-key:rotate --org example-lab
   ```

   It prints `VRF key <new id> waits to replace <old id>` and the `setIssuerMetadata` call the admin sends, or, for a lab with no document yet, that the first document will list it. `--key-id` names the new key; by default it is `vrf-` and the date, numbered `-2` and on when that id is taken. It refuses while another key waits: `key <id> is already waiting for the blockchain; publish the lab's details first`.

2. **The lab admin sends the new details** from the wallet: the call under **Set the new details on the blockchain**, in **The lab's public details** on the same page.

3. **The worker activates them.** When it sees the document's hash on the chain it makes the document active, and the new key starts making references for new tracking IDs while the old one retires. No one switches it by hand.

4. **Back up the new key** (Part B).

The retired key keeps its secret: every bundle carries a batch proof under each key that is not lost, so the service still signs with it ([SPEC.md 10.2](../../SPEC.md#102-keys), "Rotation"). Never remove a retired key's secret.

### Check that it worked

- **Batch reference keys** lists the new key "In use" and the old one "Retired", each as the published details say.
- A COA from a batch first seen before the rotation, and one from a batch first seen after it, both verify: `coa-verify <link> --rpc <endpoint 1> --rpc <endpoint 2>` gives VALID with the batch proof passing.
- `coa-verify issuer <verification host> --rpc <endpoint 1> --rpc <endpoint 2>` passes.

A bundle a reader saved before the rotation has no proof under the new key. Once the new document is on the chain it fails `batch.proof` until it is fetched again ([SPEC.md 10.2](../../SPEC.md#102-keys)). Tell labs whose clients archive bundles.

### Back out

Before step 2, nothing has changed for readers: the old key keeps working and the new one waits. A waiting key cannot be withdrawn; if the change is not wanted, leave the details unsent, and the next rotation is refused until they are sent. After step 3 the rotation is public; to change again, rotate again.

## Part B: back up

1. **In the console** (the normal way): beside the key under **Batch reference keys**, **Download a backup**, a passphrase of at least 12 characters twice, **Download the backup**. It asks for a fresh code. The browser saves an encrypted file; the secret never reaches the browser unencrypted.
2. **Keep it** as [SOP-08](../validation/procedures/SOP-08-issuer-keys.md) says: the file offline in one place, the passphrase in another, with a different custodian, and an entry in the key backup register.

The operator's equivalent writes the file on the machine the command runs on, and never overwrites one. In a container that file is lost when the container restarts, so prefer the console.

```bash
read -rs VCOA_BACKUP_PASSPHRASE && export VCOA_BACKUP_PASSPHRASE
node --conditions=source apps/api/src/cli.ts vrf-key:backup --org example-lab --key-id vrf-20270105 --out vrf-20270105.json
unset VCOA_BACKUP_PASSPHRASE
```

The file is the document [SPEC.md 10.2](../../SPEC.md#102-keys) defines (`type` `vrf-key-backup`): the secret encrypted with AES-256-GCM under a key derived from the passphrase with scrypt, every other member bound in, so a relabelled backup does not open.

## Part C: restore

Use this when the secret store has lost a key's secret, for example after a storage problem ([RB-06](RB-06-restore.md)). A key with a backup is restored, never declared lost.

1. **Get the backup and its passphrase** from their custodians, as [SOP-08](../validation/procedures/SOP-08-issuer-keys.md) says ("controlled handover"), and record the handover.
2. **Restore it** in a shell in the gateway's container (`--command bash`). The file goes in by pasting, since nothing copies a file into a container; the passphrase is read without echo, so it appears in no command line or history:

   ```bash
   cat > /tmp/vrf-backup.json      # paste the backup's JSON, then Ctrl-D
   read -rs VCOA_BACKUP_PASSPHRASE && export VCOA_BACKUP_PASSPHRASE
   node --conditions=source apps/api/src/cli.ts vrf-key:restore --org example-lab --in /tmp/vrf-backup.json
   rm /tmp/vrf-backup.json; unset VCOA_BACKUP_PASSPHRASE
   ```

   It prints `restored VRF key <id>`. It refuses a backup of another issuer or another key, a wrong passphrase, and a key already declared lost: readers have been told that key is lost.
3. **Return the backup** to its custodians.

This way of getting the file into the container has not been run on staging yet.

### Check that it worked

Batch references work again: a new intake with a tracking ID is accepted and recorded, and a COA's link opens in the verifier with its batch proof passing.

## Part D: declare lost

Only when neither the secret store nor any backup has the key's secret. It is public and permanent: every reader of the lab's COAs is warned that a batch's history may be split.

1. **The lab director approves** in writing.
2. **The lab admin declares it** in the console: **Declare lost** beside the key, type the key's id, **Declare it lost**. It asks for a fresh code. The operator's equivalent asks for no confirmation, so check the key id twice:

   ```bash
   node --conditions=source apps/api/src/cli.ts vrf-key:lost --org example-lab --key-id vrf-20270105
   ```

   It prints `VRF key <id> is lost`, and, if it was the key in use, which key is now in use, then the call the admin sends.
3. **The lab admin sends the new details at once.** The loss takes effect in the service at once, and if it was the key in use, a waiting key, or else a new one, takes over at the same moment, so recording never stops. Until the chain has the new document, batches first seen in the meantime fail `batch.proof`.
4. **Back up the key now in use** (Part B), if it is new.

## What is recorded

- Audit log: `vrf-key.rotate` (the new key and the one it replaces), `settings.issuer-metadata.prepare`, the worker's `settings.issuer-metadata.activate`; `vrf-key.backup` for each backup, by the user or `operator`; `vrf-key.restore`; `vrf-key.lost`.
- Alerts: `metadata-changed`, as info, when the new document's hash reaches the chain.
- Outside the application: the backup register and the handover record ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md)).

## References

- [SPEC.md 6.3](../../SPEC.md#63-batch-reference), [SPEC.md 6.5](../../SPEC.md#65-issuer-identity) (`vrfKeys` in the issuer document), [SPEC.md 10.2](../../SPEC.md#102-keys) ("VRF keys in practice").
- [SOP-08](../validation/procedures/SOP-08-issuer-keys.md), the lab's side; [apps/console/src/pages/vrf-keys.tsx](../../apps/console/src/pages/vrf-keys.tsx); [apps/api/src/vrf-keys.ts](../../apps/api/src/vrf-keys.ts).
- Tests: [apps/api/test/vrf-rotation.test.ts](../../apps/api/test/vrf-rotation.test.ts), "the new key waits while the old one signs; once the document is active, it signs" and "the key in use: a replacement signs at once, and the document says lost"; [apps/api/test/vrf-keys.test.ts](../../apps/api/test/vrf-keys.test.ts), "puts the secret back, so batch references work again; audited" and "refused: another issuer's backup, another key's, and a key declared lost"; [tests/e2e/specs/console-lab.spec.ts](../../tests/e2e/specs/console-lab.spec.ts), "the administrator replaces the batch reference key; earlier COAs still prove their batch" and "an administrator downloads an encrypted backup of a batch reference key"; [apps/worker/test/scenarios.test.ts](../../apps/worker/test/scenarios.test.ts), "T6: every sample of a batch gets one reference, however it is typed and across a key rotation".
