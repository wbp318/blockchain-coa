# Operator runbooks

A runbook is a written procedure for the **operator**: whoever runs the deployment. That may be a vendor serving several labs or the lab itself ([SPEC.md 4](../../SPEC.md#4-users-and-core-scenarios), [SPEC.md 5.1](../../SPEC.md#51-organizations-and-deployment)). Each runbook says when to use it, who does each step, the exact commands, how to check the result, how to back out, and what the system records. Spec 5.1 asks for runbooks "sufficient for a new team to operate it". These are written against the code as it stands, and each one names the steps that have no tool yet.

The lab's side of the same events is in its own procedures ([docs/validation/procedures](../validation/procedures/README.md)): [SOP-08](../validation/procedures/SOP-08-issuer-keys.md) for the admin wallet and keys, [SOP-09](../validation/procedures/SOP-09-incidents.md) for incidents. The runbooks link to them and do not repeat them.

## The runbooks

| Runbook | Use it to |
|---|---|
| [RB-01](RB-01-deploy.md) | Deploy an environment for the first time, and deploy each release |
| [RB-02](RB-02-add-an-organization.md) | Add a lab: its organization, issuer, keys, first administrator, and verification host |
| [RB-03](RB-03-rotate-a-signer.md) | Replace the service's signing key in a planned change, on both chains |
| [RB-04](RB-04-invalidate-a-signer.md) | Respond to a misused signing key: invalidate it on every registry and re-attest the genuine records |
| [RB-05](RB-05-rotate-a-vrf-key.md) | Replace a batch reference (VRF) key; back one up, restore one, or declare one lost |
| [RB-06](RB-06-restore.md) | Restore the database and check it against the chain |
| [RB-07](RB-07-forced-inclusion.md) | Send records through Ethereum when Base's sequencer will not take them (rule R4) |
| [RB-08](RB-08-move-to-another-chain.md) | Move a lab's records to another chain ([SPEC.md 8.7](../../SPEC.md#87-changing-chains-later)) |
| [RB-09](RB-09-incident-response.md) | Respond to an incident |

## What exists today

Nothing is deployed yet. The staging environment is prepared up to the owner's Azure subscription, domain, and RPC providers (plan P8.2 to P8.5), and production is a launch task (plan Phase 11). So every runbook is in one of three states, and says which:

| State | Meaning |
|---|---|
| Rehearsed locally | A test runs the procedure end to end on local chains with the real API, worker, and database code. The runbook names the test. |
| Waits for staging | The steps are written for staging on Azure ([tools/infra/README.md](../../tools/infra/README.md)) and have not been run there. |
| Waits for production | Production has no template or workflow of its own yet (plan P11.4). Until it does, the staging names are the examples. |

## Who does what

| Who | Holds | Does |
|---|---|---|
| Operator | Access to the deployment: the Azure resource group, the GitHub `staging` environment, the database's administrator login | Runs the commands in these runbooks; watches the alerts |
| Owner | The Azure subscription, the GitHub repository, the funded wallets that pay gas (rule R5) | Approves contract deployments, anything on a production chain, and anything that costs money (CLAUDE.md, ground rule 5). Until the system is sold or handed to an operator, the owner is also the operator. |
| Lab admin | The issuer admin wallet: recommended a 2-of-3 multi-signature wallet on hardware keys, one kept offline ([SPEC.md 10.2](../../SPEC.md#102-keys)); and the console's `admin` role | Sends every call that needs the admin key, from the wallet. The service never holds that key ([SPEC.md 9.1](../../SPEC.md#91-lab-console)). |
| Lab director | Authority over the admin wallet | Authorizes each use of it ([SOP-08](../validation/procedures/SOP-08-issuer-keys.md)) |
| Lab QA | The console's roles for the qualification run | Runs `coa-agent qualify` ([qualification.md](../validation/qualification.md)); keeps the lab's records ([SOP-01](../validation/procedures/SOP-01-validation-and-change-control.md)) |

## Conventions

### Where the operator's commands run

The operator's commands are TypeScript files run by Node from the repository's sources, as the images run them:

| Commands | File | Needs |
|---|---|---|
| `org:create`, `org:sealer`, `org:move-chain` | [packages/db/src/cli.ts](../../packages/db/src/cli.ts) | The database |
| `user:create`, `vrf-key:create`, `vrf-key:backup`, `vrf-key:restore`, `vrf-key:rotate`, `vrf-key:lost` | [apps/api/src/cli.ts](../../apps/api/src/cli.ts) | The database and the secret store |
| `signer:create` (development only), `signer:register-kms`, `signer:add-chain`, `signer:retire`, `chain:reconcile`, `signer:void-report`, `signer:reattest`, `chain:force` | [apps/worker/src/cli.ts](../../apps/worker/src/cli.ts) | The database, the chains, and for some the key service |

Each is run from the repository's root as `node --conditions=source <file> <command> <flags>`. Given an unknown command or without a required flag, each prints its usage (the database commands name the missing flag) and exits 2, changing nothing.

**In staging,** the database accepts connections only from Azure services, and the signing key can be used only by the worker's managed identity ([tools/infra/README.md](../../tools/infra/README.md)). So the commands run inside the deployed containers, which already hold the right settings, with `az containerapp exec` from Azure Cloud Shell, as the infrastructure README does:

```bash
# Worker and database commands: in the worker's container (the only identity that may sign).
az containerapp exec -g vcoa-staging -n vcoa-stg-worker --command \
  "node --conditions=source apps/worker/src/cli.ts signer:register-kms --org test-lab --key-id signer-test-lab"

# API commands: in the gateway's container, which has the secret store's settings.
az containerapp exec -g vcoa-staging -n vcoa-stg-gateway --command \
  "node --conditions=source apps/api/src/cli.ts vrf-key:create --org test-lab --key-id vrf-20270105"
```

The runbooks show only the `node ...` line and say which container. Three practical points:

- For a value with spaces in it, or one that must not appear in a command line, open a shell in the container instead (`--command bash`) and run the command there.
- In staging the gateway scales to zero when idle (`gatewayMinReplicas` 0). Open the console's address first, so that a replica is running to connect to.
- A file a command writes inside a container is lost when the container restarts. Prefer the console where it offers the same thing (a VRF key backup, for example).

**On a development machine** the same commands run in PowerShell from the repository's root against a local database (`$env:PGLITE_DIR`) and local chains. That is how the tests named in each runbook rehearse them.

### The environment the code reads

Only what the code reads. In staging, [tools/infra/main.bicep](../../tools/infra/main.bicep) sets these on the two container apps from the GitHub `staging` environment's secrets and variables ([deploy-staging.yml](../../.github/workflows/deploy-staging.yml)).

| Variable | Read by | Value |
|---|---|---|
| `DATABASE_URL` | Every process and command | `postgres://...` for PostgreSQL. In staging, the Key Vault secret `database-url` |
| `PGLITE_DIR` | Every process and command, when `DATABASE_URL` is not set | A PGlite data folder, for development |
| `CHAINS` | Worker, worker commands | `<chain id>=<primary URL>\|<witness URL>...`, comma-separated. Witnesses, from other providers, are compared with the primary (rule R2). The worker commands use the primary only. Staging: the secret `WORKER_CHAINS` |
| `EVENTS_FROM_BLOCK` | Worker, `chain:reconcile` | `<chain id>=<block>`: where to start reading each registry's events, its deployment block |
| `FEE_CAP_GWEI` | Worker | `<chain id>=<gwei>`: above the cap, operations wait ([SPEC.md 8.6](../../SPEC.md#86-operating-details)) |
| `KEY_SERVICE` | Worker, worker commands | `azure` (the default) or `aws` |
| `AZURE_KEY_VAULT_URL` | Worker, worker commands | The vault holding the signing keys |
| `AWS_REGION` | Worker, worker commands, with `KEY_SERVICE=aws` | The KMS region |
| `AZURE_CLIENT_ID` | The Azure SDK in both apps | Set by the template: which managed identity the app signs in as |
| `SECRETS_MASTER_KEY` | Gateway, API commands; worker commands for a development `secret:` signer | 64 hexadecimal characters; each stored secret is encrypted under it ([SPEC.md 10.2](../../SPEC.md#102-keys)). Without it, plain files in `SECRETS_DIR`, for development only |
| `STORAGE_DRIVER` and its settings | Gateway, API commands | `azure` (`AZURE_STORAGE_ACCOUNT_URL`, `AZURE_STORAGE_CONTAINER`), `s3` (`S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`), or `fs` (`STORAGE_FS_ROOT`), as [apps/api/.env.example](../../apps/api/.env.example) lists |
| `CONSOLE_HOST` | Gateway (required) | The console's host name |
| `VERIFIER_RPC` | Gateway | JSON, chain id to two or more RPC URLs from independent providers, for readers' verifiers. Every chain a lab uses: records, seal, and any chain it moved from. Staging: the secret `VERIFIER_RPC` |
| `VERIFIER_EXPLORERS` | Gateway (optional) | JSON, chain id to a block explorer's transaction URL prefix |
| `TRUST_PROXY` | Gateway | `1` behind the platform's ingress, which sets `X-Forwarded-For` |
| `INTERVAL_MS` | Worker | Time between ticks (default 2000) |
| `VCOA_PASSWORD` | `user:create` | The new user's password; without it, a random one is printed once |
| `VCOA_BACKUP_PASSPHRASE` | `vrf-key:backup`, `vrf-key:restore` | The backup's passphrase. Set it only for the command. |

**Check the database settings before every command.** With neither `DATABASE_URL` nor `PGLITE_DIR` set, a command opens an empty database in memory, runs against it, and keeps nothing ([packages/db/src/database.ts](../../packages/db/src/database.ts)). It may even report success. Inside the deployed containers both are set already.

**Migrations run themselves.** Every process and command applies any migration not yet applied when it opens the database, under a lock, each in its own transaction. There are no down migrations.

### Writing the commands

- `<slug>` is the organization's slug, as given to `org:create`. Chain ids: Base 8453, Base Sepolia 84532, Ethereum 1, Ethereum Sepolia 11155111; the local test chains are 31337 and up.
- Times are ISO 8601 in UTC, for example `2027-01-05T14:00:00Z`.
- Addresses are `0x` and 40 hexadecimal characters. Take each from its record (the [deployments](../../deployments/README.md) file, the console, a command's output), never from memory, and check it character by character before anyone signs with it.
- The signing key stays in the key service and the admin key in the lab's wallet; no runbook asks for either. The one private key a runbook handles is the contract deployer's ([RB-01](RB-01-deploy.md)): a fresh account that only pays for the deployment and gains no power over the contract. It is never stored in the repository or a file.

### What is recorded

Every change a command or the console makes is written to the organization's audit log, with its actor (`operator` for the commands, `worker` for the anchor worker, the user for the console) and an action name; each runbook names them. Lab staff with the `auditor` or `admin` role read it in the console's **Audit** page, filtered by action, subject, and date. A worker's registry transaction is the action `chain.send`, with the subject `tx:<transaction hash>`.

Alerts are rows in the `alerts` table, shown on the console's dashboard, where an administrator acknowledges each (`alert.acknowledge`). The worker writes each alert once to its structured log, and in staging the template's two log alert rules email the operator: critical alerts within 5 minutes, warnings every 15 minutes. Info alerts are not emailed. The worker's logs stay in Log Analytics for 30 days in staging, so copy what an incident needs into its record.

Some operator actions happen outside the application and leave no audit entry: a deployment, a change to the environment, a Key Vault or DNS change. Record those in the change or incident record.

```mermaid
flowchart LR
  op["Operator<br/>Azure Cloud Shell"] -->|"az containerapp exec"| wk["Worker container<br/>worker and database commands"]
  op -->|"az containerapp exec"| gw["Gateway container<br/>API commands"]
  wk --> db[("PostgreSQL<br/>audit log, alerts")]
  gw --> db
  wk -->|"signs; the key never leaves"| kv["Key Vault"]
  wk -->|"reads, and sends transactions"| chains[("Base, Ethereum")]
  gw --> st[("Blob Storage<br/>files, sealed secrets")]
  admin["Lab admin<br/>multi-signature wallet"] -->|"calls the console prepared"| chains
  wk -->|"alert lines"| la["Log Analytics"] -->|"email"| op
```

## Alerts and the runbook that handles each

Every alert kind the worker raises ([apps/worker/src/worker.ts](../../apps/worker/src/worker.ts)). The worker is the only part that raises alerts. Registry events the service did not make each raise one alert per event; standing conditions are one row a day.

| Kind | Severity | Raised when | Runbook |
|---|---|---|---|
| `foreign-record` | critical | A record was added under the lab's issuer by a transaction the worker did not send. From the service's own signer address, that is the signing key misused; from another address, a signer the admin authorized. | [RB-04](RB-04-invalidate-a-signer.md); [RB-09](RB-09-incident-response.md) |
| `foreign-revocation` | critical | A record was revoked by a transaction the worker did not send | [RB-04](RB-04-invalidate-a-signer.md); [RB-09](RB-09-incident-response.md) |
| `foreign-reattestation` | warning | A record was re-attested by a transaction the worker did not send | [RB-04](RB-04-invalidate-a-signer.md); [RB-09](RB-09-incident-response.md) |
| `nonce-used-elsewhere` | critical | The signer's nonce was used by a transaction the service did not send. It may follow a forced deposit that used the nonce of a transaction the worker had signed ([RB-07](RB-07-forced-inclusion.md)); otherwise it is a sign of a misused key. | [RB-04](RB-04-invalidate-a-signer.md); [RB-07](RB-07-forced-inclusion.md) |
| `unusual-volume` | warning | An hour brought at least 50 intakes and COAs and more than five times the past week's hourly rate (T9) | [RB-04](RB-04-invalidate-a-signer.md), step 1 |
| `signer-invalidated` | critical | The issuer admin invalidated a signer | [RB-04](RB-04-invalidate-a-signer.md); if the lab did not do it, [RB-09](RB-09-incident-response.md) |
| `signer-changed` | info for the service's own signer, warning otherwise | The issuer admin authorized or ended a signer | Expected in [RB-02](RB-02-add-an-organization.md), [RB-03](RB-03-rotate-a-signer.md), [RB-08](RB-08-move-to-another-chain.md). Unexpected: [RB-09](RB-09-incident-response.md), the admin wallet |
| `admin-changed` | critical | A transfer of the issuer admin role started or finished | Unexpected: [RB-09](RB-09-incident-response.md), the admin wallet |
| `metadata-changed` | info when it matches the active document, critical otherwise | The issuer's metadata hash changed on the chain | Expected after the admin sends a document the console prepared. Otherwise [RB-09](RB-09-incident-response.md), the lab's identity |
| `signer-not-authorized` | critical | The registry refuses the service's signer (not authorized, invalidated, or unknown issuer). Operations wait; none fails. | [RB-02](RB-02-add-an-organization.md), [RB-03](RB-03-rotate-a-signer.md), [RB-04](RB-04-invalidate-a-signer.md), [RB-08](RB-08-move-to-another-chain.md): the admin authorizes the signer |
| `queue-stalled` | warning | An operation has waited 15 minutes to be sent on a chain | [RB-09](RB-09-incident-response.md), recording stopped; [RB-07](RB-07-forced-inclusion.md) if the sequencer refuses the service |
| `slow-confirmation` | warning | Fewer than 95% of the last hour's records (at least 5) reached the chain within 60 seconds | [RB-09](RB-09-incident-response.md), recording slow |
| `fee-cap` | warning | Gas fees are above `FEE_CAP_GWEI`; operations wait | [RB-09](RB-09-incident-response.md), recording stopped |
| `out-of-gas` | critical | The signer cannot pay for the next transaction | [RB-09](RB-09-incident-response.md), recording stopped |
| `low-balance` | warning; critical under 3 days | The signer's balance lasts fewer than 14 days at last week's spend | [RB-09](RB-09-incident-response.md), recording stopped |
| `operation-failed` | critical | The registry refused one operation; it is marked failed and nothing else waits | [RB-09](RB-09-incident-response.md), recording stopped |
| `reorg` | warning | A block the worker had confirmed was replaced; its operations were re-queued | [RB-09](RB-09-incident-response.md), recording slow |
| `seal-overdue` | critical | A record has waited 48 hours without a recorded seal (rule R3) | [RB-09](RB-09-incident-response.md), the seal |
| `rpc-disagreement` | critical | A witness endpoint gives another hash for the primary's finalized block | [RB-09](RB-09-incident-response.md), endpoints disagree |
| `rpc-lag` | warning | A witness endpoint is more than 50 blocks behind the primary | [RB-09](RB-09-incident-response.md), endpoints disagree |
| `rpc-unreachable` | warning | An endpoint did not answer | [RB-09](RB-09-incident-response.md), endpoints disagree |

## Gaps found while writing these

Steps that have no tool yet, or where the code and the spec differ. Each runbook explains its own; this is the list in one place.

| Gap | Runbooks |
|---|---|
| `signer:add-chain` copies a key to the seal chain, or after a move to the new records chain, but no command puts a key on a chain the lab moved from. A key replaced after a move cannot record changes to old records there. | [RB-03](RB-03-rotate-a-signer.md), [RB-04](RB-04-invalidate-a-signer.md) |
| No command makes a retired signer active again in the service. | [RB-03](RB-03-rotate-a-signer.md) |
| `chain:reconcile` checks only the current records registry and the seals the database knows. It does not check a registry the lab moved from, or look for seals recorded after the backup. | [RB-06](RB-06-restore.md) |
| `chain:force --send` needs the worker stopped, but staging runs operator commands inside the worker's own container. No job in the template runs a worker command with the worker stopped. | [RB-07](RB-07-forced-inclusion.md) |
| The contract deploys only to the five chains its script knows, and no tool verifies its source on a block explorer or Sourcify. | [RB-01](RB-01-deploy.md), [RB-08](RB-08-move-to-another-chain.md) |
| No command prints the admin's `registerIssuer` call. | [RB-02](RB-02-add-an-organization.md), [RB-08](RB-08-move-to-another-chain.md) |
| No tool re-encrypts the secret store under a new `SECRETS_MASTER_KEY`. | [RB-09](RB-09-incident-response.md) |
| No workflow deploys production, and the staging template's production settings are listed but not made ([tools/infra/README.md](../../tools/infra/README.md), "Before production"). | [RB-01](RB-01-deploy.md) |
| The template names its own database server and rewrites `database-url` for it on every deployment, so after a restore to a new server the next deployment points the apps back at the old one. | [RB-06](RB-06-restore.md) |
| No command removes an organization, revokes a registry link, or points an organization at a new issuer on the same registry (the recovery spec 10.1 gives for a stolen admin key, T10). | [RB-02](RB-02-add-an-organization.md), [RB-08](RB-08-move-to-another-chain.md), [RB-09](RB-09-incident-response.md) |
| Spec 7.4's recovery for a genuine record whose hash a void record took, a new nonce and so a new hash, has no tool; the lab issues the COA again as a new draft. | [RB-04](RB-04-invalidate-a-signer.md) |
| No tool moves the gas left at a retired signer's address. | [RB-03](RB-03-rotate-a-signer.md) |
| No service agreement sets how fast the operator tells a lab of an incident; RB-09's times are proposals. | [RB-09](RB-09-incident-response.md) |
