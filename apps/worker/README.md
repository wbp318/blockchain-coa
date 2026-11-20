# @vcoa/worker

The anchor worker (spec 9.3): it turns the outbox (`chain_ops`) into registry transactions, and it
is the only component that uses the signing key. Proprietary (spec section 12).

## Run it

```powershell
$env:PGLITE_DIR = ".data/pglite"            # or DATABASE_URL
$env:CHAINS = "31337=http://127.0.0.1:8545"  # chain id = RPC URL, comma-separated
pnpm --filter @vcoa/worker signer:create --org demo-lab   # development key; prints the setSigner call
pnpm --filter @vcoa/worker start
```

Also `FEE_CAP_GWEI` (`8453=0.5`), `EVENTS_FROM_BLOCK` (the registry's deployment block per chain),
`KEY_SERVICE` and `AZURE_KEY_VAULT_URL` (or `AWS_REGION`) for the key service, the secret store as the API reads it (`SECRETS_MASTER_KEY` or
`SECRETS_DIR`, and `STORAGE_*`), and `INTERVAL_MS` (default 2000).

## The signing key

In production each organization's signing key is a secp256k1 key in the cloud key service, which
only the worker's identity may use and which never leaves it (spec 10.2). The chosen deployment is
Azure (owner input O4): an HSM-backed key in Key Vault (`kty` EC-HSM, curve P-256K, signing with
ES256K). AWS KMS (`ECC_SECG_P256K1`) works the same way with `KEY_SERVICE=aws`. Make the key, then
register it by its Key Vault name (or KMS id or ARN):

```powershell
$env:AZURE_KEY_VAULT_URL = "https://<vault>.vault.azure.net"
pnpm --filter @vcoa/worker signer:register-kms --org demo-lab --key-id vcoa-signer
```

The address comes from the key's public key. `KmsSigner` ([src/kms-signer.ts](src/kms-signer.ts)) hashes each
transaction, has the service sign the digest, makes `s` low (EIP-2), and finds the recovery id by
recovering its own address; the worker refuses a key whose address is not the one registered. The
Key Vault adapter signs with the key version it first read, so a new version made in the vault never
changes the address unnoticed, and sends its token only to the vault's own host over HTTPS. Its
tests run against stand-ins on localhost: the real AWS SDK against a KMS stand-in, the Key Vault
REST calls against a vault stand-in, and a record signed through each on a local chain.

`signer:create` is for development: a key in the secret store. Either command prints the
`setSigner` call the issuer admin sends from their own wallet before anything is recorded, and each
refuses an organization that already has an active signer on that chain.

## What one tick does, per organization

Each operation in the outbox (`chain_ops`) moves through these states; the intake or COA it
records follows it (`approved → recorded`, and back if a reorganization drops its block):

```mermaid
stateDiagram-v2
  [*] --> queued: the API approves a COA, records an intake, or revokes
  queued --> submitted: signed and broadcast in a recordBatch
  queued --> confirmed: the pre-check finds it already recorded identically
  queued --> failed: recorded differently, or the registry would revert it
  submitted --> confirmed: receipt
  submitted --> queued: its nonce was used by another transaction
  confirmed --> queued: the block's hash changed, a reorganization
  confirmed --> finalized: the chain's finalized block has passed it
  finalized --> [*]
  failed --> [*]
```


1. **Confirm.** For the transaction in flight: a receipt settles it (and any earlier transaction at
   the same nonce becomes `replaced`). A transaction the node has never seen is broadcast again
   from its stored signed bytes, so a crash between signing and sending loses nothing. One not
   mined within `resendAfterSeconds` is re-signed at the same nonce with a fee at least 25% higher,
   within the cap. If the signer's nonce was used by some other transaction, the batch is re-queued
   and a critical alert raised.
2. **Watch confirmed blocks.** If a confirmed operation's block hash has changed, the operations are
   re-queued, their `chain_records` rows removed, and intakes and COAs moved back
   (`recorded → queued` or `approved`); they are sent again. Once the chain's finalized block
   passes them, they become `finalized`.
3. **Send.** Under a database lock, with nothing in flight for this signer: take queued operations
   in order (record operations together, up to 50 and up to the first revocation; a revocation
   alone) once the oldest has waited 5 seconds or the batch is full. The batch also ends before a
   COA whose intake is in it, so the intake lands in an earlier block (`intake.timing`). Then:
   - pre-check each against the chain, confirming any already recorded identically without a
     transaction, and failing one recorded differently;
   - check the fee against the cap; above it, everything waits and a `fee-cap` alert is raised;
   - simulate; if the batch would revert, add the operations one at a time, in order, to find each
     one that causes it, and mark only those `failed` (`InvalidSupersedes`, `AlreadyRecorded`, ...).
     A signer the issuer has not authorized is a setup problem, not a failure: operations wait;
   - check the balance can pay; then sign with the nonce read from the chain, store the
     transaction in `chain_txs`, mark the operations `submitted`, write the audit entry, commit,
     and broadcast.
4. **Balance.** Alert when the signer's balance covers fewer than 14 days at the trailing 7-day
   spend.
5. **Registry events.** Read the issuer's events since the last block read; alert on any record,
   revocation, re-attestation, signer, admin, or metadata change in a transaction the service did
   not send. A metadata change whose hash does not match the active document is critical.

Several worker processes may run against one database: sending and resending take the same
transaction-scoped advisory lock per organization and chain, so there is never more than one
transaction in flight per signer; a nonce is declared dropped only after a second look for a
receipt; and re-queues touch only rows still in flight, so two workers never act twice.

A failure in one organization is logged and never stops the others. Every transaction signed is an
audit entry (`chain.send`); so are failures (`chain.op.fail`) and re-queues (`chain.op.requeue`).
Business states move only with conditional updates, so a revocation requested while a record is in
flight is never overwritten.

## A lab's issuer (spec 7.4; runbook RB-02)

The lab registers its own issuer from its own wallet; the service never holds the admin key.
Before the organization exists, the operator prints the call and reads back the result, needing
only `CHAINS`, no database:

```powershell
node --conditions=source src/cli.ts issuer:register-call --chain 84532 --registry <address>
node --conditions=source src/cli.ts issuer:registered --chain 84532 --tx <hash> --registry <address>
```

The first refuses an address that does not hold the registry on that chain, where the admin's
transaction would succeed and register nothing. The second prints the issuer id, its admin, and the
block, warns if the admin is a single key rather than a wallet contract, and exits 1 until the block
is final, since a reorganization could change the id.

## The Ethereum seal (spec 8.5; plan P8.6)

An organization seals once its sealer is set: `pnpm --filter @vcoa/db org:sealer --slug <s>
--chain <seal chain id> --registry <addr> --issuer <its issuer there> --from-block <the block its
issuer was registered on the records chain>`, after the lab's admin has registered that issuer on
the seal chain and authorized the service's signer there; `signer:add-chain --org <s> --chain <id>`
puts the same key behind both chains (spec 10.2) and prints that `setSigner` call.

Then, once a period (`sealIntervalSeconds`, default a day, aligned to 00:00 UTC; hourly at the
shortest), the worker reads every log the registry emitted for the issuer in finalized blocks since
the last seal (or since `--from-block`), builds the seal document (8.5) chained to the last one,
stores it with its leaf list (`seals`, `seal_leaves`), and queues a `record` of kind Seal for the
seal chain. A range with no events makes no seal and is absorbed into the next; a seal not yet
recorded holds back the next, so the chain of seals is recorded in order. The organization then runs
a second time as its own sealer on the seal chain, through the same outbox (`chain_ops.chain_id`
names the chain): its operations are its seals, which move `seals.state` to recorded and finalized,
and its registry events raise alerts but never change what the console shows of the records chain.
The API publishes recorded seals and puts a seal proof in each covered record's bundle.

```mermaid
flowchart LR
  logs["The issuer's registry logs<br/>on the records chain, in finalized<br/>blocks since the last seal"] --> leaves["One leaf per log:<br/>block, time, index, topics, data"]
  leaves --> root["Merkle root<br/>RFC 6962"]
  prev["The previous seal's hash"] --> doc
  root --> doc["Seal document<br/>issuer · fromBlock · toBlock<br/>count · root · prev"]
  doc --> store[("seals and seal_leaves<br/>state queued")]
  store --> outbox["A record of kind Seal<br/>in the outbox, for the seal chain"]
  outbox --> eth["Recorded on the seal chain<br/>by the lab's own sealer issuer"]
  eth --> proof["Each covered record's bundle<br/>gets a seal proof: the seal, its log,<br/>its position, the audit path"]
  proof --> reader["The verifier shows<br/>Sealed into Ethereum"]
```

Anyone can rebuild a seal's root from the records chain and compare (`coa-verify seal`); with every
seal and its published leaf list, an issuer's whole history can be replayed without the records
chain (spec 8.5).

## Monitoring and alerts (spec 9.3, 11; plan P8.7)

Every tick, each alert not yet reported is written once to the structured log as JSON
(`"msg":"alert"`, with `severity`, `kind`, the organization, and the message) and marked
`reported_at`; the deployment's log alert rules email the operator from those lines
([tools/infra/main.bicep](../../tools/infra/main.bicep): critical within 5 minutes, warnings every 15).

Once a minute (`monitorIntervalSeconds`) the worker measures each organization on each of its
chains and logs a `"msg":"metrics"` line: operations queued and the oldest one's age, in flight,
failed in the last day, records on-chain in the last hour with the 95th-percentile time from
approval and the share within the 60-second target, and the signer's balance and the days it lasts.
For an organization that seals, a `"msg":"seal-lag"` line gives the last seal and how long the
oldest record not yet in a recorded seal has waited. From these it raises:

| Alert | When | Severity |
|---|---|---|
| `queue-stalled` | An operation has waited 15 minutes to be sent | warning |
| `slow-confirmation` | Fewer than 95% of the last hour's records (at least 5) reached the chain within 60 seconds | warning |
| `seal-overdue` | A record has waited 48 hours without a recorded seal (rule R3) | critical |
| `rpc-disagreement` | A witness endpoint gives another hash for the primary's finalized block | critical |
| `rpc-lag`, `rpc-unreachable` | A witness is over 50 blocks behind, or does not answer | warning |

Witness endpoints come after the primary in `CHAINS`, separated by `|`
(`84532=https://one.example|https://two.example`); each should be another company's (R2). Alongside
these: `low-balance` (14 days left), `operation-failed`, `fee-cap`, `signer-not-authorized`, and the
registry changes the service did not make. Each standing condition is one row a day.

## After a restore: rebuilding chain state from the registry (spec 9.8; plan P8.8)

A database restored from a backup knows only what had happened by the backup's time; the registry
knows everything. Before the worker starts on a restored database:

```powershell
pnpm --filter @vcoa/worker chain:reconcile --org demo-lab          # report only
pnpm --filter @vcoa/worker chain:reconcile --org demo-lab --fix    # repair what the chain shows
```

It reads every `Recorded` event of the issuer on each records registry the lab has used, the
current one and any it moved from, each from its own chain (`CHAINS` gives the endpoints, and must
list every one; `--from-block`, or `EVENTS_FROM_BLOCK`, where to start), and every seal of the lab's
on the seal chain, and compares them with `chain_records`, the outbox, and `seals`. A record is
repaired only on the chain it was sent to.

| Difference | Meaning | With `--fix` |
|---|---|---|
| `not-in-database` | On-chain and in the outbox; it landed after the backup | Rebuilt from the chain: the row, the operation confirmed, the intake or COA recorded |
| `unknown-to-service` | On-chain, never in the outbox: made after the backup, so its data is lost from the database (recover it from storage or the lab), or by someone else | Reported only |
| `not-on-chain` | The database says recorded; the registry does not have it | Re-queued, so the worker sends it again |
| `anchor-differs` | Another block or transaction | The chain's is kept |
| `status-differs` | Another effective status, e.g. withdrawn after the backup | `chain_records` follows the chain; a lost revocation notice is reported |
| `seal-not-on-chain` | A recorded seal the seal chain does not have | Re-queued |
| `seal-unknown-to-service` | A seal of the lab's on the seal chain that the database does not have: made after the backup. Left so, the worker would seal the same blocks again, a second seal after the same one | Rebuilt: the records chain's logs after the newest seal the database has, up to the block whose document hashes to the seal on the chain; stored with its leaves as recorded |

Both runs are in the audit log. It exits 1 while differences remain. [test/restore.test.ts](test/restore.test.ts) is the
rehearsal: a lab works, the database is backed up mid-stream, the lab keeps working, the backup is
restored; the check finds each difference, the fix repairs them, and the worker then carries on
without recording anything twice. [test/scenarios.test.ts](test/scenarios.test.ts), "moving to
another chain", restores a lab that moved: both registries are read, and the day's two lost seals,
one per registry, are rebuilt exactly.

## Re-attestation after a key compromise (scenario S8)

After the issuer admin invalidates a signer and authorizes a new one, `queueReattestation(db,
orgId, recordHashes, actor)` queues the genuine records again (decided from the service's database
and audit log, not from the chain). The worker sees each on-chain record is void and sends it; the
registry re-attests it, and it keeps its original `recordedAt` and anchor.

## Tables

`chain_txs` (every signed transaction, including replacements), `alerts` (deduplicated: a standing
condition is one row a day), `chain_cursors` (how far registry events have been read, and the last
seal period), and `seals` with `seal_leaves`. Spec 9.7.

## Tests

`pnpm --filter @vcoa/worker test` starts a Hardhat node, deploys the registry, and runs the worker
against it. [test/scenarios.test.ts](test/scenarios.test.ts) runs the API over HTTP, the worker, and the real `coa-verify`
together through scenarios S1, S2, S5, S6, and S8, and with failures injected (the chain unreachable
then restored, a duplicate submission, one bad operation in a batch, the worker killed mid-batch and
restarted), checking the verdict a reader gets each time. [test/postgres.test.ts](test/postgres.test.ts) runs only with
`DATABASE_URL` set (CI's Linux job): two workers, two connection pools, one signer, never a double
send. [test/worker.test.ts](test/worker.test.ts) covers batching, one transaction in flight, the pre-check, isolating a failing operation, an
unauthorized signer, the fee cap, a lost broadcast and a restarted worker, a same-nonce resend, a
reorganization, revocation, the balance watch, foreign events, and one organization failing while
another carries on.
