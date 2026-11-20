# RB-06 Restore

Recover the database from its point-in-time backups, then use the chain as the cross-check. The database is not trusted by readers, but it is how the labs work: their drafts, users, files' locations, and the outbox of records waiting for the chain. After a restore it knows only what had happened by the restore time; the registry knows everything since. `chain:reconcile` re-reads every record of the lab's issuer from the registry, reports each difference from the database, and, asked to, repairs what the chain shows ([SPEC.md 9.8](../../SPEC.md#98-storage-and-retention)). Files and bundles are not in the database: object storage keeps every version of each, locked against change. The targets are a recovery point of 5 minutes and a recovery time of 4 hours ([SPEC.md 11](../../SPEC.md#11-non-functional-requirements)).

## When to use it

- The database is lost or corrupted, or a change to it was wrong (a migration, a mistaken edit).
- The rehearsal: on staging once it has records, and again before launch (plan P8.8).

## Who does it

| Who | Does | Needs |
|---|---|---|
| Operator | Restores, checks, repairs, and switches the apps over | Azure Cloud Shell with rights on the resource group, including setting Key Vault secrets (the vault uses Azure RBAC only); the database's administrator password |
| Owner | Is told; decides with the operator if data is lost | |
| Each lab's QA | Is told what changed for the lab, and checks its recent work | [SOP-09](../validation/procedures/SOP-09-incidents.md) |

## Preconditions

- Point-in-time backups. Staging keeps 7 days (`backupRetentionDays` in [main.bicep](../../tools/infra/main.bicep)).
- The worker's `CHAINS` reaches the records chain, the seal chain, and every chain a lab moved from, and `EVENTS_FROM_BLOCK` gives each registry's deployment block, which is where the check starts reading. The check refuses to run without an endpoint for each.
- The organizations' slugs: the check runs once per organization.

## Steps

1. **Choose the restore time:** the latest time before the fault, in UTC. Write down when the fault happened and when the restore began: both count against the targets.

2. **Tell each lab** that the console is unavailable until the restore is done, and that work after the restore time may need to be checked ([RB-09](RB-09-incident-response.md)).

3. **Restore to a new server.** The old one stays as it is. In Cloud Shell:

   ```bash
   az postgres flexible-server restore -g vcoa-staging --name vcoa-stg-pg-restored \
     --source-server <the server's name> --restore-time "2027-01-05T14:00:00Z"
   ```

4. **Check it against the chain, without changing anything,** for each organization, from the worker's container, with the restored server's address (the password is the one in the `database-url` secret):

   ```bash
   az containerapp exec -g vcoa-staging -n vcoa-stg-worker --command \
     "env DATABASE_URL=postgresql://vcoaadmin:<password>@<restored host>:5432/vcoa?sslmode=verify-full \
      node --conditions=source apps/worker/src/cli.ts chain:reconcile --org example-lab"
   ```

   To keep the password out of the command line, open a shell in the container (`--command bash`), read it with `read -rs`, and run the command there. It prints the count on each side, one line per difference (`found <kind> <record hash>: <detail>`), and either `The database agrees with the chain.` or `<n> differences, 0 fixed (run again with --fix to repair what the chain shows)`. It exits 1 while differences remain. `--from-block <n>` starts the reading elsewhere than `EVENTS_FROM_BLOCK`. Keep the output.

5. **Read the report** ([apps/worker/src/reconcile.ts](../../apps/worker/src/reconcile.ts)). After a restore, expect only the first two kinds:

   | Kind | Means | With `--fix` |
   |---|---|---|
   | `not-in-database` | On the chain and in the outbox, with no record row: it landed after the restore time | Rebuilt from the chain: the row, the operation confirmed, the intake or COA marked recorded |
   | `unknown-to-service` | On the chain, never in the outbox: made after the restore time, so its data is not in this database; or made by someone else, which the worker alerts on | Reported only |
   | `not-on-chain` | The database says recorded; the registry does not have it | Queued again, so the worker sends it |
   | `anchor-differs` | Recorded in another block or transaction | The chain's is kept |
   | `status-differs` | Another effective status, for example withdrawn after the restore time | The record row follows the chain; a withdrawal notice that is lost is reported |
   | `seal-not-on-chain` | A seal the database has as recorded, which the seal chain does not have | Queued again |
   | `seal-unknown-to-service` | A seal of the lab's on the seal chain that the database does not have: recorded after the restore time | Rebuilt from the records chain and stored as recorded; the line says which blocks it covers |

   For a lab that moved chains, each line about a registry other than the current one names its chain. Anything of `not-on-chain`, `anchor-differs`, `status-differs`, or `seal-not-on-chain` is worth understanding before it is repaired.

6. **Seals recorded after the restore time.** If the worker recorded a seal after the restore time, then on the restored database it would make another seal over the same blocks, a second seal after the same one, which `coa-verify seal` reports as a conflict ([SPEC.md 8.5](../../SPEC.md#85-the-ethereum-seal-normative)). The check lists each such seal as `seal-unknown-to-service`, and `--fix` rebuilds it: the seal's hash is on the chain, its logs are on the records chain, and the tool finds the block range whose document has that hash. Do not start the worker on the restored database while a `seal-unknown-to-service` line says `found`. One that `--fix` cannot rebuild (the line says so) is not one the service made after its newest seal in the database: stop, and the owner decides what to do.

7. **Repair what the chain shows,** with the same command and `--fix`. Each line then says `fixed` or `found`. `unknown-to-service` lines are never fixed, so the command still exits 1 if there are any. A seal rebuilt with the first run can let a later lost seal be rebuilt; the first run handles them in order, so one run is enough unless a line says otherwise.

8. **Switch the apps to the restored server.** Set the `database-url` secret to the restored server's address, then restart both apps so they read it. These commands have not yet been run on staging:

   ```bash
   az keyvault secret set --vault-name <the vault's name> --name database-url \
     --value "postgresql://vcoaadmin:<password>@<restored host>:5432/vcoa?sslmode=verify-full"
   az containerapp revision list -g vcoa-staging -n vcoa-stg-worker --query "[?properties.active].name" -o tsv
   az containerapp revision restart -g vcoa-staging -n vcoa-stg-worker --revision <that revision>
   # and the same two for vcoa-stg-gateway
   ```

   Gap: the template names its own database server and writes `database-url` for it on every deployment. Change the template, or its parameters, to the restored server before the next *Deploy staging* run, or that run points the apps back at the old server.

9. **What the restore lost, the labs recover.** Each `unknown-to-service` record is on the chain, but its data is not in the database. The files and bundles of COAs are in object storage under `orgs/<organization id>/coas/<COA id>/`; for intakes, evidence, and anything else, the data is with the lab. No tool brings them back into the database. Give each lab's QA its list of record hashes. Raw-data evidence and audit-log entries written after the restore time are gone from the database too: their batch roots and hourly checkpoints are on the chain, so an auditor will find a checkpoint that matches no head of the restored log. Record that in the incident record.

10. **Files.** Object storage is versioned and every version is locked for the retention period (one day in staging, 7 years in production). An overwritten or deleted file's earlier version is kept, and is made current again in the Azure portal or with the Azure CLI; nothing in this repository scripts it. The secret store's encrypted secrets live there too, under `secrets/`: the VRF keys and users' TOTP secrets, which the database names only by reference. A VRF key whose secret is lost is restored from its backup ([RB-05](RB-05-rotate-a-vrf-key.md), Part C). A user whose TOTP secret is lost cannot complete sign-in until an admin chooses **Reset second factor** beside them in **Settings > Users**; they then set up an authenticator app again.

11. **Delete the old server** only when the incident is closed and its record kept.

## Check that it worked

- `chain:reconcile` without `--fix`, against the database the apps now use, reports `The database agrees with the chain.`, or only `unknown-to-service` lines already given to the labs.
- The worker sends nothing twice: the audit log has no `chain.send` for a record already on the chain, and no `operation-failed` follows.
- Each lab's console shows its records and the **Audit** page reports the hash chain intact.
- A recent COA verifies: `coa-verify <link> --rpc <endpoint 1> --rpc <endpoint 2>`.
- Record the recovery point (restore time to fault) and the recovery time (fault to service back) against 5 minutes and 4 hours.

## Back out

The restore never touches the old server. Until it is deleted, set `database-url` back to it and restart the apps (step 8).

## The rehearsal

- **Locally,** automated: [apps/worker/test/restore.test.ts](../../apps/worker/test/restore.test.ts), "a restored database is rebuilt from the registry; nothing is recorded twice". A real local chain with the API and the worker; the database backed up mid-stream, more work after it, then restored; the check finds the pair that landed after the backup, the withdrawal, and the pair made after it; the fix repairs the first two; the worker on the restored database sends nothing twice.
- **On staging,** once it has records: [tools/infra/README.md](../../tools/infra/README.md), "Restore rehearsal". Steps 3 and 4 here against a time before the latest records, which should report those records as `not-in-database` or `unknown-to-service` and nothing else; then delete the rehearsal server. Keep the report and the times. Repeat before launch.

## What is recorded

- Audit log, in the database checked: `chain.reconcile.check` for a report and `chain.reconcile.fix` for a repair, by `operator`, with the counts; then the worker's entries as it carries on.
- Outside the application: the restore and the secret change in Azure's activity log; the reports, the times, and the lists given to the labs, in the incident record.

## References

- [SPEC.md 9.7](../../SPEC.md#97-data-model), [SPEC.md 9.8](../../SPEC.md#98-storage-and-retention), [SPEC.md 11](../../SPEC.md#11-non-functional-requirements); plan P8.8.
- [apps/worker/README.md](../../apps/worker/README.md), "After a restore"; [tools/infra/README.md](../../tools/infra/README.md), "Restore rehearsal".
