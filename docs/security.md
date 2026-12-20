# Security checklist

The controls this system relies on, where each is enforced, and the test that proves it (plan
P10.3). The threats they answer are in [SPEC.md](../SPEC.md) section 10.1, each with its own test
([scripts/check-threats.ts](../scripts/check-threats.ts)). This page is reviewed before every
release and before launch; the [review](#before-a-release) at the end says how.

```mermaid
flowchart LR
  dev[Developer machine] -->|lockfile, licence and audit checks| ci[CI]
  ci -->|reproducible verifier build, SRI| rel[Release]
  rel -->|OIDC, no stored password| az[Azure staging]
  lab[Lab staff] -->|password + TOTP, CSRF header| api[API]
  agent[coa-agent] -->|HTTPS, scoped API key| api
  api -->|row-level security| db[(Postgres)]
  worker[Worker] -->|key never leaves| kms[Key Vault HSM]
  worker --> chain[(Base, Ethereum)]
  reader[Anyone] -->|strict CSP, two RPCs that must agree| verifier[Verifier]
  verifier --> chain
```

## Secrets and keys

| Control | Where | Proof |
|---|---|---|
| The signing key lives in a key service (Azure Key Vault HSM, or AWS KMS) and never leaves it; the worker refuses a software key, a plain-http vault, and sending its token to another origin | [apps/worker/src/kms-signer.ts](../apps/worker/src/kms-signer.ts) | [kms-signer.test.ts](../apps/worker/test/kms-signer.test.ts) |
| Secrets the service holds (VRF keys, users' TOTP secrets) are encrypted with AES-256-GCM under `SECRETS_MASTER_KEY`; the database keeps only references. A TOTP secret stored in its row before 2026-11-19 moves into the store when next used. The master key can be replaced with nothing becoming unreadable: each secret records which key sealed it, and `secrets:reseal` writes each again under the new one ([RB-09](runbooks/RB-09-incident-response.md#replacing-the-secret-stores-master-key)) | [packages/db/src/secrets.ts](../packages/db/src/secrets.ts), [auth/totp-secret.ts](../apps/api/src/auth/totp-secret.ts), [secrets-reseal.ts](../apps/api/src/secrets-reseal.ts) | [secrets.test.ts](../packages/db/test/secrets.test.ts), [auth.test.ts](../apps/api/test/auth.test.ts), [secrets-reseal.test.ts](../apps/api/test/secrets-reseal.test.ts) |
| What leaves the service when something fails names no secret: an unexpected API error is logged as its name, redacted message and causes, and stack frames, never the object; RPC endpoints' URLs are cut to their origin (providers put their key in the path or query) in logs and in the `rpc-unreachable` alert; a failed query's parameters are dropped | [packages/db/src/redact.ts](../packages/db/src/redact.ts), [app.ts](../apps/api/src/app.ts), [monitor.ts](../apps/worker/src/monitor.ts) | [redact.test.ts](../packages/db/test/redact.test.ts), [monitor.test.ts](../apps/worker/test/monitor.test.ts), [hardening.test.ts](../apps/api/test/hardening.test.ts) |
| Deployed secrets reach the apps as Key Vault references read through managed identities; none is in the template or an image | [tools/infra/main.bicep](../tools/infra/main.bicep) | [main.test.ts](../tools/infra/test/main.test.ts) |
| `.env*`, `*.key`, `*.pem`, and local data are never committed | [.gitignore](../.gitignore) | review |
| The only key material in the repository is test material, published as such: the test vectors' BLS key; development chains use keys made at random for each run | [packages/core/test-vectors/README.md](../packages/core/test-vectors/README.md) | [check-secrets.test.ts](../scripts/check-secrets.test.ts) |
| No secret in any commit, the staged changes, or a changed or new file: gitleaks 8.30.1 (pinned, checked by SHA-256) with its own rules and one for hexadecimal private keys; a public value that looks like a secret is allowed only by its exact value, with why. CI scans the whole history on every push and weekly | [.gitleaks.toml](../.gitleaks.toml), [scripts/check-secrets.ts](../scripts/check-secrets.ts), [security.yml](../.github/workflows/security.yml) | [check-secrets.test.ts](../scripts/check-secrets.test.ts): planted secrets found in each place and never printed; the allowed values pass and a real key beside them does not |
| The issuer admin is a 2-of-3 wallet with one key offline (spec 10.2) | owner's wallet | [CoaRegistry.multisig.t.sol](../packages/contracts/test/CoaRegistry.multisig.t.sol) |

## Dependencies and the build

| Control | Where | Proof |
|---|---|---|
| CI installs exactly the lockfile (`--frozen-lockfile`) | [ci.yml](../.github/workflows/ci.yml) | CI |
| Install scripts are denied unless allowed with a reason | [pnpm-workspace.yaml](../pnpm-workspace.yaml) `allowBuilds` | pnpm |
| Every dependency's licence is allowed | [license-policy.json](../license-policy.json), `pnpm check:licenses` | CI |
| No high or critical advisory against any dependency, unless accepted with a reason and a review date; a development-only acceptance fails once the package reaches production. Run on every push and weekly | [audit-policy.json](../audit-policy.json), [scripts/check-audit.ts](../scripts/check-audit.ts), [security.yml](../.github/workflows/security.yml) | [check-audit.test.ts](../scripts/check-audit.test.ts) |
| Every GitHub Action is pinned to a commit SHA; every workflow's token is read-only unless a job needs more; no `pull_request_target` | [.github/workflows](../.github/workflows) | [workflows.test.ts](../scripts/workflows.test.ts) |
| The container images' Node base image and Dockerfile syntax frontend are pinned by digest | [tools/infra/Dockerfile](../tools/infra/Dockerfile) | [dockerfile.test.ts](../tools/infra/test/dockerfile.test.ts) |
| Deployment authenticates to Azure with OpenID Connect, with no stored password | [deploy-staging.yml](../.github/workflows/deploy-staging.yml) | review |
| `core` depends on `@noble/hashes`, `@noble/curves`, and zod only | [packages/core/package.json](../packages/core/package.json) | review |
| The verifier builds reproducibly (Windows and Linux give one hash) and every script carries a subresource integrity hash | [apps/verifier/tooling](../apps/verifier/tooling) | [build.test.ts](../apps/verifier/test/build.test.ts); CI's reproducible-build job |

## Sign-in and sessions

| Control | Where | Proof |
|---|---|---|
| Passwords: scrypt (N 2^15, r 8, p 1), at least 12 characters, compared in constant time | [apps/api/src/auth/password.ts](../apps/api/src/auth/password.ts) | [auth.test.ts](../apps/api/test/auth.test.ts) |
| A second factor (TOTP, RFC 6238, a code never accepted twice) before anything but enrolment; a fresh one within 5 minutes for approval, supersession, revocation, and settings. Only another administrator, with a fresh code, resets a user's second factor, which ends their sessions | [auth/totp.ts](../apps/api/src/auth/totp.ts), [app.ts](../apps/api/src/app.ts) | [auth.test.ts](../apps/api/test/auth.test.ts) |
| Failed sign-ins are limited per account (10), per address (50), and second-factor codes per user (5) in 15-minute windows; an unknown organization or user costs the same scrypt as a wrong password | [routes/auth.ts](../apps/api/src/routes/auth.ts) | [hardening.test.ts](../apps/api/test/hardening.test.ts) |
| Session cookie `HttpOnly`, `Secure`, `SameSite=Strict`, 12 hours; the token (32 random bytes) is stored only as SHA-256 and is replaced when the second factor is confirmed; sign-out and disabling a user end sessions | [routes/auth.ts](../apps/api/src/routes/auth.ts), [auth/principal.ts](../apps/api/src/auth/principal.ts) | [hardening.test.ts](../apps/api/test/hardening.test.ts), [auth.test.ts](../apps/api/test/auth.test.ts), [admin.test.ts](../apps/api/test/admin.test.ts) |
| A cookie-authenticated write needs the `x-vcoa-csrf` header, which a cross-site form cannot send | [app.ts](../apps/api/src/app.ts) | [auth.test.ts](../apps/api/test/auth.test.ts) |
| API keys: shown once, stored as SHA-256, scoped, never admin or audit, revocable; made and revoked by an admin with a fresh second factor | [routes/admin.ts](../apps/api/src/routes/admin.ts) | [auth.test.ts](../apps/api/test/auth.test.ts), [admin.test.ts](../apps/api/test/admin.test.ts) |
| `coa-agent` takes its key from the environment or a file, never an option, and reaches the API only over HTTPS (plain HTTP only to localhost) | [apps/agent/src/cli.ts](../apps/agent/src/cli.ts) | [cli.test.ts](../apps/agent/test/cli.test.ts) |

## Authorization and isolation

| Control | Where | Proof |
|---|---|---|
| Every route declares who may call it, checked before its body is read | [app.ts](../apps/api/src/app.ts), [http.ts](../apps/api/src/http.ts) | [auth.test.ts](../apps/api/test/auth.test.ts) |
| Row-level security: each organization's rows are visible and writable only inside its own transaction context | [packages/db/src/database.ts](../packages/db/src/database.ts), [migrations](../packages/db/migrations) | [database.test.ts](../packages/db/test/database.test.ts), [threats.test.ts](../apps/api/test/threats.test.ts) (T20) |
| Staff routes exist only on the console host; verification hosts serve only public routes | [apps/gateway/src/gateway.ts](../apps/gateway/src/gateway.ts) | [gateway.test.ts](../apps/gateway/test/gateway.test.ts) |

## The API's surface

| Control | Where | Proof |
|---|---|---|
| Every answer: `nosniff`, `no-referrer`; JSON with `default-src 'none'; frame-ancestors 'none'`; `/api/` never cached | [app.ts](../apps/api/src/app.ts) | [hardening.test.ts](../apps/api/test/hardening.test.ts) |
| Bodies validated against each route's schema; at most 1 MiB, or 50 MiB for COA uploads and evidence; an upload must be a PDF whose hash the client stated | [http.ts](../apps/api/src/http.ts), [app.ts](../apps/api/src/app.ts), [routes/coas.ts](../apps/api/src/routes/coas.ts) | [hardening.test.ts](../apps/api/test/hardening.test.ts), [coas.test.ts](../apps/api/test/coas.test.ts) |
| Public routes: `Access-Control-Allow-Origin: *` for reads only, 120 requests a minute per client (the proxy's `X-Forwarded-For` entry, never one a client wrote), `noindex`, `Cache-Control: private` | [routes/public.ts](../apps/api/src/routes/public.ts), [client.ts](../apps/api/src/client.ts) | [public.test.ts](../apps/api/test/public.test.ts), [threats.test.ts](../apps/api/test/threats.test.ts) (T16), [hardening.test.ts](../apps/api/test/hardening.test.ts) |
| Every write is audited, or it fails and rolls back; the log is a hash chain per organization, append-only by trigger and by grant, checkpointed hourly on-chain | [app.ts](../apps/api/src/app.ts), [packages/db/src/audit.ts](../packages/db/src/audit.ts), [apps/worker/src/checkpoint.ts](../apps/worker/src/checkpoint.ts) | [database.test.ts](../packages/db/test/database.test.ts), [audit.test.ts](../apps/api/test/audit.test.ts), [checkpoint.test.ts](../apps/worker/test/checkpoint.test.ts) |

## The public verifier and the console

| Control | Where | Proof |
|---|---|---|
| Verifier: `default-src 'none'`, scripts only its own by hash, no plugins, frames, forms, or base changes; nosniff, no referrer, HSTS | [apps/verifier/tooling/headers.ts](../apps/verifier/tooling/headers.ts) | [headers.test.ts](../apps/verifier/test/headers.test.ts) (T17), [verifier-helpers.ts](../tests/e2e/specs/verifier-helpers.ts) |
| COA fields are shown as text, never markup; the PDF viewer runs without its scripting sandbox | [apps/verifier/src](../apps/verifier/src) | [pages.test.tsx](../apps/verifier/test/pages.test.tsx), [build.test.ts](../apps/verifier/test/build.test.ts) |
| Chain reads need two endpoints that agree; a visitor's own endpoints are added, never substituted | [packages/chain](../packages/chain), [apps/verifier/src/config.ts](../apps/verifier/src/config.ts) | [reader.test.ts](../packages/chain/test/reader.test.ts), [config.test.ts](../apps/verifier/test/config.test.ts) (T12) |
| Console: a strict CSP, `frame-ancestors 'none'`, nosniff, no referrer, HSTS with subdomains | [apps/console/tooling/headers.ts](../apps/console/tooling/headers.ts) | [gateway.test.ts](../apps/gateway/test/gateway.test.ts) |

## The contract

| Control | Where | Proof |
|---|---|---|
| Only an issuer's admin manages its signers; admin transfer takes two steps | [CoaRegistry.sol](../packages/contracts/contracts/CoaRegistry.sol) | [CoaRegistry.t.sol](../packages/contracts/test/CoaRegistry.t.sol) |
| No external calls and no value held, so no reentrancy | [CoaRegistry.sol](../packages/contracts/contracts/CoaRegistry.sol) | invariant I9, [CoaRegistry.invariant.t.sol](../packages/contracts/test/CoaRegistry.invariant.t.sol) |
| Records are immutable and issuers isolated, under fuzzing | invariants I1 to I9 | [CoaRegistry.invariant.t.sol](../packages/contracts/test/CoaRegistry.invariant.t.sol) |
| Static analysis: Slither, every result fixed or accepted with its reason; CI fails on any other | [SLITHER.md](../packages/contracts/SLITHER.md), [slither-accepted.json](../packages/contracts/slither-accepted.json), [security.yml](../.github/workflows/security.yml) | [check-slither.test.ts](../scripts/check-slither.test.ts); the Security workflow |
| An independent review before mainnet | [REVIEW-BRIEF.md](../packages/contracts/REVIEW-BRIEF.md) | open: the owner commissions it (P10.4) |

## Open items

Known and accepted for now, each with where it will be settled. Nothing here lets anyone forge,
alter, or hide a record; those defences are the ones above.

| Item | Why it is open | Settled by |
|---|---|---|
| API keys do not expire; sessions end after 12 hours, not after idleness | A product choice: labs' agents run unattended | owner, before launch |
| Passkeys are built (spec 9.1; ES256, user verification required, no attestation) but off until a deployment sets `PASSKEYS=1` or `PASSKEY_RP_ID`; the console lists, adds, and removes them on "Your account" (browser test with a virtual authenticator); no self-service reset of a forgotten password, since the service sends no email | An administrator gives the user a new password | before launch |
| The API connects to Postgres as the server's administrator login, switching to the `app` role; migrations run at start-up | Staging only. Built for production: `provision-login` makes a service login that cannot change the schema, `migrate` runs apart, and `DB_MIGRATE=0` makes a service check the schema instead of changing it (packages/db). Not yet used by the staging template; the service login needs `BYPASSRLS`, which the host must allow (unverified on Azure Database for PostgreSQL) | Phase 11 deployment |
| Key Vault, storage, and Postgres accept public network traffic (Postgres from Azure services) | Staging only; production uses private endpoints | Phase 11 deployment |
| Rate limits are counted per API instance, in memory, unless `RATE_LIMIT_STORE=database` | One instance needs nothing more; with several, set `RATE_LIMIT_STORE=database` so they share one count (a write per counted request; keys stored as hashes). Staging runs one gateway, so it is not set there | when scaled out: set it |

## Before a release

1. CI and the Security workflow are green on the commit to be tagged.
2. `pnpm check:secrets`, `pnpm check:slither`, and `pnpm check:audit` pass, and no acceptance in [audit-policy.json](../audit-policy.json) is within a month of its review date without having been looked at again.
3. Any new dependency, GitHub Action, or Docker base image was looked at: who publishes it, how recently it was released (at least two weeks), and what it can reach.
4. The open items above are still open for the reasons given, or closed and moved up.
5. The release notes carry the verifier's reproducible build hash.
