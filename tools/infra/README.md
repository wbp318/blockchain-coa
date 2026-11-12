# @vcoa/infra: staging on Azure

The staging environment (plan P8.2; spec 12, Hosting; owner input O4, decided 2026-11-12):

| Piece | Azure resource | Notes |
|---|---|---|
| Web process (`apps/gateway`): the API, the console, the verifier, each on its own host | Container App, 0.5 vCPU, 1 GiB; 0 to 2 replicas | HTTPS only; managed certificates once DNS is in place |
| Anchor worker (`apps/worker`) | Container App, 0.25 vCPU, 0.5 GiB; exactly 1 replica, no ingress | One transaction in flight per signer (spec 9.3) |
| Signing keys | Key Vault Premium: an HSM-backed EC key on P-256K per lab | Only the worker's identity may sign (spec 10.2) |
| The secret store's master key, the database URL | Key Vault secrets, read by the apps' identities | Never in an output, a log, or the repository |
| Files and bundles | Blob Storage, versioned, version-level immutability | No public access, no shared keys; every version locked for `retentionDays` |
| Database | PostgreSQL 17 Flexible Server, Burstable B1ms | TLS with certificate verification; connections from Azure services only |
| Images | Container Registry, Basic | Pulled by the apps' identities |
| Logs | Log Analytics, 30 days | |
| Alerts to the operator | An action group emailing `operatorEmail`, and two log alert rules on the worker's alert lines: critical within 5 minutes, warnings every 15 | Spec 9.3; plan P8.7 |

Everything is in `main.bicep`. `pnpm --filter @vcoa/infra test` compiles it with a pinned Bicep
release (downloaded once from Microsoft and checked against the SHA-256 GitHub records for it) and
checks the properties above. The images come from `Dockerfile`; CI builds and starts both on every
push (`.github/workflows/ci.yml`, job *Container images*), since no development machine has Docker.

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

## Before production

- `retentionDays` 2557 (7 years, spec 9.8), and **lock** the immutability policy: irreversible, so
  the owner's decision, made in the portal.
- `gatewayMinReplicas` 1, so a reader never waits for a cold start.
- Private networking for the database and Key Vault, the database's high availability, and alerts.
