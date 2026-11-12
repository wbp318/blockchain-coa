# pyverify

An independent verifier for Verified COA records, written in Python with the standard library
only, from [docs/protocol.md](../../docs/protocol.md) and the test vectors alone. It exists to prove the protocol is
complete enough to implement without reading the TypeScript (spec section 13). Where the
document is not enough, the document is fixed, not this code.

```sh
python -m pyverify bundle <bundle.json> --file <coa.pdf> \
  --rpc <url> [--rpc <url>] --chain <id> --registry <address> --issuer <id>
```

Exit codes match `coa-verify`: 0 VALID, 10 VALID_SUPERSEDED, 11 REVOKED, 20 INVALID, 30 ERROR.

**First cut (plan P3.5).** Canonical JSON and the strict JSON reader, Id26, record hashes, and
the core checks of protocol 6.7 for a COA bundle: record hash, issuer, file hash, and the
on-chain record read over JSON-RPC with the selectors and return layouts of Appendix A, its
effective status recomputed by the 7.3 rules. It reproduces the canonical JSON, Id26, and
record-hash vectors, and agrees with `coa-verify` on every record in `pnpm demo`.

**Not yet (plan P10.2).** The full 6.2 schema, extended checks, batch proofs (BLS12-381),
Merkle and seal proofs, file-only and link modes, and replay. Each will be written from
[docs/protocol.md](../../docs/protocol.md) and checked against every vector.

Tests: `python -m unittest discover -s tests -t .`
