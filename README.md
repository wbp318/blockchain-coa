# Verified COA

Tamper-evident certificates of analysis (COAs) for cannabis and hemp testing labs. A lab records each COA and each sample intake on a public blockchain; anyone holding a COA can scan its QR code, or drop in the PDF, and see whether it is the genuine, current document the lab issued, and how many times its batch was tested.

"Verified COA" is a working name.

- [`SPEC.md`](./SPEC.md) — what the system does and why
- [`PLAN.md`](./PLAN.md) — the build plan and its status
- [`CLAUDE.md`](./CLAUDE.md) — commands, layout, and conventions for developers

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
```

## Status

Phase 0 (repository and tooling). See [`PLAN.md`](./PLAN.md).

## Licence

Not yet decided (spec O2). The proposed default is Apache-2.0 for the protocol, contract, chain client, CLI, verifier, and Python verifier, with the remaining components proprietary.
