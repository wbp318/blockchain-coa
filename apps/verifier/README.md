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

`/` (drop a file, or type an id or link), `/v/{coaId}` and `/V/{COAID}` (the QR landing), `/about`,
`/independent`. English and Spanish: `?lang=es`, else the browser's preference; nothing is stored.

## The result

The verdict appears as soon as the core checks finish (`verifyCore`); the extended checks then fill
in beside it, and any that fail or warn are shown as warnings, never left out. The lab's details
(who, the product to match, results, batch history, the document) appear only beside a verdict that
checked them: valid, replaced, withdrawn, or "recording in progress", which says it is not yet
verified. An invalid result shows what failed, not the lab's claims. Every page states what a result
does not prove (spec 3.3). Text from a COA is rendered as text.

A dropped file is read and hashed on the device. Only its hash, and lookups by it, leave; a test
proves no request carries a body. The file check works with the lab's API switched off when the
issuer is pinned, since the record is found on-chain by the file's hash.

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

Still to come in phase 5: the CSP and security headers, budgets and phone-viewport tests, and the
reproducible build.
