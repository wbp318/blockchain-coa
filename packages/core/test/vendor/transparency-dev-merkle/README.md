# Vendored RFC 6962 test vectors

From [transparency-dev/merkle](https://github.com/transparency-dev/merkle), Google's Go
implementation of RFC 6962 Merkle trees used by Certificate Transparency, at commit
`c39fbf350a405f68571bf4c42a6a518eb0a46a4b`. Licensed under Apache-2.0; see `LICENSE`.

| File | Source | Changes |
|---|---|---|
| `constants.json` | `testonly/constants.go`: `LeafInputs()`, `EmptyRootHash()`, `RootHashes()` | Extracted the hex strings into JSON. `rootHashesBySize[n]` is the root of the tree of the first `n` leaf inputs. |
| `inclusion-probes.json` | every file under `testdata/inclusion/` | The 98 files combined into one array, each with its original path in `file`. Values are unchanged; byte strings are base64, as Go's `encoding/json` writes them. |

`leafIdx` is zero-based. `leafHash` is the RFC 6962 leaf node hash, `SHA-256(0x00 ‖ data)`.
Probes with `wantErr: true` must be rejected.
