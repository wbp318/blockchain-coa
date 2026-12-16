# Cotton traceability (prototype)

Tamper-evident classing and test certificates for a cotton lot, from gin to mill. `pnpm demo:cotton` runs it on a local chain with a fictional lot.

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

## What it uses, and what it does not change

The prototype uses the protocol as it is. HVI values are analytes in an `other` panel, cotton fields (stage, party, bales, crop) are in `ext`, and the lot is a `lot` tracking id. The protocol, the contract and the reporting path are unchanged.

## What it proves, and what it does not

It proves a record was made by an authorized key, existed by a recorded time, is unchanged, and is current, superseded or withdrawn, and that a lot's history is complete as recorded. It does not prove the HVI values are right, or that the bale in hand is the bale that was classed. See [SPEC.md](../SPEC.md) section 3.3.

## Limits of this prototype

- **One issuer.** All four parties are signers under one issuer (the network operator). Each party as its own issuer, with a shared lot-id authority and a verifier view across issuers, is the next step.
- **Lot level, not bale level.** One record per step for the lot. Bale-level proofs (a Merkle root over a lot's bales) are not built.
- **No cotton vocabulary in the schema.** Cotton matrices, an HVI panel code, PIB tags and party roles would be a protocol change and need the spec, the vectors and both verifiers updated.
- **Fictional data only.**
