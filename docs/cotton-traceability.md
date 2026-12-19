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
| The lot authority vouches for a list of the lot's parties that leaves the mill off | VALID, with `batch.parties` warning that issuer 5 recorded under the lot without being named |
| A corrected list that names the mill, the old list revoked | VALID, `batch.parties` passes |

### Who belongs to the lot

The chain lets any issuer record under any lot reference, so a lot's history can include an issuer that is not one of its parties. The lot authority can say who is: it records a `Statement` under the lot's reference whose hash is that of the list (`{ "type": "lot-parties", v, authority, batchRef, parties }`) and serves the list at `/public/v1/lots/<batchRef>/parties` on its host. A verifier that fetches the list believes it only if the authority has recorded it and not revoked it, then marks each issuer in the history as a party or not and, with the new check `batch.parties`, names any that is not. A new list is recorded and the old one revoked. `pnpm demo:cotton-network` does both (step 8), and `coa-verify --lot-authority` fetches the list.

### Reading a lot with the command line

A regulator can also vouch for who is licensed: it records a `Statement` of its list of licensed labs (`{ "type": "licensed-labs", v, regulator, seq, labs }`) under its own issuer and serves it at `/public/v1/licensed-labs`; a verifier configured with the regulator (`coa-verify --regulator <chain id>:<registry>:<issuer id>@<base URL>`, or `regulator` in `/verifier.json`) says whether a certificate's issuer is on it (`issuer.licensed`, a warning, never the verdict).

`coa-verify` takes the lot authority too, with `--lot-authority <chain id>:<registry>:<issuer id>@<base URL>` (repeatable). The verifier then accepts only those authorities for the lot's reference, reads the lot's history across every issuer that recorded under it, and fetches each authority's issuer metadata from its base URL, believing it only if it is the document on record on-chain for that authority. Without the flag `coa-verify` reads one issuer, as before.

```
coa-verify cert.json --chain 31337 --registry 0x… --issuer 2 --rpc http://localhost:8545 \
  --lot-authority 31337:0x…:1@https://lots.example
```

## Down to the bale

The classing office does not publish a certificate per bale. It builds one Merkle tree over the lot's bales, records the one root on-chain, and lists the bales in the certificate. Each bale's own classing file stays private; its leaf holds only the file's hash and the bale's tag.

```mermaid
flowchart TB
  subgraph private["Classing office (private)"]
    F1["bale 001 file"] --> L1["leaf 001<br/>tag + file hash"]
    F2["bale 002 file"] --> L2["leaf 002"]
    F3["... 25 bales"] --> L3["leaf 025"]
  end
  L1 --> T(("Merkle tree"))
  L2 --> T
  L3 --> T
  T --> RT["root: one EvidenceRoot record on-chain"]
  C["HVI certificate<br/>lists all 25 leaves"] -. "names" .-> L1
  RT --> V["A mill with one bale's file + proof<br/>checks it against the certificate"]
  C --> V
```

A mill that is handed one bale's file and its proof can check three things, and the demo does (and the verifier's `/bale` page, below):

| Check | Result |
|---|---|
| The bale's proof against the certificate | `evidence.inclusion` passes |
| The bale's file with one byte changed | its hash no longer matches the leaf |
| A forged leaf for the bale, with a path to the real root | `evidence.inclusion` fails: the certificate does not list that leaf |

This is the protocol's evidence mechanism (spec 6.4), used for bales.

### Every party, down to the bale

The classing office is not the only party that can commit to bales. In `pnpm demo:cotton-network` (step 9) the gin, the warehouse and the mill each issue a report that lists the bales it handled: one evidence leaf per bale (the tag, and a hash of that party's own file for the bale), one Merkle root on-chain under its own issuer, and a certificate that lists the leaves, just as the classing office does. A bale's journey is its proof at each party, each checked against that party's own certificate.

In the demo the warehouse never received bale 13, so the warehouse's and the mill's reports do not list it:

| Bale | Gin | Classing | Warehouse | Mill |
|---|---|---|---|---|
| DEMOGIN01-0042-007 | recorded | recorded (certificate since replaced) | recorded | recorded |
| DEMOGIN01-0042-013 | recorded | recorded (certificate since replaced) | not listed | not listed |

"Not listed" is a gap to ask about, not proof the bale was never there: a party can leave a bale out, and the chain cannot show a bale that was never recorded. What the chain does show is that the warehouse committed, at a time it cannot change, to exactly the bales it did list.

### Following a bale across the parties

The verifier's `/journey` page takes a journey file (a host, a certificate and the bale's tag for each party) and checks the bale at each: the party's certificate on its own host, with the issuer its domain names, and the bale's proof in it. A certificate that is genuine and does not list the bale is shown as a gap, said by the party's own on-chain record. `pnpm demo:cotton-network` (step 10) runs that code against four hosts and writes the files for bales 7 and 13.

### Checking one bale in the verifier

The public verifier has a `/bale` page. The reader drops the bale's **proof file** (and the bale's own file, if they have it), and the page checks the certificate the proof names as any certificate is checked, with the bale's proof added. It says one of five things: the bale is covered; covered, but the certificate was replaced; not covered; the file is not the one recorded; or the certificate could not be relied on. The bale's file is read on the device and never uploaded.

A bale tag can carry a QR that leads straight there (the console makes it: `GET /api/v1/coas/<coaId>/evidence/<leaf>/qr.svg`, and a print sheet on the issued certificate's page): `<verification host>/bale/<coaId>/<leaf fingerprint>`. The page fetches the proof from the lab's own host (`GET /public/v1/coas/<coaId>/evidence/<leaf>`, served only for a leaf the certificate lists, and only once its root is on the blockchain) and checks it at once; the reader can add the bale's own file afterwards. The lab's host cannot pass off another bale's proof: the page refuses an answer that is not for the certificate and bale in the link.

The proof file is `{ "type": "bale-proof", "v": 1, "coaId", "proof" }`, where `proof` is the evidence proof of spec 6.4. `pnpm demo:cotton-network` writes one, and the bale's own file, to `demo-output/` to try it with. See [apps/verifier/README.md](../apps/verifier/README.md).

## What it uses, and what it does not change

The prototype uses the protocol and the contract as they are, apart from one change to the schema's code lists (below). HVI values are analytes in an `hvi` panel, the sample's matrix is `cotton-lint`, a bale's record is evidence of kind `bale-record`, the parties may be a `ginner`, `warehouse`, `merchant` or `mill`, and cotton fields (stage, party, bales, crop) are in `ext`. The lot is a `lot` tracking id; a single bale's Permanent Bale Identification number (twelve digits: a five-digit gin code and a seven-digit gin bale number, [as the cotton industry defines it](https://www.cotton.org/tech/bale/pbi-tag.cfm)) is a `pbi` tracking id.

### The profile

`cotton-classing` (spec 9.9) is a jurisdiction profile in the console's sense: configuration that makes the console ask for the right things, and never changes what verifies. It requires a tracking key (a `lot`, or a bale's `pbi`), the sample's receipt date, and a matrix of `cotton-lint` or `cottonseed`; and it expects the `hvi` panel's analytes to use the keys `micronaire`, `length`, `strength`, `uniformity`, `color`, `leaf`, `rd`, `plusB` and `trash` (units fixed for `length`, `strength`, `uniformity` and `rd`), warning on any other, so two classing offices spell one measurement one way. Unlike the Texas hemp profile it cites no rule, because there is none: it cites the PBI tag specification and the USDA classing description, says so in its notes, and is to be settled with the co-op and the classing office. `pnpm demo:cotton-network` checks its classing certificate against it.

### The vocabulary, a protocol change made before launch

The code lists in the schema grew: matrices `cotton-lint` and `cottonseed`; panel code `hvi`; party roles `ginner`, `warehouse`, `merchant` and `mill`; tracking scheme `pbi`; evidence kind `bale-record` (spec 6.2, 6.3, 6.4). Nothing already recorded changes: no hash, no batch reference, no test vector but `batch-refs.json`, which gains PBI cases and invalid ones, and both verifiers (`@vcoa/core` and `pyverify`) read them. The lists are closed, so a verifier built before this change refuses a record that uses a new value (`record.schema` fails); a verifier must be as new as the records it reads. The `pbi` rule is the only new logic: after normalization a PBI id is exactly twelve digits.

## What it proves, and what it does not

It proves a record was made by an authorized key, existed by a recorded time, is unchanged, and is current, superseded or withdrawn, and that a lot's history is complete as recorded. It does not prove the HVI values are right, or that the bale in hand is the bale that was classed. See [SPEC.md](../SPEC.md) section 3.3.

## Limits of this prototype

- **One issuer in the first prototype.** `pnpm demo:cotton` has all four parties as signers under one issuer (the network operator). `pnpm demo:cotton-network` (above) gives each party an issuer of its own.
- **Who may be in a lot's history.** The list of parties (above) is the lot authority's word, and the authority is a trusted party. A party's record outside the list is named, not hidden, and the verdict does not change. The lab API serves it (`PUT /api/v1/lot-parties` records it as a Statement and revokes the list it replaces; `GET /public/v1/lots/<batchRef>/parties` serves the current one once it is on-chain), and the public verifier shows who is not named when it is configured for a state; the API does not yet issue the lot references themselves. `pyverify`, the second verifier, does not read state mode at all.
- **A lot authority is a new trusted party.** It cannot forge a record, but it decides what a lot's reference is, and a lost key splits history (the issuer metadata can declare a key lost). Who runs it is a governance question for the co-op, not a technical one.
- **The journey file chooses the parties.** The public verifier's `/journey` page follows a bale across parties from a file that names each party's host, certificate and the bale's tag; it shows who each party is, but the reader decides whether they are the right parties. Domain trust applies to each, as for any link. `coa-verify journey <link>... --tag <label>` assembles it: a mill gives the verification link of each party's certificate (what the QR on it leads to), in the order the bale went, and the bale's tag (or `--leaf` its fingerprint), and gets the file on standard output. It reads no host and checks nothing; the page does that. The demo also writes two.
- **The QR is only a link.** The console makes a bale's QR (for each `bale-record` leaf a certificate lists, as PNG or SVG, and a printable sheet of them), and the lab's host serves the proof it leads to. A mill must still trust that the tag it scans is on the bale it holds (below).
- **A bale's proof does not tie the bale in hand to the tag.** It proves the classing office committed to that bale's data at that time. That the physical bale is the tagged one is a tag-and-seal problem outside the chain.
- **Cotton has words and a profile of practice, not rules.** The schema has the cotton words and the `cotton-classing` profile (spec 9.9) asks for tracking, the matrix, the receipt date, and the HVI keys and units; but no regulator sets what a cotton certificate must say, so the profile is this prototype's reading, to be settled with the co-op and the classing office. The console and the verifier still say "COA", "intake" and "lab" throughout: relabelling them for cotton (about a hundred strings in two languages, with a Spanish review) is not done, and the cotton wording should come from the people who would use it.
- **Fictional data only.**
