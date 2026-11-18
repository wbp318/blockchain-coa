# Static analysis: Slither

Every finding is fixed or justified here (plan P2.5, spec 7.6).

**Run.** Slither 0.11.6 (crytic-compile 0.4.2), native solc 0.8.38 via solc-select 1.2.0, with the
contract's own settings:

```sh
slither contracts/CoaRegistry.sol --solc-args "--optimize --optimize-runs 200 --evm-version osaka"
```

Slither is a Python tool and is not a dependency of the repository. Install it in a virtualenv
(`pip install slither-analyzer==0.11.6 solc-select==1.2.0`, then
`solc-select install 0.8.38 && solc-select use 0.8.38`). `pnpm check:slither`
([scripts/check-slither.ts](../../scripts/check-slither.ts)) runs it with Hardhat's settings and fails on any result not
accepted, by detector and element, in [slither-accepted.json](slither-accepted.json); the Security workflow runs it on
every push and weekly (plan P10.4).

## 2026-11-17, final analysis (plan P10.4)

The same Slither 0.11.6 and solc 0.8.38. The contract has changed since 2026-11-10 only in its
licence comment. The same 9 results in the same 4 detectors, each accepted as below; no new
result. From now on CI fails on any result not in [slither-accepted.json](slither-accepted.json).

## 2026-11-10, against the Phase 2 contract

102 detectors; 9 results in 4 detectors. None is a defect.

| Detector                | Where                                                                                    | Disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uninitialized-state`   | `_batchIndex`                                                                            | **False positive.** The lists are written through a storage reference (`bytes32[] storage list = _batchIndex[...]; list.push(h)`), which this detector does not follow. Invariant I4 and `test_rule7_*` show every record with a batch reference is listed exactly once.                                                                                                                                                                                                                                                                                                                                               |
| `timestamp` (6)         | `setSigner`, `invalidateSigner`, `revoke`, `_canWrite`, `_isVoidAction`, `_isVoidRecord` | **By design.** Signer validity windows and void actions are defined in block time (spec 7.3). A block producer can move a timestamp by seconds; a signer window or an invalidation time is set by an admin in advance or in the past, so shifting a block by seconds cannot make an action valid that the admin meant to exclude in any way that matters. On Base the sequencer sets timestamps; forced inclusion through Ethereum (spec 8.4, R4) bounds a sequencer that refuses transactions, not one that skews time, and the daily Ethereum seal records the block timestamp of every event for later audit (8.5). |
| `cyclomatic-complexity` | `_record` (19, now 15)                                                                   | **Reduced, then justified.** The function encodes the eight ordered rules of spec 7.4, in order, so a reviewer can read it against the spec line by line. The rule 2 shape check moved to `_validShape`, which brought the count from 19 to 15 (the detector reports anything over 11); the remainder is the rule order itself.                                                                                                                                                                                                                                                                                        |
| `naming-convention`     | `VERSION()`                                                                              | **Required by the spec.** Spec 7.4 names the function `VERSION`, a common convention for a constant-returning version getter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Compiler warning, not a Slither finding: `"at" will be promoted to keyword in the future`. The
field is named `at` in spec 7.2, and the compiler is pinned to 0.8.38, which accepts it. A future
contract version (a new deployment under spec 7.1) would rename it.
