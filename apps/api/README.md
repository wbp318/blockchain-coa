# @vcoa/api

The lab's API (spec 9.2): sign-in, administration, intakes, COAs, and the public endpoints.
Proprietary (spec section 12).

## Run it locally

```powershell
$env:PGLITE_DIR = ".data/pglite"
pnpm --filter @vcoa/db org:create --slug demo-lab --name "Demo Lab" --chain 31337 `
  --registry 0x1FA5beB8B8DcD2Ec2C351BD19faD59dDff564E8f --issuer 1 `
  --domain verify.demolab.example --base-url https://verify.demolab.example
pnpm --filter @vcoa/api user:create --org demo-lab --email admin@demolab.example --name Admin --roles admin
$env:INSECURE_COOKIES = "1"
pnpm --filter @vcoa/api start
```

`user:create` prints a generated password once; set `VCOA_PASSWORD` to choose one. Configuration is
in [`.env.example`](.env.example).

## Signing in

1. `POST /api/v1/auth/login` with `{organization, email, password}` sets an HttpOnly session cookie and
   answers `{"secondFactor": "enrol"}` the first time, `"required"` after that.
2. First time only: `POST /api/v1/auth/totp/enrol` returns the TOTP secret and an `otpauth://` URI.
3. `POST /api/v1/auth/second-factor` with `{code}` completes sign-in.

Until step 3 a session can do nothing else. A cookie-authenticated request other than `GET` must send
the header `x-vcoa-csrf: 1`, which a cross-site form cannot set.

**Step-up.** Creating users and API keys, approval, supersession, revocation, and settings need a
second factor confirmed within the last 5 minutes. When it is older, the API answers `401` with
`"stepUp": true`; the client posts a new code to `/api/v1/auth/second-factor` and retries.

**API keys** (`Authorization: Bearer vcoa_…`) are shown once and stored as a SHA-256 hash. They carry
scopes, never `admin`, and can approve a COA only when the organization enables automatic publishing.

## Rules every route follows

Each route is declared in a registry (`src/http.ts`) with its permission, whether it needs step-up,
whether it changes state, and its request schema. From that:

- The guard checks the permission before the handler runs.
- A route that changes state does it through `ctx.mutate`, one transaction inside the organization's
  row-level security. The transaction must append to the audit log or it rolls back. A route that
  succeeds without an audit entry is a `500`.
- `test/audit.test.ts` holds one working example per state-changing route and fails if a route has
  no example or its example adds nothing to the audit log. A new route needs an example there.
- Errors are `application/problem+json` (RFC 9457).

## Audit log

Append-only and hash-chained per organization: each entry's `hash` is the SHA-256 of its canonical JSON
(`seq`, `at`, `actor`, `action`, `subject`, `data`, `prevHash`); the first `prevHash` is 64 zeros. The
database refuses update, delete, and truncate. `GET /api/v1/audit` returns the entries and the result
of checking the chain.
