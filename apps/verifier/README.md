# @vcoa/verifier

The public verifier (spec 9.4): a static single-page application where a shopper lands from a COA's
QR code, or drops a COA file. Every check in spec 6.7 runs in the visitor's browser with `core`; the
lab's server only supplies the proof bundle, which is checked like everything else. Proprietary
for now ([LICENSE](../../LICENSE)), and built to be publishable: anyone could then host it.

## Run it

```powershell
pnpm --filter @vcoa/verifier dev      # http://localhost:5173
pnpm --filter @vcoa/verifier build    # dist/, static files for any host
```

## Configuration: `/verifier.json`

Read at run time, so one reproducible build serves every lab and every mirror. The lab's own server
is never asked which chain endpoints to trust.

| Field | Meaning |
|---|---|
| `rpc` | Chain id to RPC endpoints: at least two per chain, run by different parties. Include the seal chain (spec 8.5) for the "Sealed into Ethereum" line. |
| `pin` | `{ chainId, registry, issuerId }`: a lab's own verifier pins its issuer (spec 6.5). Without it the issuer is resolved from the domain. |
| `explorers` | Chain id to a block explorer's transaction URL prefix, for the technical details |
| `apiBase` | Where the lab's API is; by default the page's own origin, the verification host |
| `brands` | Brands whose acknowledgments of a COA the page reads (spec 14.2): `[{ issuer, name, baseUrl }]`. Each is asked at `<baseUrl>/public/v1/acknowledgments/<recordHash>` (its host is added to the Content Security Policy), and core believes an answer only if the brand recorded it on-chain and has not revoked it. The page then says, beside "Match it to your product", that the brand says the COA is for its lot and product; a brand is named only by this configuration, never by what its host serves. |
| `regulator` | A regulator whose list of licensed labs the page reads (spec 14.1): `{ issuer, name, baseUrl }`. The list is fetched from `<baseUrl>/public/v1/licensed-labs` (its host is added to the Content Security Policy), and core believes it only if the regulator recorded it on-chain and has not revoked it. The page then says whether the lab that issued the COA is named in it, or warns that it is not. It is independent of `state`. |
| `state` | State mode (spec 14.1): `{ authority, name, metadataUrl?, labs? }`. Batch proofs are accepted only from the state's `authority` (an issuer), whose VRF key is read from its issuer metadata at `metadataUrl` (absolute, or on this host; by default the on-chain `metadataURI`, which the Content Security Policy admits only on this host) and used only if the document hashes to its on-chain `metadataHash`. The batch history then counts every lab under the batch, named from `labs` (issuer id to name). |
| `allowSingleRpc`, `allowDevelopmentHosts` | Development only |

[public/verifier.json](public/verifier.json) is the development file (a local chain, one endpoint). Every deployment
replaces it. A visitor may bring their own endpoints with `?rpc=<url>&rpc=<url>`.

## Routes

`/` (drop a file or a saved proof bundle, or type an id or link), `/v/{coaId}` and `/V/{COAID}` (the QR landing), `/bale` (check one bale), `/journey` (follow a bale across the parties), `/about`,
`/independent`. English and Spanish: `?lang=es`, else the browser's preference; nothing is stored.

## One bale

`/bale` checks a single bale of a lot (spec 6.4, evidence proofs; [docs/cotton-traceability.md](../../docs/cotton-traceability.md)). The reader drops a **bale proof file**, and the bale's own file if they have it:

```json
{ "type": "bale-proof", "v": 1, "coaId": "<the certificate's id>", "proof": { "leaf": {…}, "leafHash": "…", "root": "…", "index": 6, "size": 25, "path": ["…"] } }
```

The page fetches the certificate the file names and checks it as any certificate is, with the bale's proof added, then says one of five things (`baleVerdict` in [src/verify.ts](src/verify.ts)): the bale is covered (the certificate is genuine and current, it lists the bale, and the proof leads to a root on the chain); covered but the certificate was replaced; not covered; the bale's file is not the one its record commits to; or the certificate could not be relied on. The bale's file is hashed on the device and never uploaded; only the lab's own URLs are fetched. The page says what it cannot show: that the bale in hand is the tagged one, or that the values were measured correctly. A saved proof is checked by [test/bale.test.ts](test/bale.test.ts), against a certificate with an evidence root on a replayed chain.

`/bale/{coaId}/{leafHash}` is the page a QR on a bale tag leads to: it fetches the proof from this host (`GET /public/v1/coas/{coaId}/evidence/{leafHash}`) and checks it at once, and the reader can still drop the bale's own file onto it. The host's answer must be for the certificate and the bale in the link; one that answers with another bale's proof is refused ("not this bale's proof"). If the lab has no proof for that bale, or its root is not on the blockchain yet, the page says so.

## Following a bale across the parties

`/journey` takes a **journey file**, one step per party that handled a bale:

```json
{ "type": "bale-journey", "v": 1, "steps": [
  { "base": "https://gin.example", "coaId": "<the gin's certificate>", "tag": "<the bale's tag>" },
  { "base": "https://warehouse.example", "coaId": "…", "tag": "…" }
] }
```

A step names the party's verification host, its certificate, and the bale by its tag (the label the
certificate gives its evidence) or by its leaf's fingerprint (`leaf`). For each step the page checks
the certificate on that party's own host, with the issuer its domain names (a host other than this
page's has no pinned issuer: the same domain trust as any link, 6.5), and then finds the bale in it
and checks its proof as `/bale` does. It says, per party: covered; covered but the certificate was
replaced; the certificate does not list the bale; not covered; or why not (the server could not be
reached, the proof is not on the blockchain yet, the answer was not this bale's proof). A certificate
that is genuine and does not list the bale is a gap, said by the party's own record on the
blockchain; it is a gap to ask about, not proof the bale was never there. The steps must all be for
the same bale, and the page warns if they are not.

The file chooses the parties, so the page shows who each one is (its name and domain, from its
certificate) and says so: the reader decides whether they are the parties that should be handling
the bale. Hosts must be https (http only for localhost). `pnpm demo:cotton-network` writes two
journey files and runs this code on them against four hosts of its own.

## The result

```mermaid
flowchart TB
  how{"How the reader came"}
  how -->|"QR code or link /v/{coaId}"| link["Fetch the proof bundle<br/>from /public/v1 on this host"]
  how -->|"drops the PDF"| file["Hash it on the device<br/>it is never uploaded"]
  how -->|"drops a saved proof bundle"| saved["Use the saved bundle<br/>the lab's server is not needed"]
  file --> lookup["Find the record by the file's hash<br/>under the pinned issuer"]
  lookup -->|"no record that is not void"| nf["NOT_FOUND: no record of this file"]
  lookup --> fetch["Its bundle from the lab,<br/>when the lab's server answers"]
  link --> core
  fetch --> core
  saved --> core
  rpc["Every chain read: one block, from two<br/>RPC providers whose answers must agree"] -.-> core
  core["Core checks<br/>bundle and record schemas · record hash · coaId · issuer<br/>file hash · on-chain record and fields · effective status<br/>issuer binding when resolved from a domain"]
  core -->|"chain unreadable, providers disagree"| err["ERROR: could not check"]
  core -->|"from the lab's API, issued in the last 24 hours,<br/>not on-chain yet"| pend["PENDING: recording in progress"]
  core -->|"a core check fails"| inv["INVALID: does not match the lab's record"]
  core -->|"every core check passes"| status{"Effective status<br/>on-chain"}
  status -->|active| valid["VALID: authentic and current"]
  status -->|superseded| sup["VALID_SUPERSEDED: replaced, with a link"]
  status -->|revoked| rev["REVOKED: withdrawn, with the reason"]
  valid & sup & rev & pend --> ext["Extended checks, shown beside the verdict as warnings, never hidden:<br/>finality · time of issue · the intake and its timing · batch proof<br/>batch history · results consistency · the Ethereum seal"]
```

The verdict appears as soon as the core checks finish (`verifyCore`); the extended checks then fill
in beside it, and any that fail or warn are shown as warnings, never left out. The lab's details
(who, the product to match, results, batch history, the document) appear only beside a verdict that
checked them: valid, replaced, withdrawn, or "recording in progress", which says it is not yet
verified. An invalid result shows what failed, not the lab's claims. Every page states what a result
does not prove (spec 3.3). Text from a COA is rendered as text.

The product to match and the results are drawn by [src/record-view.tsx](src/record-view.tsx), exported as
`@vcoa/verifier/record-view`. The lab console renders the same components in its preview, so a lab
sees a draft exactly as a reader will; the console gives them React, the verifier Preact.

A dropped file is read and hashed on the device. Only its hash, and lookups by it, leave; a test
proves no request carries a body. The file check works with the lab's API switched off when the
issuer is pinned, since the record is found on-chain by the file's hash.

A proof bundle saved from a result page ("Download the proof bundle") can be dropped later, alone or
with the PDF (`verifyBundle`). It is checked against the chain only: nothing is asked of the lab's
API, so the verdict and the batch history work with that server off (plan P7.5).

## Tests

`pnpm --filter @vcoa/verifier test`: every verdict vector in [packages/core/test-vectors/verdicts](../../packages/core/test-vectors/verdicts)
run through the browser code path (link and file), the order in which results arrive, the file
never leaving the device, routes, languages, and the result page for every verdict in both
languages, including that COA text cannot inject markup.

The BLS code behind batch history and the PDF viewer (pdf.js) are separate chunks, fetched only
when needed; [test/build.test.ts](test/build.test.ts) builds the app and checks it. The viewer draws pages onto
canvases only: no forms, no live links, and no PDF JavaScript, since pdf.js's scripting sandbox is
never part of the build (the test checks that too). It shows a file from the lab's server only if
its SHA-256 is the one on record.

## Security

[tooling/sri.ts](tooling/sri.ts) adds Subresource Integrity at build time: integrity attributes on the entry script
and stylesheet, and an import map whose `integrity` table covers every chunk, including those loaded
later (browsers apply it to dynamic imports). The import map is the page's only inline script; its
hash goes to `dist/csp-hashes.json`.

Headers are per deployment, since `connect-src` names that deployment's RPC endpoints. After `pnpm
build`, with the deployment's `dist/verifier.json` in place, `pnpm headers` writes `dist/_headers`
(a strict CSP: `default-src 'none'`, scripts from the site and the import map's hash, connections
only to the site and the configured RPC endpoints, no framing; `Referrer-Policy: no-referrer`,
`X-Robots-Tag: noindex`, `nosniff`, and more) and `dist/_redirects` (every route to the one page).
Hosts that read neither file must serve the same headers (`securityHeaders()` in
[tooling/headers.ts](tooling/headers.ts)) and must compress (gzip or brotli). [robots.txt](public/robots.txt) disallows everything.

## Budgets

- The script every visitor downloads before a verdict: under 110 KB gzipped (92 KB now; the build
  test fails above the budget). The page ships Preact in place of React ([vite.config.ts](vite.config.ts) aliases
  it), and its chain client carries only the three reads the registry reader makes.
- Time to verdict: under 2.5 s on Lighthouse's "slow 4G" (1.6 Mbps, 150 ms latency) with the CPU
  slowed four times, from a cold cache (2.2 s now). The configuration is preloaded, the bundle is
  fetched as soon as the script runs, the chain's block is pinned while the bundle arrives, and
  reads made together go as one batch.

## Browser tests

[tests/e2e](../../tests/e2e) runs a phone-sized Chromium against the whole local stack (chain, API, worker, and this
verifier served with its real headers): every verdict, the file check with the lab's API switched
off, the PDF viewer, Spanish, the uppercase QR route, and the budget. On every page it fails on a
request to any host other than the verification host and the RPC endpoint, on any CSP violation,
and on any accessibility violation (axe-core, WCAG 2.2 AA). A third lab in the stack runs state
mode ([tests/e2e/specs/policy.spec.ts](../../tests/e2e/specs/policy.spec.ts)): a batch tested at two
labs, each lab's counts and never its results, "Sealed into Ethereum" from a second chain, and a
regulator document with a substituted key refused.

## State mode

With a `state` block in `/verifier.json` (spec 14.1) the verifier is the state's: it accepts batch
proofs only under the state's key, which it takes from the state's issuer document only when that
document hashes to the state's `metadataHash` on-chain, so the host serving it cannot swap the key.
It then reads the batch under every issuer in the registry's `batchIssuers`, and the batch history
says how many labs, gives each lab's counts by name, names each entry's lab, and says that results
are never shown. If the state's host serves a list of the lot's parties (`/public/v1/lots/{ref}/parties`),
the page fetches it, and core believes it only if the state recorded it on-chain and has not revoked
it: then the history says every issuer in it is named as a party, or names the ones that are not
(a warning, never a change of verdict) and marks their entries. The state's own entry, its recorded
list, is shown under its name and is not counted as a lab.

With a `regulator` block, the page also reads the regulator's list of licensed labs and, under "Who issued it", says that the lab is named in it, or warns that it is not (never a change of verdict). The list says who is licensed now, not who was when the COA was issued, and the page says so.

## Reproducible build

`pnpm --filter @vcoa/verifier build` writes `dist/build.json` (every file's SHA-256) and prints the
build hash: the SHA-256 of the sorted `<sha256>  <path>` lines, as `sha256sum` prints them, leaving
out what a deployment supplies (`verifier.json`, `_headers`, `_redirects`). The same source and
lockfile give the same hash on any machine; a test builds twice and compares, and CI compares the
Windows and Linux builds. The `/independent` page shows the hash of the build a site serves, so
anyone can compare it with the published one; the hash is published with each release (plan P11).
