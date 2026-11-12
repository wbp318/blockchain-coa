# @vcoa/verifier

The public verifier (spec 9.4): a static single-page application where a shopper lands from a COA's
QR code, or drops a COA file. Every check in spec 6.7 runs in the visitor's browser with `core`; the
lab's server only supplies the proof bundle, which is checked like everything else. Open source
(Apache-2.0).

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
| `rpc` | Chain id to RPC endpoints: at least two per chain, run by different parties |
| `pin` | `{ chainId, registry, issuerId }`: a lab's own verifier pins its issuer (spec 6.5). Without it the issuer is resolved from the domain. |
| `explorers` | Chain id to a block explorer's transaction URL prefix, for the technical details |
| `apiBase` | Where the lab's API is; by default the page's own origin, the verification host |
| `allowSingleRpc`, `allowDevelopmentHosts` | Development only |

`public/verifier.json` is the development file (a local chain, one endpoint). Every deployment
replaces it. A visitor may bring their own endpoints with `?rpc=<url>&rpc=<url>`.

## Routes

`/` (drop a file or a saved proof bundle, or type an id or link), `/v/{coaId}` and `/V/{COAID}` (the QR landing), `/about`,
`/independent`. English and Spanish: `?lang=es`, else the browser's preference; nothing is stored.

## The result

The verdict appears as soon as the core checks finish (`verifyCore`); the extended checks then fill
in beside it, and any that fail or warn are shown as warnings, never left out. The lab's details
(who, the product to match, results, batch history, the document) appear only beside a verdict that
checked them: valid, replaced, withdrawn, or "recording in progress", which says it is not yet
verified. An invalid result shows what failed, not the lab's claims. Every page states what a result
does not prove (spec 3.3). Text from a COA is rendered as text.

The product to match and the results are drawn by `src/record-view.tsx`, exported as
`@vcoa/verifier/record-view`. The lab console renders the same components in its preview, so a lab
sees a draft exactly as a reader will; the console gives them React, the verifier Preact.

A dropped file is read and hashed on the device. Only its hash, and lookups by it, leave; a test
proves no request carries a body. The file check works with the lab's API switched off when the
issuer is pinned, since the record is found on-chain by the file's hash.

A proof bundle saved from a result page ("Download the proof bundle") can be dropped later, alone or
with the PDF (`verifyBundle`). It is checked against the chain only: nothing is asked of the lab's
API, so the verdict and the batch history work with that server off (plan P7.5).

## Tests

`pnpm --filter @vcoa/verifier test`: every verdict vector in `packages/core/test-vectors/verdicts`
run through the browser code path (link and file), the order in which results arrive, the file
never leaving the device, routes, languages, and the result page for every verdict in both
languages, including that COA text cannot inject markup.

The BLS code behind batch history and the PDF viewer (pdf.js) are separate chunks, fetched only
when needed; `test/build.test.ts` builds the app and checks it. The viewer draws pages onto
canvases only: no forms, no live links, and no PDF JavaScript, since pdf.js's scripting sandbox is
never part of the build (the test checks that too). It shows a file from the lab's server only if
its SHA-256 is the one on record.

## Security

`tooling/sri.ts` adds Subresource Integrity at build time: integrity attributes on the entry script
and stylesheet, and an import map whose `integrity` table covers every chunk, including those loaded
later (browsers apply it to dynamic imports). The import map is the page's only inline script; its
hash goes to `dist/csp-hashes.json`.

Headers are per deployment, since `connect-src` names that deployment's RPC endpoints. After `pnpm
build`, with the deployment's `dist/verifier.json` in place, `pnpm headers` writes `dist/_headers`
(a strict CSP: `default-src 'none'`, scripts from the site and the import map's hash, connections
only to the site and the configured RPC endpoints, no framing; `Referrer-Policy: no-referrer`,
`X-Robots-Tag: noindex`, `nosniff`, and more) and `dist/_redirects` (every route to the one page).
Hosts that read neither file must serve the same headers (`securityHeaders()` in
`tooling/headers.ts`) and must compress (gzip or brotli). `robots.txt` disallows everything.

## Budgets

- The script every visitor downloads before a verdict: under 110 KB gzipped (92 KB now; the build
  test fails above the budget). The page ships Preact in place of React (`vite.config.ts` aliases
  it), and its chain client carries only the three reads the registry reader makes.
- Time to verdict: under 2.5 s on Lighthouse's "slow 4G" (1.6 Mbps, 150 ms latency) with the CPU
  slowed four times, from a cold cache (2.2 s now). The configuration is preloaded, the bundle is
  fetched as soon as the script runs, the chain's block is pinned while the bundle arrives, and
  reads made together go as one batch.

## Browser tests

`tests/e2e` runs a phone-sized Chromium against the whole local stack (chain, API, worker, and this
verifier served with its real headers): every verdict, the file check with the lab's API switched
off, the PDF viewer, Spanish, the uppercase QR route, and the budget. On every page it fails on a
request to any host other than the verification host and the RPC endpoint, on any CSP violation,
and on any accessibility violation (axe-core, WCAG 2.2 AA).

## Reproducible build

`pnpm --filter @vcoa/verifier build` writes `dist/build.json` (every file's SHA-256) and prints the
build hash: the SHA-256 of the sorted `<sha256>  <path>` lines, as `sha256sum` prints them, leaving
out what a deployment supplies (`verifier.json`, `_headers`, `_redirects`). The same source and
lockfile give the same hash on any machine; a test builds twice and compares, and CI compares the
Windows and Linux builds. The `/independent` page shows the hash of the build a site serves, so
anyone can compare it with the published one; the hash is published with each release (plan P11).
