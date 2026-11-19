# pyverify

An independent verifier for Verified COA records, written in Python with the standard library
only, from [docs/protocol.md](../../docs/protocol.md) and the test vectors alone. It exists to prove the protocol is
complete enough to implement without reading the TypeScript (spec section 13). Where the
document is not enough, the document is fixed, not this code.

```sh
python -m pyverify bundle <bundle.json> [--file <coa.pdf>] [--evidence <proof.json>]... \
  --rpc <url> --rpc <url> --chain <id> --registry <address> --issuer <id>
python -m pyverify link <verification link> [--file <coa.pdf>] [--rpc <url>]... [--chain ... --registry ... --issuer ...]
python -m pyverify file <coa.pdf> --rpc <url> --rpc <url> --chain <id> --registry <address> --issuer <id>
python -m pyverify replay <bundle.json>... --leaves <leaf-list.json>... \
  --chain <id> --registry <address> --issuer <id> --seal-rpc <url> --seal-rpc <url> [--sealer <chain>:<registry>:<issuer>]...
python -m pyverify vector <scenario.json>
```

Seal proofs are checked on the seal chain through `--seal-rpc` (Ethereum, chain 1, unless
`--seal-chain` or `--sealer` says otherwise); the accepted sealers are `--sealer`, or by default
the registries with role `seal` in the issuer's metadata. `--authority` adds a batch authority
(6.3). In link mode without `--chain`, `--registry`, and `--issuer` the issuer is resolved from
the link's domain and `issuer.binding` is a core check. `--no-fetch` fetches nothing over HTTPS,
`--now` sets the clock, `--json` prints the whole result. A replay leaf list is
`{ "seal": <seal document>, "logs": [<log>, ...] }` with the logs in leaf order, or an array of
them; `--metadata <issuer.json>` supplies the metadata for the default sealers.

Exit codes match `coa-verify`: 0 VALID, 10 VALID_SUPERSEDED, 11 REVOKED, 12 PENDING, 20 INVALID,
21 NOT_FOUND, 30 ERROR.

## What it covers

| Module | Protocol |
|---|---|
| [canonical.py](pyverify/canonical.py), [ids.py](pyverify/ids.py) | 6.1: canonical JSON and the strict reading rules, Id26 |
| [schema.py](pyverify/schema.py) | 6.2 to 6.6, 7.2, 8.5: COA and intake records, evidence leaves and proofs, issuer metadata, bundles, revocation notices, seal documents and seal proofs, with every cross-member rule |
| [batchref.py](pyverify/batchref.py), [bls.py](pyverify/bls.py) | 6.3: tracking-id normalization, the batch message and reference, BLS12-381 proof verification |
| [merkle.py](pyverify/merkle.py) | 6.4: RFC 6962 trees and audit paths |
| [chain.py](pyverify/chain.py) | 6.7 chain reads over JSON-RPC (two or more endpoints at one block, answers must agree), Appendix A selectors and return layouts, 7.3 effective status recomputed for every record read |
| [registry.py](pyverify/registry.py) | 7.2 to 7.4, Appendix A.1: the registry's state rebuilt from its event logs, answering the same reads as chain.py |
| [seal.py](pyverify/seal.py) | 8.5: leaf hashes, roots, leaf lists, seal proofs, the chain of seals |
| [verify.py](pyverify/verify.py), [consistency.py](pyverify/consistency.py) | 6.7: bundle, link, and file-only modes, the trust configuration, every core and extended check, status and batch history, intake bundles; 6.5 linked registries (a lab that moved to another chain, plan P10.7) |
| [replay.py](pyverify/replay.py) | 8.5 replay: seals and leaf lists checked, state rebuilt, bundles verified against it |
| [scenario.py](pyverify/scenario.py) | runs a verdict scenario of the test vectors |

It reproduces every vector in [packages/core/test-vectors](../../packages/core/test-vectors): canonical JSON, ids, record hashes, batch
references, Merkle trees, the seal, and every verdict scenario, with the verdict, each check's
id, outcome, and order, the status, and the batch history. Its document shapes agree member for
member with the JSON Schema in [packages/core/json-schema](../../packages/core/json-schema), and each verdict scenario reaches the
same result again when its logs are sealed and replayed, each registry of a lab that moved from its own seals. It agrees with `coa-verify` on every
record `pnpm demo` checks.

Tests: `python -m unittest discover -s tests -t .`

## Where the document was not enough

Writing pyverify from the document (plan P10.2) found these gaps. Each is now settled in
[SPEC.md](../../SPEC.md) and so in [docs/protocol.md](../../docs/protocol.md), as `core` already behaved unless noted:

- 6.3: the point serialization of keys and proofs (the ZCash format the BLS draft specifies),
  and that a tracking id that does not normalize has no valid proof.
- 6.5 and 6.1: the `contact.email` and Jurisdiction patterns. 6.6: `issuerMetadata` is always
  present, and the formats of `anchor.recordedAt` and `anchor.txHash`.
- 6.7: the order checks are listed in; that a failed `record.schema` ends verification; that
  chain reads use the computed hash; that `chain.fields` and `chain.status` need `chain.exists`;
  where `issuer.binding` runs when it is core; that extended checks run only for `VALID`,
  `VALID_SUPERSEDED`, and `REVOKED`, a failed read making one `warn`; the conditions for
  `PENDING` (no failed off-chain check, and five minutes of clock skew); the registries
  file-only mode searches; an intake's `chain.fields`; what "within rounding" means; whose
  `batchIndex` is read and the history's order; and the members of the result, its `status`,
  and a history entry.
- 7.2: the names of the revocation reason codes, and when a notice is `verified`, `mismatch`,
  or `absent`.
- 8.5 and 9.2: the shape of a published seal with its logs, and that in replay every sealed
  record is final.

Two were differences in `core`, fixed there with the document:

- `chain.finality` read "earlier than" the finalized block, so a record in that block, and in
  replay the last sealed record, was reported as not final. It is now "not later than".
- With a pinned issuer, `batch.proof` did not use the verification host's document when the
  bundle carried stale metadata, though 6.7 said it should.

pyverify was then run beside `core` on 180 scenarios: every one its tests verify, and variants
of every verdict vector (the issuer resolved from its domain, the domain unreachable, another
link, another file, an altered `recordHash`, clock skew). Where they differed, pyverify had
followed a gap above, and each such path is now a verdict vector: `VALID-domain`,
`VALID-stale-metadata`, `REVOKED-no-notice`, `PENDING-clock-skew`, `INVALID-wrong-link`,
`INVALID-file`, and `ERROR-domain`.
