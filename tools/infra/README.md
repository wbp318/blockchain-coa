# @vcoa/infra: staging on Azure

The staging environment (plan P8.2; spec 12, Hosting; owner input O4, decided 2026-11-12):

| Piece | Azure resource | Notes |
|---|---|---|
| Web process ([apps/gateway](../../apps/gateway)): the API, the console, the verifier, each on its own host | Container App, 0.5 vCPU, 1 GiB; 0 to 2 replicas | HTTPS only; managed certificates once DNS is in place |
| Anchor worker ([apps/worker](../../apps/worker)) | Container App, 0.25 vCPU, 0.5 GiB; exactly 1 replica, no ingress | One transaction in flight per signer (spec 9.3) |
| Signing keys | Key Vault Premium: an HSM-backed EC key on P-256K per lab | Only the worker's identity may sign (spec 10.2) |
| The secret store's master key, the database URL | Key Vault secrets, read by the apps' identities | Never in an output, a log, or the repository |
| Files and bundles | Blob Storage, versioned, version-level immutability | No public access, no shared keys; every version locked for `retentionDays` |
| Database | PostgreSQL 17 Flexible Server, Burstable B1ms | TLS with certificate verification; connections from Azure services only |
| Images | Container Registry, Basic | Pulled by the apps' identities |
| Logs | Log Analytics, 30 days | |
| Alerts to the operator | An action group emailing `operatorEmail`, and two log alert rules on the worker's alert lines: critical within 5 minutes, warnings every 15 | Spec 9.3; plan P8.7 |

```mermaid
flowchart LR
  gh["GitHub Actions<br/>Deploy staging, run by hand"] -->|"OpenID Connect,<br/>no stored password"| rg
  subgraph rg["Resource group vcoa-staging, South Central US"]
    acr[("Container Registry<br/>the two images")]
    subgraph env["Container Apps environment"]
      gw["Gateway app<br/>API · console · verifier<br/>0 to 2 replicas, HTTPS"]
      wk["Worker app<br/>exactly 1 replica, no ingress"]
    end
    kv["Key Vault Premium<br/>HSM P-256K key per lab<br/>secrets: master key, database URL"]
    pg[("PostgreSQL 17<br/>Flexible Server")]
    st[("Blob Storage<br/>versioned, immutable versions")]
    la["Log Analytics"]
    ag["Action group and two<br/>log alert rules"]
  end
  users["Lab staff and readers"] -->|"console and verification hosts"| gw
  acr -->|"pulled by the apps' identities"| gw
  acr --> wk
  gw -->|"secrets by reference"| kv
  wk -->|"signs; the key never leaves"| kv
  gw --> pg
  wk --> pg
  gw --> st
  wk --> st
  gw --> la
  wk -->|"metrics and alert lines"| la
  la --> ag
  ag -->|"email"| op["Operator"]
  wk -->|"transactions"| rpcs["RPC providers<br/>Base Sepolia, Ethereum Sepolia"]
```

Everything is in [main.bicep](main.bicep). `pnpm --filter @vcoa/infra test` compiles it with a pinned Bicep
release (downloaded once from Microsoft and checked against the SHA-256 GitHub records for it) and
checks the properties above. The images come from `Dockerfile`; CI builds and starts both on every
push ([.github/workflows/ci.yml](../../.github/workflows/ci.yml), job *Container images*), since no development machine has Docker.

The Node base image and the Dockerfile's syntax frontend are pinned by digest as well as tag, and [test/dockerfile.test.ts](test/dockerfile.test.ts) fails if one is not. To move to a new Node release (one at least two weeks old), read the multi-platform index digest of its tag from Docker Hub without Docker:

```bash
tag=24.12.0-bookworm-slim
tok=$(curl -s "https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull" | python -c "import sys,json; print(json.load(sys.stdin)['token'])")
curl -sI -H "Authorization: Bearer $tok"   -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json"   "https://registry-1.docker.io/v2/library/node/manifests/$tag" | grep -i docker-content-digest
```

and put both the tag and the digest in `NODE_IMAGE`. The syntax frontend is `docker/dockerfile`, tag `1`, read the same way.

Rough cost for staging: $30 to $55 a month, most of it the database (about $15), the always-on
worker (about $10), the registry ($5), and Key Vault HSM keys ($1 each a month). The gateway costs
almost nothing while it has no visitors, at the price of a cold start of a few seconds.

## Setting it up (the owner's part)

Use **Azure Cloud Shell** (the `>_` button at the top of the Azure portal): the Azure CLI is already
there, so nothing is installed on this computer. Replace `<subscription id>` throughout.

1. **Subscription.** Create one (Microsoft for Startups may give credits). Read Microsoft's terms for
   anything about cannabis, as for the RPC providers (spec 8.4).

2. **Resource group and providers.** South Central US is in San Antonio.

   ```bash
   az group create -n vcoa-staging -l southcentralus
   for p in Microsoft.App Microsoft.OperationalInsights Microsoft.DBforPostgreSQL \
            Microsoft.ContainerRegistry Microsoft.KeyVault Microsoft.Storage Microsoft.ManagedIdentity; do
     az provider register -n "$p"
   done
   ```

3. **Let GitHub deploy, without a stored password.** An app registration that trusts only this
   repository's `staging` environment:

   ```bash
   app=$(az ad app create --display-name vcoa-staging-deploy --query appId -o tsv)
   az ad sp create --id "$app"
   az ad app federated-credential create --id "$app" --parameters '{
     "name": "github-staging",
     "issuer": "https://token.actions.githubusercontent.com",
     "subject": "repo:wbp318/blockchain-coa:environment:staging",
     "audiences": ["api://AzureADTokenExchange"]
   }'
   rg=/subscriptions/<subscription id>/resourceGroups/vcoa-staging
   az role assignment create --assignee "$app" --role Contributor --scope "$rg"
   # The template gives the apps' identities their roles, which needs this one too.
   az role assignment create --assignee "$app" --role "Role Based Access Control Administrator" --scope "$rg"
   echo "client id: $app"; az account show --query "{tenant: tenantId, subscription: id}"
   ```

4. **The `staging` environment in GitHub** (Settings → Environments → New environment). Generate the
   two random values on this computer in PowerShell, and paste each straight into GitHub:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # SECRETS_MASTER_KEY
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"   # POSTGRES_ADMIN_PASSWORD
   ```

   | Secret | Value |
   |---|---|
   | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` | From step 3 |
   | `SECRETS_MASTER_KEY` | 64 hexadecimal characters, from above |
   | `POSTGRES_ADMIN_PASSWORD` | From above |
   | `WORKER_CHAINS` | `84532=<provider one>\|<provider two>`: the primary, then a witness from another company that the worker compares it with (P8.3, R2) |
   | `VERIFIER_RPC` | `{"84532":["<provider one>","<provider two>"]}`: two independent providers (spec 6.7) |

   | Variable | Value |
   |---|---|
   | `AZURE_RESOURCE_GROUP` | `vcoa-staging` |
   | `CONSOLE_HOST` | e.g. `console.staging.<your domain>` |
   | `VERIFY_HOSTS` | JSON, e.g. `["verify.testlab.staging.<your domain>"]` |
   | `SIGNER_KEYS` | JSON, one Key Vault key name per lab, e.g. `["signer-test-lab"]` |
   | `EVENTS_FROM_BLOCK`, `FEE_CAP_GWEI` | Optional, e.g. `84532=<deployment block>` and `84532=0.5` |
   | `OPERATOR_EMAIL` | Where alerts go: an overdue seal, endpoints that disagree, a failed operation, a low balance |

5. **Deploy.** Actions → *Deploy staging* → Run workflow. The run's summary lists the DNS records:
   for each host a CNAME to the gateway and a TXT record `asuid.<host>`. Add them at the domain's
   registrar, wait for them to resolve, then run the workflow again with *Bind the custom domains*
   ticked. Azure issues and renews the certificates.

6. **The test lab** comes with P8.4 and P8.5: the registry on Base Sepolia, a test issuer, its
   organization, and its signer, registered from the key the template made:

   ```bash
   az containerapp exec -g vcoa-staging -n vcoa-stg-worker --command \
     "node --conditions=source apps/worker/src/cli.ts signer:register-kms --org test-lab --key-id signer-test-lab"
   ```

   A command that must run **with the worker stopped** (`chain:force --send`, runbook RB-07) goes
   through the operator job, `vcoa-stg-operator`: the worker's image, identity, and settings, started
   by hand with `az containerapp job start` while the worker is scaled to zero.

7. **The soak test** (P8.9) runs against staging once the test lab works: a separate soak
   organization, then three days of 10,000 records a day. The steps are in
   [tools/soak/README.md](../soak/README.md).

## Restore rehearsal (spec 9.8; plan P8.8)

Rehearse once staging has records, and again before launch. Azure keeps point-in-time backups of
the database for 7 days (`backupRetentionDays`). In Cloud Shell:

1. Restore to a new server at a time before the latest records:

   ```bash
   az postgres flexible-server restore -g vcoa-staging --name vcoa-stg-pg-rehearsal \
     --source-server <postgresHost's server name> --restore-time "<UTC time, e.g. 2027-01-05T14:00:00Z>"
   ```

2. Check it against the chain, from the worker's container, with the restored server's address
   (the password is the `database-url` secret's):

   ```bash
   az containerapp exec -g vcoa-staging -n vcoa-stg-worker --command \
     "env DATABASE_URL=postgresql://vcoaadmin:<password>@<restored host>:5432/vcoa?sslmode=verify-full \
      node --conditions=source apps/worker/src/cli.ts chain:reconcile --org test-lab"
   ```

   It should report the records made after the restore time as `not-in-database` (still in the
   outbox) or `unknown-to-service` (made later), and nothing else. Keep the report.

3. Delete the rehearsal server: `az postgres flexible-server delete -g vcoa-staging -n vcoa-stg-pg-rehearsal`.

A real recovery is the same restore, then the `database-url` secret pointed at the restored server,
`chain:reconcile --fix`, and the apps restarted. Records reported `unknown-to-service` need their
data from storage or from the lab.

## Before production

- `retentionDays` 2557 (7 years, spec 9.8), and **lock** the immutability policy: irreversible, so
  the owner's decision, made in the portal.
- `gatewayMinReplicas` 1, so a reader never waits for a cold start.
- Private networking for the database and Key Vault, the database's high availability, and alerts.
