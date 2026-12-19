# @vcoa/api

The lab's API (spec 9.2): sign-in, administration, intakes, COAs, and the public endpoints.
Proprietary (spec section 12).

## Run it locally

```powershell
$env:PGLITE_DIR = ".data/pglite"
pnpm --filter @vcoa/db org:create --slug demo-lab --name "Demo Lab" --chain 31337 `
  --registry 0x1FA5beB8B8DcD2Ec2C351BD19faD59dDff564E8f --issuer 1 `
  --domain verify.demolab.example --base-url https://verify.demolab.example
pnpm --filter @vcoa/api vrf-key:create --org demo-lab --key-id k1
pnpm --filter @vcoa/api user:create --org demo-lab --email admin@demolab.example --name Admin --roles admin
$env:INSECURE_COOKIES = "1"
pnpm --filter @vcoa/api start
```

`user:create` prints a generated password once; set `VCOA_PASSWORD` to choose one. `vrf-key:create`
makes the organization's first VRF key for batch references (spec 6.3). Configuration is in
[.env.example](.env.example).

## VRF keys and their secrets

The service holds each organization's VRF secrets (spec 10.2). In development they are plain files
under `SECRETS_DIR`. In production set `SECRETS_MASTER_KEY` (32 bytes as hex, from a secret
manager): each secret is then encrypted with AES-256-GCM under it, its name bound in as additional
data, and stored in the file storage under `secrets/` (`SealedSecretStore` in `@vcoa/db`).

Every key needs an offline backup. An administrator downloads one from the console's settings
(`POST /api/v1/settings/vrf-keys/{keyId}/backup`, with a fresh second factor), or the operator
writes one:

```powershell
$env:VCOA_BACKUP_PASSPHRASE = "<at least 12 characters>"
pnpm --filter @vcoa/api vrf-key:backup --org demo-lab --key-id k1 --out k1-backup.json
```

The file is a `vrf-key-backup` document: the secret encrypted with AES-256-GCM under a key derived
from the passphrase with scrypt (cost 2^17, block size 8, parallelism 1), with every other member
bound in, so a backup cannot be relabelled. If the store ever loses a secret, put it back with
`vrf-key:restore --org demo-lab --in k1-backup.json` (same passphrase variable): it checks that the
backup is this issuer's and gives the key's published public key. Both are in the audit log.

Replacing the key in use (`vrf-key:rotate`, or the console) makes a new key that waits while the
old one keeps signing, and prepares the issuer document that lists it; it takes over once the issuer
admin has set that document on-chain. Declaring a key lost (`vrf-key:lost --key-id <id>`) is only
for a key neither the store nor a backup has: it takes effect at once, with a replacement if it was
in use. Both print the call the admin sends (spec 10.2).

## Signing in

1. `POST /api/v1/auth/login` with `{organization, email, password}` sets an HttpOnly session cookie and
   answers `{"secondFactor": "enrol"}` the first time, `"required"` after that.
2. First time only: `POST /api/v1/auth/totp/enrol` returns the TOTP secret, an `otpauth://` URI,
   and that URI as a QR code (`qrSvg`) for an authenticator app to scan.
3. `POST /api/v1/auth/second-factor` with `{code}` completes sign-in.

`GET /api/v1/auth/me` says who is signed in: user id, email, roles, and the organization
(`org: {id, slug, name}`). The role table is also exported on its own, with no dependencies, as
`@vcoa/api/roles`, for the console.

Until step 3 a session can do nothing else. A cookie-authenticated request other than `GET` must send
the header `x-vcoa-csrf: 1`, which a cross-site form cannot set.

**Step-up.** Creating users and API keys, approval, supersession, revocation, and settings need a
second factor confirmed within the last 5 minutes. When it is older, the API answers `401` with
`"stepUp": true`; the client posts a new code to `/api/v1/auth/second-factor` and retries.

**API keys** (`Authorization: Bearer vcoa_…`) are shown once and stored as a SHA-256 hash. They carry
scopes, never `admin`, and can approve a COA only when the organization enables automatic publishing.

## Rules every route follows

Each route is declared in a registry ([src/http.ts](src/http.ts)) with its permission, whether it needs step-up,
whether it changes state, and its request schema. From that:

- The guard checks the permission before the handler runs.
- A route that changes state does it through `ctx.mutate`, one transaction inside the organization's
  row-level security. The transaction must append to the audit log or it rolls back. A route that
  succeeds without an audit entry is a `500`.
- [test/audit.test.ts](test/audit.test.ts) holds one working example per state-changing route and fails if a route has
  no example or its example adds nothing to the audit log. A new route needs an example there.
- Errors are `application/problem+json` (RFC 9457), with a `requestId` that matches the response's
  `x-request-id` header and the logs.
- Every authenticated write accepts an `Idempotency-Key` header ([src/idempotency.ts](src/idempotency.ts)): a repeat
  with the same key gets the first answer, marked `Idempotent-Replayed: true`, and acts once. Keys
  belong to their caller and last 24 hours; a different request under the same key is `422`, and a
  repeat while the first runs is `409`. A multipart upload is matched by its fields and file
  hashes, since every client picks a different boundary.
- `GET /api/v1/openapi.json` is an OpenAPI 3.1 document generated from the registry: every route,
  its access rule (`x-access`, `x-step-up`), parameters, and request schema.

## Intakes

`POST /api/v1/intakes` takes the intake record (spec 6.2.2) without its envelope: the service adds
`type`, `v`, `nonce`, `issuer`, and `intakeId`, and `receivedAt` defaults to now. In one transaction
it then:

1. checks the record against the schema (`400`) and the organization's profile, whose tracking rules
   apply to intakes (`422`, with each finding and the rule it comes from);
2. resolves the batch reference: the first time a tracking key is seen it is signed under every VRF
   key that is not lost, the sigmas are stored in `batches`, and the active key's reference becomes
   the one written on-chain for that tracking key from then on (`409` if there is no active key);
3. stores the intake, queues a `record` operation in `chain_ops`, and writes the audit entry.

Any failure rolls back all of it. An intake is never edited. `POST /api/v1/intakes/{intakeId}/revoke`
(approver, fresh second factor, never an API key) stores a revocation notice (spec 7.2) and queues a
`revoke` operation; the intake stays in the batch history, shown as revoked. `GET /api/v1/intakes`
lists newest first with a cursor and filters (`state`, `purpose`, `labSampleId`, `batchRef`); `GET
/api/v1/intakes/{intakeId}` adds the chain operations and the COAs that name the intake.

## COAs

States: `reserved → draft → submitted → approved → recorded`, then perhaps `superseded` or `revoked`;
`failed` if recording cannot succeed (spec 9.2).

```mermaid
stateDiagram-v2
  [*] --> reserved: POST /coas/reserve
  [*] --> draft: POST /coas
  reserved --> draft: POST /coas with the reserved coaId
  draft --> draft: PATCH
  draft --> submitted: submit, with no error findings
  submitted --> draft: PATCH
  submitted --> approved: approve, fresh second factor
  approved --> recorded: the worker sees it on-chain
  recorded --> approved: a reorganization dropped its block
  approved --> failed: the registry refuses it
  approved --> superseded: its correction is approved
  recorded --> superseded: its correction is approved
  approved --> revoked: revoke
  recorded --> revoked: revoke
  superseded --> [*]
  revoked --> [*]
```

Issued means `approved`, `recorded`, or `superseded`: the COA's bundle and file are served from
then on, and still when `revoked`, so a reader sees the withdrawal. Approval issues the COA; the
chain catches up seconds later, and the verifier shows "Recording in progress" until it has.

| Call | Who | What |
|---|---|---|
| `POST /coas/reserve` | publisher | A `coaId`, its link, and QR artwork, for a report tool that prints the QR code (6.8) |
| `POST /coas` | publisher | Multipart: `file` (the PDF), `sha256` (its hash, computed before upload), `draft` (JSON), and optionally `intakeId` and a reserved `coaId`. The server hashes the file again and refuses a mismatch (`422`), a file that is not a PDF (`415`), or a body over `maxUploadBytes` (`413`). |
| `PATCH /coas/{coaId}` | publisher | JSON `{draft?, intakeId?, supersession?}`, or multipart to replace the file as well. `draft` replaces the whole draft. Editing a submitted COA returns it to draft. |
| `POST /coas/{coaId}/submit` | publisher | Refused (`422`) while any finding is an error |
| `POST /coas/{coaId}/approve` | approver, fresh second factor; an API key only with automatic publishing | Builds the final record with a fresh nonce, resolves its batch reference, hashes it, and queues it, in one transaction. A COA with no intake needs `noIntakeReason` (`legacy`, `intake-not-recorded`, `other`). |
| `POST /coas/{coaId}/supersede` | approver, fresh second factor | A new draft pre-filled from the record, with `{reasonCode, reason, authorization?}`. One open successor at a time. On approval it carries `revision` + 1 and `supersedes`, and the old COA becomes `superseded`. |
| `POST /coas/{coaId}/revoke` | approver, fresh second factor | A revocation notice and a queued `revoke`. A superseded COA cannot be revoked (the registry refuses it); revoke its successor. |
| `POST /coas/{coaId}/unpublish` | approver, fresh second factor | `{reason}`. The file and bundle stop being served and the public endpoints answer `410`; the on-chain record remains (9.8). |
| `GET /coas`, `GET /coas/{coaId}` | read | List (filters `state`, `intakeId`, `labSampleId`) and read; a draft carries its findings |
| `GET /coas/{coaId}/file`, `qr.svg`, `qr.png`, `bundle` | read | The exact file; QR artwork (the link in uppercase, QR alphanumeric mode); the proof bundle (6.6) once approved |
| `GET /coas/{coaId}/evidence/{leafHash}/qr.svg`, `qr.png` | read | QR artwork for a bale the COA lists: the link `<verifyBaseUrl>/bale/<coaId>/<leafHash>` as is. `404` if the COA does not list the leaf. |

A draft is the lab's part of the record. The service sets the envelope (`type`, `v`, `nonce`, `issuer`),
`coaId`, `file`, `sample.intake`, `report.revision`, and `report.supersedes`, and refuses a draft that
sets any of them. Every response for a draft carries its findings, and `ready` says whether it can be
submitted:

- `schema`: what the record still lacks (6.2.1);
- `profile`: the jurisdiction profile's errors and warnings, with the rule each comes from (9.9);
- `links`: no intake linked (warning), an intake never recorded (error) or revoked (warning), a
  tracking key different from the intake's (error: they would not share a batch reference), and a
  file already on another issued COA (error: the registry refuses it, 7.4);
- `consistency`: arithmetic checks on the results (6.7), for information.

The bundle needs the organization's active issuer metadata document (6.5); until there is one, the
bundle call answers `409`.

## Issuer metadata

`PUT /api/v1/settings/issuer-metadata` (admin, fresh second factor) takes the lab's details (`name`,
`displayName`, `licenses`, `accreditations`, `registries`, `contact`) and builds the document around
them: `domain` and `verifyBaseUrl` from the organization, every VRF key, the disclosure policy, and
the time. `registries` must list the organization's own registry. The answer is the document, its
`metadataHash`, its `metadataURI`, and the `setIssuerMetadata` call for the issuer admin to send from
their own wallet; the service never holds that key. After sending it, the admin calls `POST
/api/v1/settings/issuer-metadata/activate`, and from then on that document is the one served and put
in bundles. `GET /api/v1/settings/issuer-metadata` shows the active and prepared documents with their
hashes.

## A shared batch authority (state mode)

In state mode (spec 14.1; plan P8.10) the state, or a contractor for it, holds one VRF key for the
jurisdiction, so every lab gets the same batch reference for the same batch and a reader sees the
batch's history at every lab. The API takes a `BatchAuthority` (`createApp({ batchAuthority })`;
[src/batch-authority.ts](src/batch-authority.ts) has `localBatchAuthority` for demonstrations and
tests; a real state's service sits behind the same interface). An organization whose setting
`sharedBatchAuthority` is on then takes its references only from it:

```mermaid
flowchart LR
  intake["Intake or approval<br/>names a tracking key"] --> kept{"This lab already holds<br/>the authority's proof<br/>for the batch?"}
  kept -->|yes| same["Use the kept reference"]
  kept -->|no| configured{"An authority<br/>configured?"}
  configured -->|no| refuse["503 No batch authority:<br/>never signs alone"]
  configured -->|yes| ask["Ask the authority for its proof<br/>of the normalized tracking key"]
  ask --> store["Keep the proof in authority_batches;<br/>the reference is fixed from now on"]
  store --> same
  same --> chain["The reference goes on-chain<br/>with the record"]
```

The proof goes in the bundle (`batch.proofs`, under the authority's issuer), and a state's
verifier accepts no other. Keeping the first proof means a later change of the state's key never
moves a batch to a new reference.

### The authority as a service (plan P12.2)

The state's side is a process of its own, [src/batch-authority-main.ts](src/batch-authority-main.ts)
(`pnpm --filter @vcoa/api authority`), built on [src/batch-authority-service.ts](src/batch-authority-service.ts).
It has no database and answers one question: `POST /v1/proofs` with a tracking key
(`{ scheme, jurisdiction, id }`) returns `{ authority, keyId, sigma, batchRef }`. It normalizes the id
itself, so a lab cannot get two references for one batch by writing its id two ways.

- **Keys.** A keys file (`{ keys: [{ id, secretKey, status }] }`, or the same JSON in `AUTHORITY_KEYS`
  from a secret manager) with exactly one active key; a retired key is kept so its public key stays
  known, a lost one never signs. A key outside the curve's range is refused when the file is read.
  `key:create` writes a new file (never over an old one, mode 0600) and prints the public key that
  the authority's issuer metadata must carry; `key:show` prints the public keys. The secret is never
  logged or served. Plain files are the development form. In production the keys are one sealed
  secret, in the same sealed store the lab API keeps its VRF keys in (spec 10.2): AES-256-GCM under a
  master key held outside the storage. `key:create --sealed <name>` makes it and prints the reference
  for `AUTHORITY_KEYS_SECRET`; `key:rotate --secret <ref> --to <name> --id <new id>` seals a new set (a
  new key active, the old one retired, since a secret is never changed) and prints the new public key,
  which the issuer metadata must carry, and be on-chain, before the service is pointed at the new
  reference. The master key (`SECRETS_MASTER_KEY`) is the operator's, in their vault.
- **Access.** Each lab has a credential the operator mints (`lab:add`, a 256-bit random token shown
  once); the service keeps only its SHA-256 and the lab's issuer. No known credential is a `401`.
  A credentialed lab that is not licensed now is a `403`: with `AUTHORITY_LICENSED_FILE` set to the
  regulator's list of licensed labs (the document its `/public/v1/licensed-labs` serves), a lab off
  the list is refused within a minute, and a missing or malformed list licenses nobody. A lab is
  limited to 600 requests a minute (`429`).
- **Log.** One JSON line per request on stdout: when, which lab, what came of it, and the SHA-256 of
  the tracking key, never the token, the secret key, or the id itself.
- **Metadata.** `AUTHORITY_METADATA_FILE` is served byte for byte at `/.well-known/coa-issuer.json`; it
  must be the document whose hash is the authority's on-chain `metadataHash`, carrying the keys'
  public keys, which is what a state's verifier checks.

A lab asks it with `httpBatchAuthority` ([src/batch-authority-client.ts](src/batch-authority-client.ts)),
configured by `BATCH_AUTHORITY_URL`, `_TOKEN`, `_ISSUER` and `_KEYS` (the authority's public keys by key
id) in the API's and the gateway's environment. The lab does not trust the answer: the proof must
verify under the key it names, and give the reference it states; a service that refuses, is down,
or lies is a `502` for that intake or COA, and nothing is recorded under a guess. The service speaks
plain HTTP on `127.0.0.1` by default: put TLS in front of it, since the token is a bearer secret.

### A lot's parties

An organization that is a lot authority says which issuers are the parties of a lot (spec 14.1).
`PUT /api/v1/lot-parties` (an administrator, with a fresh second factor) takes `{ batchRef, parties }`,
builds the list document (parties in a fixed order, none twice), keeps it in `lot_parties`, and
queues its hash for the chain as a `Statement` under the lot's reference, in the same transaction
(9.3). Changes to one lot are serialized, and a database index allows one list in force per lot. A different list for the same lot revokes the one it replaces (reason 255, other), first; the same
list again changes nothing; a list that was replaced cannot be set again, because a revoked record
cannot be recorded again (`409`). `GET /api/v1/lot-parties` lists them, with whether each is
on-chain. The public endpoint `GET /public/v1/lots/{batchRef}/parties` serves the current list, but
only once its Statement is on-chain; a verifier believes it only if the Statement is there and not
revoked, so this host cannot add a party. Not built: the service does not issue the lot references
themselves (the state's authority is the separate service above).

### The licensed labs

An organization that is a regulator says which issuers it licenses (spec 14.1). `PUT /api/v1/licensed-labs`
(an administrator, with a fresh second factor) takes `{ labs }`, builds the list document (labs in a
fixed order, none twice, a serial `seq` that counts the lists from 1), keeps it in `statement_docs`
(migration 0017, which transparency reports and brand acknowledgments will use too), and queues its
hash for the chain as a `Statement` under the regulator's own issuer, in the same transaction (9.3).
Changes are serialized, and a database index allows one list in force. A different list revokes the one
it replaces (reason 255, other), first; the same labs again change nothing; a lab taken off and put
back is a new list (the serial), not a refused one. `GET /api/v1/licensed-labs` lists them. The
public endpoint `GET /public/v1/licensed-labs` serves the current list once its Statement is
on-chain; a verifier believes it only if the Statement is there and not revoked, so this host cannot
add a lab. The shared mechanism is `src/statement-docs.ts`.

### Brand acknowledgments

An organization that is a brand says, on the chain, that a COA is for its lot and product (spec 14.2).
`PUT /api/v1/brand-acks` (an administrator, with a fresh second factor) takes the COA (its issuer and
record hash), `lot` and `product`, keeps the acknowledgment in `statement_docs`, and queues its hash for
the chain as a `Statement` under the brand's own issuer, replacing and revoking the one before it; the
same words again change nothing, and the same words after a withdrawal are a new acknowledgment (its
serial). `DELETE /api/v1/brand-acks/{recordHash}` withdraws it (a revocation) and `GET /api/v1/brand-acks`
lists them. The public endpoint `GET /public/v1/acknowledgments/{recordHash}` serves the one in force
once its Statement is on-chain. A verifier reads it only from a brand it is configured with (`brands` in
`/verifier.json`, or `--brand`).

### Transparency reports

`POST /api/v1/transparency/{period}` (an administrator, with a fresh second factor) makes the report
for a finished month (spec 14.3): it counts the COAs the chain shows this lab recorded in the month
(by the block time in `chain_records`), commits to them with a Merkle root, keeps the report in
`statement_docs`, and queues its hash for the chain as a `Statement`, replacing and revoking the report
before it. It refuses (`409`) a month that is not over, a month in which a COA was approved and is not
on the chain yet (the report could leave it out), and a month with no COA. `GET /api/v1/transparency`
lists the reports. The public endpoints `GET /public/v1/transparency/{period}`, `.../leaves` and
`.../proof/{recordHash}` serve the report, what it commits to, and one COA's proof, only once the
Statement is on-chain; the leaves are rebuilt from the chain records each time, and a month whose COAs
no longer match its report is not served (`503`) rather than served wrong. `coa-verify transparency`
checks a report against the chain.

## Public endpoints

Under `/public/v1` on the verification host (spec 9.2), found by the request's host: one organization
per host, enforced by a unique index; a proxy in front strips any base path of `verifyBaseUrl`. No
authentication (any credentials sent are ignored), `Access-Control-Allow-Origin: *`,
`X-Robots-Tag: noindex`, and a per-client limit (`publicRateLimit`, default 120 a minute; `429` with
`Retry-After`). Limits, here and on sign-in, are counted in memory by default, so each API instance counts on its own; `RATE_LIMIT_STORE=database` counts them in the `rate_limits` table, shared by every instance, with one write per counted request and the keys stored only as hashes. Set `TRUST_PROXY=1` only behind a proxy that sets `X-Forwarded-For` and
`X-Forwarded-Host`.

| Path | Returns |
|---|---|
| `GET /coas/{coaId}` | The proof bundle, `Cache-Control: private`. Without `anchor` until recorded, so the verifier shows `PENDING`. `404` if unknown or not issued, `410` if unpublished. |
| `GET /coas/{coaId}/file` | The exact file bytes |
| `GET /coas/by-record/{recordHash}`, `GET /coas/by-file/{sha256}` | The bundle for a record hash or a file hash (the newest issued COA with that file) |
| `GET /coas/{coaId}/evidence/{leafHash}` | The evidence proof of one leaf the COA's record lists (a bale), as the verifier's `/bale` page reads it, `Cache-Control: private`. `404` if the COA does not list the leaf, `409` while the leaf's root is not on-chain. |
| `GET /acknowledgments/{recordHash}` | The brand's current acknowledgment of a COA (spec 14.2), once its Statement is on-chain. `404` if none. |
| `GET /transparency/{period}`, `.../leaves`, `.../proof/{recordHash}` | A month's transparency report, what it commits to, and one COA's proof (spec 14.3), once its Statement is on-chain. `404` if none. |
| `GET /licensed-labs` | The regulator's current list of licensed labs (spec 14.1), once its Statement is on-chain. `404` if none. |
| `GET /lots/{batchRef}/parties` | The lot authority's current list of a lot's parties (spec 14.1), once its Statement is on-chain. `404` if none. |
| `GET /issuer`, and `/.well-known/coa-issuer.json` | The active issuer metadata document |
| `GET /config` | Chain, registry, `issuerId`, and suggested RPC endpoints (`rpcHints`), as hints |
| `GET /seals` | Every seal recorded on the seal chain, oldest first: the document, its hash, the transaction, when it was recorded (spec 8.5). `404` if the issuer does not seal. |
| `GET /seals/{sealHash}` | One seal with its ordered list of logs, which rebuild its root; anyone may mirror it and check it against the records chain (`coa-verify seal`) |

A COA's bundle carries a seal proof (`seals`) once a recorded seal covers its block: the seal, the
record's `Recorded` log, its position, and the audit path to the seal's root. The issuer document
lists the lab's sealer as a registry with role `seal`, which is how verifiers accept its seals.

## Audit log

Append-only and hash-chained per organization, kept by `@vcoa/db` so the worker and operator commands
write to the same chain (`org.create` is the first entry): each entry's `hash` is the SHA-256 of its canonical JSON
(`seq`, `at`, `actor`, `action`, `subject`, `data`, `prevHash`); the first `prevHash` is 64 zeros. The
database refuses update, delete, and truncate. `GET /api/v1/audit` returns the entries and the result
of checking the chain.
