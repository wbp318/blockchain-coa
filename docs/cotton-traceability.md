# Cotton traceability (prototype)

Tamper-evident classing and test certificates for a cotton lot, from gin to mill. `pnpm demo:cotton` runs it on a local chain with a fictional lot, all under one issuer. `pnpm demo:cotton-network` runs it with every party its own issuer.

## What it shows

One lot of upland cotton, one lot reference, four parties, each signing its own step with its own key:

| Step | Party | Record |
|---|---|---|
| Lot received | Gin | an intake (a custody receipt) |
| HVI classing | Classing office | a COA: micronaire, staple length, strength, uniformity, color grade, leaf |
| Stored | Warehouse | an intake |
| Received | Mill | an intake |

Then `coa-verify` checks the classing certificate:

| Check | Verdict |
|---|---|
| The certificate, from its link; the lot's history lists all four steps | VALID |
| The same PDF, checked by file | VALID |
| That PDF with one HVI value changed | NOT_FOUND |
| A re-class supersedes the first; both stay listed in the lot's history | VALID_SUPERSEDED, then VALID |
| A class issued against the wrong lot, withdrawn | REVOKED |

## Every party its own issuer

`pnpm demo:cotton-network` is the version closer to a real deployment:

```mermaid
flowchart LR
  LA["Lot authority<br/>issuer 1<br/>holds the one VRF key"]
  G["Gin<br/>issuer 2"] --> R[("Registry on-chain<br/>one lot reference")]
  C["Classing office<br/>issuer 3"] --> R
  W["Warehouse<br/>issuer 4"] --> R
  M["Mill<br/>issuer 5"] --> R
  LA -. "gives the lot its reference" .-> G
  LA -. "same reference" .-> C
  LA -. "same reference" .-> W
  LA -. "same reference" .-> M
  R --> V["Verifier<br/>accepts only the lot authority"]
  V --> H["The lot's history<br/>across all four issuers"]
```

Each party registers, authorizes and signs for itself, so none can write under another's name. The lot authority is the only party that makes lot references, so no party can give a lot a different identity or split its history. The verifier's one trust decision is which lot authority to accept.

| Check | Verdict |
|---|---|
| The classing certificate, from its link; the lot's history lists 5 records from 4 issuers | VALID |
| That PDF with one HVI value changed | INVALID |
| A verifier that trusts no lot authority | VALID, but the lot reference is not checkable and no cross-party history is shown |
| A re-class supersedes the first; both stay listed | VALID_SUPERSEDED, then VALID |

## What it uses, and what it does not change

The prototype uses the protocol as it is. HVI values are analytes in an `other` panel, cotton fields (stage, party, bales, crop) are in `ext`, and the lot is a `lot` tracking id. The protocol, the contract and the reporting path are unchanged.

## What it proves, and what it does not

It proves a record was made by an authorized key, existed by a recorded time, is unchanged, and is current, superseded or withdrawn, and that a lot's history is complete as recorded. It does not prove the HVI values are right, or that the bale in hand is the bale that was classed. See [SPEC.md](../SPEC.md) section 3.3.

## Limits of this prototype

- **One issuer in the first prototype.** `pnpm demo:cotton` has all four parties as signers under one issuer (the network operator). `pnpm demo:cotton-network` (below) gives each party an issuer of its own.
- **Who may be in a lot's history.** The chain lets any issuer record under any lot reference, and the history across issuers lists them all, with their issuer ids. A verifier must therefore also decide which issuers it accepts as parties (the lot authority, or a co-op, would publish that list as a `Statement`, plan P12.1). The prototype shows the ids; it does not yet filter them.
- **A lot authority is a new trusted party.** It cannot forge a record, but it decides what a lot's reference is, and a lost key splits history (the issuer metadata can declare a key lost). Who runs it is a governance question for the co-op, not a technical one.
- **The CLI reads one issuer.** `coa-verify` does not yet take a lot authority; the network demo calls the core verifier with the authority's trust policy, as the state-mode verifier does.
- **Lot level, not bale level.** One record per step for the lot. Bale-level proofs (a Merkle root over a lot's bales) are not built.
- **No cotton vocabulary in the schema.** Cotton matrices, an HVI panel code, PIB tags and party roles would be a protocol change and need the spec, the vectors and both verifiers updated.
- **Fictional data only.**
