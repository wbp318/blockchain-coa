# Verified COA

Tamper-evident certificates of analysis (COAs) for cannabis and hemp testing labs. A lab records each COA and each sample intake on a public blockchain; anyone holding a COA can scan its QR code, or drop in the PDF, and see whether it is the genuine, current document the lab issued, and how many times its batch was tested.

"Verified COA" is a working name.

- [`SPEC.md`](./SPEC.md) — what the system does and why
- [`PLAN.md`](./PLAN.md) — the build plan and its status
- [`CLAUDE.md`](./CLAUDE.md) — commands, layout, and conventions for developers
- [`docs/protocol.md`](./docs/protocol.md) — the protocol on its own, for independent implementations
- [`apps/api/README.md`](./apps/api/README.md) — the lab's API: sign-in, intakes, COAs, public endpoints

## Requirements

- Node.js 24
- Python 3.13 (for `tools/pyverify`)
- git

No Docker and no WSL are needed. Development uses Hardhat's built-in network, PGlite, filesystem storage, and a local signer.

## Getting started

```sh
corepack enable        # on Windows without admin rights, see CLAUDE.md
pnpm install
pnpm test
pnpm demo              # a local chain, a fictional lab, and coa-verify through every change of state
pnpm present           # the whole system in a browser, for showing people (below)
```

## Showing it to someone

`pnpm present` runs everything on this computer: a local blockchain with the registry, a fictional lab with its API and anchor worker, and the public verifier. It opens a presenter page at http://localhost:8800/present with:

- an example COA for each outcome, each with its QR code and link: genuine and current, corrected by a later COA, the correction itself, withdrawn by the lab, and altered on the lab's server after recording;
- a button that issues a new COA live: the verifier shows "Recording in progress", then "Authentic and current" about 10 seconds later, once the worker has recorded it;
- two PDFs to drop into the verifier: the genuine COA (found on the blockchain) and the same file with one number changed (not on record).

On the laptop, open a link and use the browser's device toolbar (F12, then Ctrl+Shift+M) for the phone view. `pnpm present --phone` makes the demo reachable from real phones through a temporary public HTTPS address (a Cloudflare quick tunnel; install `cloudflared` first, e.g. `winget install --id Cloudflare.cloudflared`). Anyone with that address can open the verifier while it runs; the data is fictional, and the presenter page and its button answer only on the laptop itself. Phones need HTTPS because the verifier accepts plain HTTP only for `localhost` (spec 6.5). Press Ctrl+C to stop; nothing is kept.

## Status

As of 2026-11-12:

- **Done:** the protocol library, the registry contract, the `coa-verify` CLI and a Python verifier, and a walking skeleton that runs the whole flow on a local chain (phases 0 to 3).
- **Done:** phase 4, the service: the database, sign-in with a second factor, the hash-chained audit log, intakes, COAs (upload, approve, supersede, revoke, QR artwork, proof bundles), the public endpoints, and the anchor worker that records approved records on-chain. End-to-end tests run the API, the worker, a local chain, and `coa-verify` through every scenario, with failures injected.
- **Done:** phase 5, the public verifier: a page that checks a COA in the visitor's own browser against the blockchain, by link or by dropping in the PDF (never uploaded), in English and Spanish, with batch history, a PDF viewer, strict security headers, a phone-speed budget, and a reproducible build whose hash is published.
- **Done:** phase 6, the lab console: sign-in with an authenticator app; intakes and COAs following the lab's state rules, with a preview drawn by the verifier itself; corrections and withdrawals; QR codes, print sheets, and stamped PDFs; a dashboard with alerts; settings for staff, API keys, and the lab's details, with the changes only the lab's own wallet can make prepared for it and confirmed from the chain; and the audit log with export. A browser test takes an empty organization to a verified COA using only the console and the verifier.
- **Done:** phase 7, batch history: the lab's batch reference keys are kept encrypted, backed up offline, replaced, or declared lost without splitting a batch's history; readers see every sample and COA recorded for a batch with its purpose and what became of it, from the chain alone if the lab's server is down; tests show a lab cannot hide a retest and the chain gives nothing away about which batch is which.
- **Next:** public test networks with the Ethereum seal and the policymaker demo (phase 8), which needs the owner's cloud account, domain, RPC providers, and licence decision. The owner's review of the console (checkpoint 2) is deferred and still open.

CI runs every test on Windows and Linux, with real PostgreSQL on Linux. See [`PLAN.md`](./PLAN.md) for every task.

## Licence

Not yet decided (spec O2). The proposed default is Apache-2.0 for the protocol, contract, chain client, CLI, verifier, and Python verifier, with the remaining components proprietary.
