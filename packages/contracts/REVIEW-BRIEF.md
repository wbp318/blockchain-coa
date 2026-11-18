# Independent review: brief for the reviewer

Plan P10.4 asks for an independent security review of the registry contract before it is deployed
to Base and Ethereum mainnet (Phase 11). This page is what to send a reviewing firm. Engaging and
paying one is the owner's decision.

## Scope

- **In scope:** [contracts/CoaRegistry.sol](contracts/CoaRegistry.sol), 457 lines, one contract,
  no imports, no inheritance, no external calls, holds no value. Solidity 0.8.38, optimizer on with
  200 runs, EVM version osaka ([hardhat.config.ts](hardhat.config.ts)).
- **The specification it implements:** [docs/protocol.md](../../docs/protocol.md) section 7 (the registry: design rules,
  data, signers and void actions, functions, invariants, build) and Appendix A (event topics,
  selectors, return layouts, errors), plus section 8.5 (the Ethereum seal, which uses the same
  contract). The protocol document is normative; where code and document disagree, report it.
- **Out of scope:** the off-chain service, the verifiers, and the deployment scripts, unless a
  finding in the contract depends on them.

## What matters most

1. A record, once written, can never be changed or removed; only its status moves, and only as
   section 7.3 allows (supersession, revocation, void by signer invalidation, re-attestation).
2. Only an issuer's admin manages its signers; only a signer valid at the block's time writes;
   the admin transfer takes two steps. One issuer can never touch another's records.
3. The event log carries everything the contract stores, so the state can be rebuilt from events
   alone (invariant I10; the exit in spec 8.7 depends on it).
4. Effective status as the contract reports it equals the rules of section 7.3 for every record.
5. The intended admin is a 2-of-3 multi-signature wallet; the contract must behave with a
   contract as admin.

## What already exists

- **Tests:** 67 Solidity tests (unit, fuzz, invariant I1 to I9, a multisig admin) and TypeScript
  tests of the lifecycle, gas, events, and replay (I10) in [test/](test). Run with
  `pnpm --filter @vcoa/contracts test` (Node 24, pnpm; Hardhat 3 fetches solc).
- **Static analysis:** Slither 0.11.6, 9 results, none a defect, each justified in
  [SLITHER.md](SLITHER.md); CI fails on any new result.
- **Independent implementations:** the same rules are implemented again in TypeScript and in Python
  from the document alone, and agree on every test vector ([packages/core/test-vectors](../core/test-vectors)).
- **Threat model:** [SPEC.md](../../SPEC.md) section 10.1, threats T5, T7, T9 to T11, T19, T21, and T23 concern the
  contract.

## Wanted

A written report: each finding with severity, location, and a suggested fix; a statement of what
was reviewed (the commit hash) and how; and a re-check of the fixes. Any change to the contract is
made with the test vectors, both implementations, and the document together (plan ground rule 4),
then re-checked by the reviewer before deployment.
