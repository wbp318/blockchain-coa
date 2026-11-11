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
```

## Status

As of 2026-11-11:

- **Done:** the protocol library, the registry contract, the `coa-verify` CLI and a Python verifier, and a walking skeleton that runs the whole flow on a local chain (phases 0 to 3).
- **Done:** phase 4, the service: the database, sign-in with a second factor, the hash-chained audit log, intakes, COAs (upload, approve, supersede, revoke, QR artwork, proof bundles), the public endpoints, and the anchor worker that records approved records on-chain. End-to-end tests run the API, the worker, a local chain, and `coa-verify` through every scenario, with failures injected.
- **Next:** the public verifier web page (phase 5), then the lab console and batch history (phases 6 and 7), before any public test network.

CI runs every test on Windows and Linux, with real PostgreSQL on Linux. See [`PLAN.md`](./PLAN.md) for every task.

## Licence

Not yet decided (spec O2). The proposed default is Apache-2.0 for the protocol, contract, chain client, CLI, verifier, and Python verifier, with the remaining components proprietary.
