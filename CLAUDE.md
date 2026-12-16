> **PROPRIETARY. NOT OPEN SOURCE. ALL RIGHTS RESERVED.** No one may copy, run, or build on this repository without the Owner's signed written permission. See LICENSE and NOTICE.md.

# CLAUDE.md

Guidance for anyone, human or model, building this repository.

## Start here

Read [SPEC.md](SPEC.md) (what to build and why) and [PLAN.md](PLAN.md) (the order, and how to know each step is done), then continue with the next unchecked task in [PLAN.md](PLAN.md).

[TODO.md](TODO.md) lists everything still open in one place: what waits for the owner, gaps found while building that have no task of their own, and what to watch. Update it in the same commit as the work that finishes, finds, or decides something; remove what is done.

## Ground rules

These are copied from [PLAN.md](PLAN.md); if the two ever differ, [PLAN.md](PLAN.md) wins.

1. [SPEC.md](SPEC.md) is the source of truth. If the plan and the spec disagree, the spec wins. If the spec is silent, ambiguous, or wrong, stop, raise it with the owner, and write the resolution into the spec before continuing.
2. Work in phase order. Do not start a phase until the previous phase's acceptance checks pass.
3. Write tests first for [packages/core](packages/core) and [packages/contracts](packages/contracts). These two define what "verified" means.
4. The protocol (spec sections 6, 7, and 8.5) is stable from Phase 3 and frozen at mainnet deployment in Phase 11. A change before then updates the spec, the test vectors, the TypeScript and Python implementations, and [docs/protocol.md](docs/protocol.md) together, and the owner is told. After Phase 11 a change needs a new protocol version and the owner's agreement.
5. Tasks marked **[OWNER]** need the owner: real keys, real money, purchases, legal questions, publishing, and anything on a production chain. Prepare everything up to that point, then stop and ask.
6. Never commit a secret. Never use a real private key or real funds in development or tests.
7. The development machine is Windows 11 with Node 24, git, Python 3.13, and the GitHub CLI. No Docker, no WSL. Every development and test command must work there.
8. Tick each task's box in [PLAN.md](PLAN.md) when its tests pass. Commit after each task with a message that names the task id.
9. Keep `core`, `contracts`, `chain`, `cli`, `verifier`, and `pyverify` free of imports from anything proprietary (spec section 12).

**Definition of done** for any task (spec section 13): tests written and passing; lint and type checks clean; documentation updated; no secret in the repository; any new action appears in the audit log.

## Commands

Run from the repository root.

| Command | What it does |
|---|---|
| `pnpm install` | Install everything |
| `pnpm test` | Every package's tests, including Hardhat (Solidity and TypeScript) and `pyverify` (Python `unittest`) |
| `pnpm lint` | Biome lint and format check. `pnpm format` fixes what it can. |
| `pnpm typecheck` | `tsc --noEmit` in every package. In `contracts` it compiles first, because contract types are generated. |
| `pnpm build` | Build every package (`tsc` for libraries, Vite for the two web apps, Hardhat for contracts) |
| `pnpm --filter @vcoa/e2e browsers` | Once per machine: download the Chromium the verifier's browser tests use ([tests/e2e](tests/e2e)) |
| `pnpm check:licenses` | Fail if any dependency's licence is not allowed by [license-policy.json](license-policy.json) |
| `pnpm check:secrets` | Fail if gitleaks finds a secret in any commit, the staged changes, or a changed or new file ([.gitleaks.toml](.gitleaks.toml); downloads a pinned, hash-checked gitleaks once; CI runs it over the whole history in [security.yml](.github/workflows/security.yml)) |
| `pnpm check:slither` | Slither on the contract with Hardhat's compiler settings; fails on any result not accepted in [slither-accepted.json](packages/contracts/slither-accepted.json) (Slither is installed separately; see [scripts/check-slither.ts](scripts/check-slither.ts); CI runs it in [security.yml](.github/workflows/security.yml)) |
| `pnpm check:audit` | Fail on a high or critical security advisory against any dependency unless [audit-policy.json](audit-policy.json) accepts it with a reason and a review date (needs the npm registry; CI runs it weekly too, in [security.yml](.github/workflows/security.yml)) |
| `pnpm dev` | Dev servers (the web apps for now) |
| `pnpm demo:cotton` | Cotton lot traceability, a prototype on the protocol as it is: one fictional lot from gin to mill, each party signing its own step, and `coa-verify` on the classing certificate (genuine, changed, re-classed, withdrawn). Fails if any verdict is unexpected. See [docs/cotton-traceability.md](docs/cotton-traceability.md). |
| `pnpm demo:cotton-network` | The same lot with each party (gin, classing office, warehouse, mill) its own issuer, joined by a lot authority's one batch reference; verified across issuers with the authority's trust policy, and down to one bale (a Merkle root over 25 bales, a bale's proof checked against the certificate). Fails if any verdict is unexpected. |
| `pnpm demo` | The walking skeleton: a local chain, the registry, a fictional lab, and `coa-verify` through every change of state. Fails if any verdict is unexpected. Output in `demo-output/`. |
| `pnpm present` | A demonstration: the local chain, a fictional lab, its worker, and the built verifier at http://localhost:8800, with a presenter page at `/present` (example COAs for every verdict, QR codes, sample PDFs, a button that issues a COA live), and the built lab console at http://localhost:8801 with a demo login printed in the terminal. `--phone` adds a public HTTPS address for the verifier through a Cloudflare quick tunnel (needs `cloudflared`). `--policy` is state mode in miniature (spec 14.1): a fictional regulator's batch references, a second lab, and a second chain standing in for Ethereum that the lab seals into every minute. Code in [tests/e2e/lab.ts](tests/e2e/lab.ts), shared with the browser tests. |
| `pnpm soak local` | The soak test (plan P8.9) on this computer: a local chain mining every 2 s, the API, and the worker, driven at 10,000 records a day 100 times faster than real time. `pnpm soak run` drives a deployed lab for the three-day run; `pnpm soak report <dir>` rebuilds a report. See [tools/soak/README.md](tools/soak/README.md). Output in `soak-output/`. |
| `pnpm --filter @vcoa/agent package` | `coa-agent` as one executable that needs nothing installed (`apps/agent/dist/exe/coa-agent.exe` on Windows), checked by starting it. See [apps/agent/README.md](apps/agent/README.md). |
| `pnpm validation-pack --out <dir> [--results <dir>] [--qualification <report.json>]` | Build the validation pack ([docs/validation/README.md](docs/validation/README.md)): requirements traced to tests, with each test's result when `--results` names a folder that `VCOA_TEST_RESULTS=<folder> pnpm test` filled; the procedures; the change log. CI builds it on every run and uploads it as the `validation-pack` artifact. |
| `pnpm --filter @vcoa/console dev` | The console with hot reload at http://localhost:5173, sending `/api` to `pnpm present`'s console host (port 8801) or `VCOA_API` |

One package: `pnpm --filter @vcoa/core test`, or run `pnpm test` inside its directory.

## Layout

See spec section 12 for the full picture and which packages are publishable.

```
packages/core        protocol (publishable; no Node built-ins, runs in the browser)
packages/contracts   CoaRegistry.sol and Hardhat 3 tests (publishable)
packages/chain       registry client, Signer interface (publishable)
packages/cli         coa-verify (publishable)
packages/db          schema and migrations (proprietary)
apps/api             API (proprietary)
apps/worker          anchor worker (proprietary)
apps/console         lab console, React + Vite (proprietary)
apps/verifier        public verifier, React API on Preact + Vite (publishable)
apps/agent           coa-agent (proprietary)
apps/gateway         the production web process: API, console, and verifier on their hosts (proprietary)
tests/e2e            browser tests of the verifier against the whole local stack, and pnpm present (proprietary)
tools/pyverify       independent verifier in Python, standard library only (publishable)
tools/infra          staging on Azure: the Bicep template, the container images, the runbook (proprietary)
tools/soak           the soak test: a lab's API driven at a target rate, cost and latency read from the chain (proprietary)
scripts/             repository scripts (licence check, demo)
```

Package names are `@vcoa/<dir>`. Everything is proprietary, all rights reserved ([LICENSE](LICENSE); spec O2, decided 2026-11-12): every `package.json` has `"license": "UNLICENSED"`, every Solidity file `SPDX-License-Identifier: UNLICENSED`. The publishable packages stay free of proprietary imports so the owner can publish them later; never mark anything with an open-source licence without the owner's written decision.

## Conventions

- **TypeScript 7**, strict, ESM only. TypeScript 7 worked with every tool in the stack at Phase 0 (Vitest 5, Vite 8, Hardhat 3.21, Biome 2.6), so no fallback to 6.x was needed. Biome is used instead of ESLint partly because typescript-eslint depends on the TypeScript compiler API.
- **Erasable TypeScript only** (`erasableSyntaxOnly`): no enums, namespaces, or constructor parameter properties, so any source file runs directly under Node 24's type stripping, e.g. `node packages/core/scripts/gen-json-schema.ts`.
- **Relative imports use the `.ts` extension** (`import { x } from "./x.ts"`). `rewriteRelativeImportExtensions` turns them into `.js` in the build.
- **Workspace packages export source under a `source` condition** (`exports["."].source` → `src/index.ts`). [tsconfig.base.json](tsconfig.base.json) sets `customConditions: ["source"]` and [vitest.shared.ts](vitest.shared.ts) adds it to Vite's resolve conditions, so tests, typechecks, and dev servers never need a build first. Published builds use `dist/`.
- **Generated JSON Schema** in [packages/core/json-schema/](packages/core/json-schema/) comes from the zod schemas. After changing a schema run `pnpm --filter @vcoa/core gen:schemas`; `pnpm test` fails if the files are stale.
- **[docs/protocol.md](docs/protocol.md)** is generated from SPEC.md sections 6, 7, and 8.5 plus the contract's ABI constants (`pnpm gen:protocol-doc`). Edit SPEC.md, then regenerate; `pnpm test` fails if it is stale. From Phase 3 the protocol is stable (ground rule 4).
- **[docs/spanish-review.md](docs/spanish-review.md)** is generated from the verifier's strings ([apps/verifier/src/strings.ts](apps/verifier/src/strings.ts)) for a fluent speaker's review (`pnpm --filter @vcoa/verifier gen:spanish-review`); the verifier's tests fail if it is stale. After changing a string, regenerate it.
- **User requirements** ([docs/validation/requirements.md](docs/validation/requirements.md)) are traced to tests by file and title, and to the qualification run's steps ([apps/agent/src/qualify/steps.ts](apps/agent/src/qualify/steps.ts)). `pnpm test` fails if a traced test is renamed or removed, a requirement has none, or the steps disagree ([scripts/check-requirements.ts](scripts/check-requirements.ts)). Renaming a test means updating its line there; a new requirement in the spec means a new requirement there, never a renumbered one.
- **Accessibility** is WCAG 2.2 AA in both web apps ([docs/accessibility.md](docs/accessibility.md)). Every page visited in a browser test is scanned by axe. In the console, [focus.ts](apps/console/src/focus.ts) keeps focus when the control that had it is replaced; status messages go in a region that exists before its text changes.
- **Test vectors** in [packages/core/test-vectors/](packages/core/test-vectors/) are part of the protocol; [README.md](packages/core/test-vectors/README.md) there says what each proves. `pnpm --filter @vcoa/core gen:vectors` regenerates them, but only on purpose: a changed vector is a protocol change (ground rule 4). [test/vectors.test.ts](packages/core/test/vectors.test.ts) checks core against the committed files.
- **core must run in a browser.** Its tsconfig has no Node or DOM types, and `pnpm test` in core bundles it for the browser with Vite and fails on any Node import ([scripts/check-browser-bundle.ts](packages/core/scripts/check-browser-bundle.ts)). Node-only test helpers live in files typechecked by [tsconfig.scripts.json](tsconfig.scripts.json).
- **Tests**: Vitest in `test/` next to `src/` for TypeScript packages; Hardhat's Solidity tests (`*.t.sol`) and `node:test` TypeScript tests in [packages/contracts](packages/contracts); `unittest` in [tools/pyverify/tests](tools/pyverify/tests).
- **Line endings**: LF everywhere ([.gitattributes](.gitattributes)). PDFs and everything under [packages/core/test-vectors/](packages/core/test-vectors/) are binary, so no conversion can change a fixture's hash. Never edit a vector by hand in an editor that might rewrite it.
- **Markdown is not formatted by Biome.** Its table formatter treats a `|` inside a code span as a column break and corrupted a row of [docs/protocol.md](docs/protocol.md) once; [biome.json](biome.json) excludes `**/*.md`.
- **Dependency install scripts** are denied unless allowed in [pnpm-workspace.yaml](pnpm-workspace.yaml) under `allowBuilds`. Do not approve one without a reason.
- **New dependencies** must pass `pnpm check:licenses` and `pnpm check:audit`. `core` may depend only on `@noble/hashes`, `@noble/curves`, and zod.
- **GitHub Actions** are referenced by full commit SHA with the release beside it (`uses: actions/checkout@<sha> # v7.0.1`), never by a tag, which its owner can move; [scripts/workflows.test.ts](scripts/workflows.test.ts) fails otherwise. To update one, resolve the new release's tag to its commit with `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` (dereferencing an annotated tag) and use only a release at least two weeks old.
- **Releases** are annotated git tags with GitHub release notes, cut only from a `main` commit whose CI passed. Until launch the version is `0.<phase>.<n>`: the minor number is the phase in progress, the patch counts releases within it; launch (Phase 11) is `1.0.0`. The packages stay at `0.0.0`, since none is published (spec O2). The notes say what changed since the last release, what waits for the owner, and the verifier's reproducible build hash from CI (plan P5.9), so a deployed verifier can be checked against the release. Each release also gets its entry in [CHANGELOG.md](CHANGELOG.md), moved from Unreleased, with its validation impact (whether a lab must run the qualification again), and the release carries the `validation-pack` artifact from its commit's CI run.

## Windows notes

- `corepack enable` with no options fails without administrator rights, because it writes into `C:\Program Files\nodejs`. Install the shims into a user directory already on `PATH` instead: `corepack enable --install-directory "$env:APPDATA\npm" pnpm` (PowerShell). Alternatively prefix commands with `corepack`, e.g. `corepack pnpm install`.
- Hardhat downloads the solc compiler on first use; it needs network access once.
- `pnpm check:secrets` and its test download a pinned gitleaks once (about 7 MB) into `~/.cache/vcoa`, checked against its published SHA-256; Windows' own `tar.exe` unpacks it.
- The staging template's tests ([tools/infra](tools/infra)) download a pinned Bicep compiler once (about 125 MB) into `~/.cache/vcoa`, checked against its published SHA-256. Container images are built only by CI.
