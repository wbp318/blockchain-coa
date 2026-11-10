# Verified COA protocol, version 1

|         |                                                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------ |
| Status  | Stable; frozen at the first production deployment                                                                        |
| Source  | Generated from `SPEC.md` sections 6, 7, and 8.5 by `scripts/gen-protocol-doc.ts`. Edit the specification, not this file. |
| Licence | To be decided (system specification, open decision O2)                                                                   |

This document is everything needed to implement a verifier for Verified COA records
independently: the data formats, the hashes, the batch reference, the registry contract and its
events, the verification algorithm, and the Ethereum seal. An implementation that follows it
and reproduces the test vectors (Appendix C) is conforming.

References to sections outside 6, 7, and 8.5, such as 3.3, 9.2, or 14.1, are to the full system
specification and are informative only, except Appendix B, which reproduces the one rule from
9.2 that a verifier needs.

## 6. Protocol (normative)

This section defines the data formats and the verification algorithm. It is written so that an independent party can implement a verifier from it alone. The key words MUST, SHOULD, and MAY are used as in RFC 2119.

### 6.1 Conventions

**Hashing.** SHA-256 is the only hash used for protocol data, and the only one a verifier computes. A digest is written in JSON as 64 lowercase hexadecimal characters with no prefix, and on-chain as the same 32 bytes in a `bytes32`. EVM function selectors and event signatures, which derive from Keccak-256, appear in a verifier as fixed constants taken from the contract's ABI.

**Canonical JSON.** Structured records are serialized with the JSON Canonicalization Scheme, [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785), restricted to this profile:

- Values are objects, arrays, strings, booleans, and integers in the range −(2^53 − 1) to 2^53 − 1.
- No floating-point numbers and no `null`. An absent value is an omitted member.
- Strings are Unicode in NFC with no unpaired surrogates.
- Member names match `^[a-z][A-Za-z0-9]*$`.
- Arrays and objects nest at most 64 levels deep; a top-level array or object is level 1.

A producer MUST reject input outside the profile rather than coerce it, and MUST NOT emit duplicate member names.

**Reading JSON text.** A verifier parsing a record, bundle, or metadata document from text MUST reject, in addition to anything outside the profile: invalid UTF-8; a byte order mark; duplicate member names in any object; and any number written with a fraction or an exponent, such as `1.0` or `1e2`, even when its value is an integer. Common JSON parsers keep the last of duplicate members and differ on whether `1.0` is an integer, so without these rules two conforming verifiers could disagree about the same bytes. The test vectors include a case for each. With this profile, canonical form is: members sorted by name, no insignificant whitespace, strings escaped per RFC 8785 section 3.2.2.2, UTF-8 encoded.

A hash is always computed over the canonical form of the parsed value, so two texts that parse to the same value have the same hash. A verifier MUST check the profile on the parsed value, including that every number is an integer in range and every string is in NFC, and MUST reject a record that fails.

**Record hash.** `recordHash = SHA-256(UTF-8(JCS(record)))`.

**Scalar formats.**

| Name           | Format                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Hash`         | `^[0-9a-f]{64}$`                                                                                                                                                            |
| `Address`      | `^0x[0-9a-f]{40}$` (lowercase, no checksum casing)                                                                                                                          |
| `Decimal`      | String matching `^-?(0                                                                                                                                                      | [1-9][0-9]*)(\.[0-9]+)?$`. Keeps reported significant figures: `"21.50"`and`"21.5"` are different values. |
| `Timestamp`    | `YYYY-MM-DDTHH:MM:SSZ`, UTC, seconds precision                                                                                                                              |
| `Date`         | `YYYY-MM-DD`                                                                                                                                                                |
| `Id26`         | 26 characters of Crockford Base32, uppercase, encoding 128 random bits (the leading character is `0`–`7`). Parsers accept lowercase and map `I`, `L` to `1` and `O` to `0`. |
| `Nonce`        | `^[0-9a-f]{32}$`, 128 random bits                                                                                                                                           |
| `Jurisdiction` | ISO 3166-2 code such as `US-CA`, or ISO 3166-1 alpha-2                                                                                                                      |

Random values MUST come from a cryptographically secure generator.

**Why every record has a nonce.** A hash of low-entropy data can be guessed by trying candidates. The nonce makes every `recordHash` unguessable, so the chain reveals nothing about a record to someone who does not already hold it.

### 6.2 Records

All records share an envelope:

```
type    "coa" | "intake" | "evidence"
v       1
nonce   Nonce
issuer  { chainId: integer, registry: Address, issuerId: integer }
```

`issuer` binds the record to the one registry entry allowed to vouch for it. A verifier MUST reject a record found under any other chain, registry, or issuer.

Members not defined here are invalid, except under an optional top-level `ext` object, which verifiers MUST ignore. `ext` is covered by the hash like everything else.

**Document conventions.** These apply to every document in this section and in 6.4 to 6.6, 7.2, and 8.5, so that one meaning has one encoding and therefore one hash:

- Every string is non-empty. An absent value is an omitted member, never `""`.
- An optional array, when present, has at least one element. A required array may be empty unless its definition says otherwise; `report.approvedBy`, `results.panels`, an evidence `manifest`, and issuer `registries` may not.
- `chainId` and `issuerId` are at least 1. Sizes, counts, block numbers, and indexes are at least 0, except a COA `file.size`, which is at least 1, and a seal's `count`, which is at least 1.
- Where two members constrain each other, the rule is stated with the member, and a verifier checks it as part of `record.schema`.

#### 6.2.1 COA record

`R` required, `O` optional. "Required for history" means the batch history feature needs it.

| Member                                    |                      | Type                                                                                                           | Meaning                                                                                                         |
| ----------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `coaId`                                   | R                    | Id26                                                                                                           | Public identifier; appears in the verification link                                                             |
| `report.number`                           | R                    | string                                                                                                         | Report number as printed on the COA                                                                             |
| `report.revision`                         | R                    | integer                                                                                                        | 0 for the first issue; previous + 1 for each superseding issue. At least 1 when `report.supersedes` is present. |
| `report.issuedAt`                         | R                    | Timestamp                                                                                                      | When the lab issued this document                                                                               |
| `report.purpose`                          | R                    | Purpose                                                                                                        | See below                                                                                                       |
| `report.result`                           | R                    | `"pass"` `"fail"` `"none"`                                                                                     | The lab's overall determination; `none` when no pass/fail applies                                               |
| `report.jurisdiction`                     | O                    | Jurisdiction                                                                                                   | Regulatory regime the report was issued under                                                                   |
| `report.profile`                          | O                    | string                                                                                                         | Jurisdiction profile the lab applied (9.9), for example `us-tx-hemp`                                            |
| `report.expiresOn`                        | O                    | Date                                                                                                           | COA expiration date, where a state requires one (Texas, Florida)                                                |
| `report.approvedBy`                       | R                    | array of `{ name, title }`                                                                                     | Authorized signatories as printed                                                                               |
| `report.supersedes`                       | O                    | object                                                                                                         | Present on a corrected reissue; see 6.2.4                                                                       |
| `lab`                                     | R                    | `{ name, licenses: [{ jurisdiction, number }], accreditations?: [{ standard, body, certificate }], address? }` | As printed on the COA                                                                                           |
| `parties`                                 | O                    | array of `{ role, name, license?, address? }`                                                                  | `role` is `client`, `distributor`, `cultivator`, `manufacturer`, `processor`, or `other`                        |
| `sample.labSampleId`                      | R                    | string                                                                                                         | The lab's sample identifier                                                                                     |
| `sample.name`                             | R                    | string                                                                                                         | Product or sample name                                                                                          |
| `sample.matrix`                           | R                    | Matrix                                                                                                         | See below                                                                                                       |
| `sample.strain`                           | O                    | string                                                                                                         |                                                                                                                 |
| `sample.tracking`                         | Required for history | `{ scheme, jurisdiction, id, samplePackageId? }`                                                               | The batch's track-and-trace identifier; see 6.3                                                                 |
| `sample.batch`                            | O                    | `{ number?, size?: Quantity }`                                                                                 | Producer batch or lot number as printed, and batch size                                                         |
| `sample.sampleSize`                       | O                    | Quantity                                                                                                       |                                                                                                                 |
| `sample.collectedAt`, `sample.receivedAt` | O                    | Timestamp                                                                                                      |                                                                                                                 |
| `sample.collectedBy`                      | O                    | `"lab"` `"client"` `"third-party"`                                                                             | Who drew the sample                                                                                             |
| `sample.sampler`                          | O                    | `{ name?, id? }`, at least one of the two                                                                      | Sampler identification, where a state requires it (Texas)                                                       |
| `sample.intake`                           | Required for history | `{ recordHash: Hash }`                                                                                         | The intake record for this sample                                                                               |
| `sample.photoSha256`                      | O                    | array of Hash                                                                                                  |                                                                                                                 |
| `file`                                    | R                    | `{ name, mediaType: "application/pdf", size: integer, sha256: Hash, sourceSha256?: Hash }`                     | The distributed COA file. `sourceSha256` is the pre-stamping original when 6.8 stamping is used.                |
| `results`                                 | R                    | Results                                                                                                        | At least the panels reported and their status; see 6.2.3                                                        |
| `evidence`                                | O                    | array of `{ leaf: Hash, kind, label? }`                                                                        | Evidence leaves behind this report; see 6.4                                                                     |

`Purpose` is one of `compliance`, `rnd`, `retest`, `qa`, `regulatory`, `other`. `retest` means a new sample of a batch already tested, taken under whatever authorization the jurisdiction requires. `regulatory` means ordered by a regulator.

`Matrix` is one of `flower`, `preroll`, `infused-preroll`, `concentrate`, `vape`, `edible`, `beverage`, `tincture`, `topical`, `capsule`, `plant-material`, `other`.

`Quantity` is `{ value: Decimal, unit: string }`.

#### 6.2.2 Intake record

| Member                                                                          |                      | Type                                                  | Meaning                            |
| ------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------- | ---------------------------------- |
| `intakeId`                                                                      | R                    | Id26                                                  |                                    |
| `receivedAt`                                                                    | R                    | Timestamp                                             | When the lab took custody          |
| `purpose`                                                                       | R                    | Purpose                                               | Declared at intake, before results |
| `sample.labSampleId`                                                            | R                    | string                                                |                                    |
| `sample.matrix`                                                                 | R                    | Matrix                                                |                                    |
| `sample.name`                                                                   | O                    | string                                                |                                    |
| `sample.tracking`                                                               | Required for history | as in 6.2.1                                           |                                    |
| `sample.batch`, `sample.sampleSize`, `sample.collectedAt`, `sample.collectedBy` | O                    | as in 6.2.1                                           |                                    |
| `sample.containerCount`                                                         | O                    | integer                                               |                                    |
| `sample.condition`                                                              | O                    | `"accepted"` `"accepted-with-deviation"` `"rejected"` |                                    |
| `sample.conditionNotes`                                                         | O                    | string                                                |                                    |
| `sample.photoSha256`                                                            | O                    | array of Hash                                         |                                    |
| `sample.custodyFormSha256`                                                      | O                    | Hash                                                  | Chain-of-custody form scan         |
| `parties`                                                                       | O                    | as in 6.2.1                                           |                                    |
| `requestedPanels`                                                               | O                    | array of PanelCode                                    |                                    |

An intake record is created once and never edited. An intake entered in error is revoked on-chain with a reason; it still counts in the batch history, shown as revoked.

#### 6.2.3 Results

```
Results   { basis?: "as-received" | "dry-weight",
            moisture?: Quantity,
            summary?: { delta9Thc?, thca?, totalDelta9Thc?, totalThc?, cbd?, cbda?, totalCbd?,
                        totalCannabinoids?, totalTerpenes?: Quantity },
            panels: Panel[] }

Panel     { code: PanelCode,
            status: "pass" | "fail" | "tested" | "not-tested",
            method?: { technique?, sop?, instrument?: string },
            analyzedAt?: Timestamp,
            subcontractedTo?: string,
            analytes?: Analyte[] }

Analyte   { name: string, key?: string, cas?: string,
            qualifier: "eq" | "lt-loq" | "nd" | "gt" | "detected" | "not-detected",
            value?: Decimal, unit?: string,
            uncertainty?: Decimal,
            lod?: Decimal, loq?: Decimal,
            limit?: Quantity,
            status?: "pass" | "fail" }
```

`PanelCode` is one of `cannabinoids`, `terpenes`, `pesticides`, `heavy-metals`, `microbials`, `mycotoxins`, `residual-solvents`, `moisture`, `water-activity`, `foreign-material`, `other`.

`value` is required when `qualifier` is `eq` or `gt`. `uncertainty` is the expanded measurement uncertainty in the same unit as `value`. `key` is an optional normalized analyte key (for example `delta_9_thc`, `thca`); aligning these with the Cannlytics analyte keys keeps the data usable with existing open datasets.

`panels` MUST list every panel reported on the COA, with its status. That much is a few clicks for a publisher and it is what lets the verifier say "pesticides: pass" and lets the lab publish honest pass and fail rates later (section 14). `summary` and `analytes` are optional in version 1, because the system accepts a finished PDF and does not require retyping it; when present they drive the verifier's result card and the consistency checks in 6.7.

#### 6.2.4 Supersession

A corrected COA is a new COA record for the same sample. It has a new `coaId`, `report.revision` one higher, and:

```
report.supersedes  { recordHash: Hash, coaId: Id26,
                     reasonCode: "minor-correction" | "result-correction" | "administrative" | "other",
                     reason: string,
                     authorization?: { authority: string, reference: string, date: Date } }
```

`authorization` records the regulator's approval where one is required. California permits amending a COA only for minor errors, only with prior approval by email, and treats any error in reported results as not minor ([4 CCR §15726(h)](https://www.law.cornell.edu/regulations/california/4-CCR-15726)). New York requires a revised COA to mark its changes and name the COA it supersedes. The console MUST require `reason` always, and MUST require `authorization` when the lab's configured jurisdiction policy says so.

A retest is not a supersession. A new sample of the same batch gets a new intake and a new COA; the earlier COA stays active as the record of the earlier sample. Both appear in the batch history.

### 6.3 Batch reference

The batch reference links every record about one batch, so that anyone holding one COA can see how many intakes and COAs the lab recorded for it.

**Requirement.** The link must be (a) deterministic, so the lab cannot give two samples of one batch different references and hide one, (b) checkable by anyone holding a COA, and (c) not computable by outsiders, because track-and-trace tags are sequential and a plain hash of the tag would let anyone enumerate a producer's tags and count their tests.

**Construction.** A verifiable random function built from a BLS signature, which is unique for a given key and message.

- Curve and scheme: BLS12-381, public key in G1 (48 bytes compressed), signature in G2 (96 bytes compressed), ciphersuite `BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_` (the IETF "basic" scheme).
- Tracking key: `scheme`, `jurisdiction`, and `id` from `sample.tracking`. `id` is normalized in three steps: apply Unicode NFKC; reject the id if any character outside ASCII remains; then convert `a`–`z` to uppercase and delete every character that is not `A`–`Z`, `0`–`9`, or `|`. The result MUST be non-empty. In the `lot` scheme it MUST contain exactly one `|` with characters on both sides; in every other scheme it MUST contain none.
- Encodings: `sigma` is the 96-byte compressed G2 point written as 192 lowercase hexadecimal characters; a public key is the 48-byte compressed G1 point written as 96; a key id matches `^[a-z0-9-]{1,32}$`.
- Message: `"coa-batchref-v1" ‖ 0x00 ‖ scheme ‖ 0x00 ‖ jurisdiction ‖ 0x00 ‖ normalizedId`, each part UTF-8.
- Proof: `sigma = BLS.Sign(vrfSecretKey, message)`.
- Reference: `batchRef = SHA-256("coa-batchref-v1:out" ‖ 0x00 ‖ sigma)`.

`scheme` is `metrc`, `biotrack`, `ccrs`, `lot`, or `other`. For `metrc`, `id` is the source package tag of the batch that was sampled, not the sample package's own tag. Where there is no track-and-trace system, `scheme` is `lot` and `id` is the producer's identifier and the producer's lot number joined by `|`. The jurisdiction profile (9.9) fixes which identifier names the producer, a licence or registration number wherever one exists, so that two people entering the same lot arrive at the same key. `|` is not allowed in the id of any other scheme.

**Verifying.** Given a record and a proof `{ authority, keyId, sigma }`: rebuild the message from the record, look up the public key `keyId` in the metadata of the issuer named by `authority` (6.5), check `BLS.Verify(publicKey, message, sigma)`, and recompute `batchRef`. Implementations MUST reject the identity point as a public key or signature and MUST perform subgroup checks. They MUST also reject any encoding of `sigma` or a public key that is not the canonical compressed form, for example a field element written as its value plus the field modulus: `batchRef` is a hash of `sigma`'s bytes, so accepting two encodings of one point would give one batch two references.

**Authority.** `authority` is `{ chainId, registry, issuerId }`: whose VRF key made the proof. A verifier accepts proofs only from authorities in its trust configuration and ignores any other. The default configuration accepts the record's own issuer and nothing else, which is how every version 1 deployment runs. Naming the authority now is what lets a state run one key for all its labs later, so that every lab derives the same reference for a batch (14.1), without changing the format; a verifier configured for that state adds the state's authority to its list.

**What each party can do.**

| Party                           | Can                                                                                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Lab                             | Compute `batchRef` for any tracking key                                                                                                         |
| Holder of any COA for the batch | Verify the proof, then list every record the lab made for that batch from the chain alone                                                       |
| Outsider with only a tag number | Cannot find that batch. Without `sigma` the reference cannot be computed.                                                                       |
| Anyone reading the chain        | See that a set of records shares a reference: how many intakes and COAs some unnamed batch has had, and when. Not which batch it is, nor whose. |

**Fixing a reference at first use.** The service stores `sigma` for each tracking key the first time it is seen and reuses it. This keeps a batch's history intact if the VRF key is later rotated.

**VRF key rotation.** Issuer metadata lists every VRF key with a status of `active`, `retired`, or `lost`. A new tracking key uses the `active` key. A bundle MUST carry a proof under every key that is not `lost`. A verifier fails `batch.proof` if one is missing, so a lab cannot hide history by leaving a proof out, and it takes the union of the histories found under all of them. A bundle also carries the stored proof under a `lost` key when the service has one, which keeps a batch first seen before the loss linked. A key is marked `lost`, with the time, only if its secret is unrecoverable. That is a public metadata change and one of the few events that can split a batch's history, so a verifier warns whenever the issuer has a `lost` key.

**Records with no tracking key.** `batchRef` is zero on-chain. The verifier states that batch history is unavailable for this record.

**What the chain reveals.** Records that share a batch reference are visibly grouped on-chain. Anyone can therefore see, for a lab, how many of its unnamed batches have one record, or two, or five, with their kinds, purposes, and times. In effect that is the lab's retest rate. Nobody can tell which real batch a group is, or whose, without a proof. The owner's choice (D5) governs what is shown about an identified batch, and that still requires holding one of its COAs.

The grouping is the price of a property worth more. Because every record for a batch sits in one public list, a COA holder can be certain the list is complete. A design that hid the grouping, by giving each record its own unlinkable tag in a sequence, was considered and rejected: it would let a lab record a result where no ordinary verifier would find it, by leaving a gap in the sequence, and only an audit would catch that.

**What the reference does not prevent.** A lab can still enter a different identifier for the same batch, leave the tracking key off, or declare a key lost. Each leaves a trace a reader can see: the identifier on the COA does not match the label; the verifier says batch history is unavailable; the lost key is public and warned about. The reference makes concealment visible. It does not make it impossible.

### 6.4 Evidence batches

Evidence leaves commit to data that supports a result without publishing it: instrument raw-data folders, sequence and calibration files, QC worksheets, and checkpoints of the system's audit log.

**Evidence leaf.** A 6.2 record with `type: "evidence"`, so it carries the envelope, plus:

| Member         |     | Type                                                                                | Meaning                         |
| -------------- | --- | ----------------------------------------------------------------------------------- | ------------------------------- |
| `kind`         | R   | `raw-data` `sequence` `calibration` `qc` `worksheet` `audit-log` `document` `other` |                                 |
| `createdAt`    | R   | Timestamp                                                                           | When the leaf was made          |
| `source`       | O   | `{ instrument?, host?, software? }`                                                 |                                 |
| `labSampleIds` | O   | array of string                                                                     |                                 |
| `manifest`     | R   | array of `{ path: string, size: integer, sha256: Hash }`                            | Sorted by `path`; paths use `/` |

`leafHash = SHA-256(JCS(leaf))`.

**Manifest rules.** Entries are in strictly increasing order of `path`, compared by Unicode code point, which is the same as comparing UTF-8 bytes. This is not JavaScript's default string order, which compares UTF-16 code units and differs for characters outside the Basic Multilingual Plane. No two entries have the same path. A path is relative: it is split on `/` into segments, each non-empty and neither `.` nor `..`, and it contains no `\`.

An `audit-log` leaf has a single manifest entry: `path` is `audit-log/<first sequence number>-<last sequence number>`, both written in decimal without leading zeros, `size` is the number of entries covered (last − first + 1), and `sha256` is the hash of the last entry in the range (9.7).

**Batching.** At a fixed interval (default 10 minutes) the service takes all unbatched leaves in creation order and builds a Merkle tree exactly as in [RFC 6962 section 2.1](https://www.rfc-editor.org/rfc/rfc6962#section-2.1), with each leaf's data being its 32-byte `leafHash`:

- Leaf node: `SHA-256(0x00 ‖ leafHash)`.
- Interior node: `SHA-256(0x01 ‖ left ‖ right)`.
- An unbalanced tree splits at the largest power of two below the leaf count.

The root itself, as 32 bytes, is the `recordHash` of an on-chain record of kind `EvidenceRoot`. Each batch is an independent tree; the chain orders the roots, so no consistency proofs between batches are needed. No batch is made when there are no leaves.

**Evidence proof.** `{ leaf, leafHash, root, index, size, path: Hash[] }`, where `path` is the RFC 6962 audit path. `size` is at least 1 and `index` is below it. A verifier recomputes the root from the leaf and the path, then confirms the root is on-chain and reads its time. The root does not commit to the tree size, so `size` is a hint for following the path: a proof establishes that the leaf is in the root, and a verifier MUST NOT present `size` as proven.

**What it establishes.** That the listed files, with those exact contents, existed when the root was recorded. An auditor re-hashes the lab's files and compares. Raw data never leaves the lab.

### 6.5 Issuer identity

The lab's on-chain identity is an `issuerId` in the registry, controlled by an admin address that authorizes signing keys (section 7). A verifier needs to know that this `issuerId` is the real lab. That binding has three parts.

**Issuer metadata document.** A JSON document in the 6.1 profile:

```
type          "issuer"
v             1
name          legal name
displayName   optional
domain        e.g. "examplelab.com"
verifyBaseUrl e.g. "https://verify.examplelab.com"
licenses      [{ jurisdiction, authority, number, lookupUrl? }]
accreditations [{ standard, body, certificate, lookupUrl? }]
registries    [{ chainId, address, issuerId, role: "records" | "seal", fromBlock, toBlock? }]
vrfKeys       [{ id, alg: "bls12381-basic-v1", publicKey: 96 hex chars,
                 status: "active" | "retired" | "lost", validFrom: Timestamp, lostAt?: Timestamp }]
disclosure    { batchHistory: "count-status" }
contact       { email }
updatedAt     Timestamp
```

Rules on the members: `domain` is a lowercase host name. `verifyBaseUrl` is `https://`, a lowercase host, an optional port, and an optional path, with no user name, query, fragment, or trailing `/`; `http://localhost` and `http://127.0.0.1` are also accepted so that development can run without certificates, and a production verifier MUST refuse them. `lookupUrl` values are `https://`. Each `vrfKeys` id is unique; at most one key is `active`; `lostAt` is present exactly when `status` is `lost`. In each `registries` entry, `toBlock`, when present, is not before `fromBlock`.

`metadataHash` on-chain is the SHA-256 of the document's canonical form (6.1), whatever whitespace it is served with. `metadataURI` says where to fetch it and is only a hint. The document is served from the verification host at `<verifyBaseUrl>/.well-known/coa-issuer.json`, with `Access-Control-Allow-Origin: *`. The API also includes it in every bundle, where a verifier checks it against `metadataHash` and need fetch nothing. In `registries`, `fromBlock` and `toBlock` give the block range on that chain during which the issuer used that registry in that role; `toBlock` is absent while it is current.

**Binding check.** (1) Read the issuer's `metadataHash` from the registry. (2) Fetch the document from the verification host over HTTPS. (3) The hash of its canonical form equals `metadataHash`. (4) Its `registries` lists this chain, registry, and `issuerId`. (5) The host of its `verifyBaseUrl` is the host it was fetched from, and `domain` is that host or a parent of it on a dot boundary.

**What the binding is worth.** It connects a web domain and an on-chain issuer in both directions: a verifier that starts from a link can find the issuer, and one that starts from an issuer can show a domain. It is not two-factor protection. A verifier that resolves the issuer from a domain trusts whoever controls that domain, who could register a new issuer and point the domain at it. A verifier with the issuer pinned trusts whoever holds the issuer's admin key. So:

- The lab's own verifier, the CLI given an explicit issuer, and a regulator's verifier all pin the issuer and do not depend on the domain.
- A neutral verifier that resolves by domain shows the domain and the issuer's registration date prominently, and treats `issuer.binding` as a core check (6.7).
- In state mode the regulator's list of licensed issuers (14.1) is an anchor independent of both the domain and the lab.

**Human-checkable anchors.** The verifier displays the domain, license numbers, and accreditation certificate with links to the regulator's and the accreditation body's public lookups, so a person can confirm the lab is who it claims. The lab SHOULD also print its registry address and `issuerId` on its website and on its COAs.

A verifier run by the lab ships with the lab's issuer pinned. A neutral verifier resolves the issuer from the domain in the verification link and shows that domain prominently.

### 6.6 Proof bundle

The bundle is what the API returns for a verification link and what a client can archive. It is not trusted; every part is checked.

```
type       "coa-bundle"
v          1
record     the COA record
recordHash Hash
anchor     { chainId, registry, issuerId, txHash, blockNumber, recordedAt }   hints only; absent until recorded
batch      { proofs: [{ authority, keyId, sigma }] }                          absent if no tracking key
seals      [ seal proof ]                                                     added once the record's block is sealed (8.5)
revocation the revocation notice (7.2)                                        present when the record is revoked with a notice
issuerMetadata  the issuer metadata document (6.5)                            checked against the on-chain metadataHash
```

There is no separate signature in a bundle. The lab's signature on a record is the transaction its authorized signer sent, which the chain has already verified.

Binary values other than digests (`sigma`, `publicKey`, a log's `data`) are written as lowercase hexadecimal with no prefix. EVM transaction hashes and addresses keep their `0x` prefix.

`intake-bundle` has the same shape around an intake record. An `audit-package` is a zip containing bundles, evidence proofs, the issuer metadata document, and a manifest; its layout is defined in 9.5.

### 6.7 Verification algorithm

**Inputs.** One of: a verification link or `coaId`; a file; a bundle, with or without the file. Plus a trust configuration: the issuer on the records chain and on the seal chain (each a `chainId`, registry address, and `issuerId`); two or more independent RPC endpoints per chain; the batch authorities and sealers to accept, which by default are the issuer itself; and whether the issuer was pinned in advance or resolved from a domain (6.5).

**Chain reads.** A verifier reads from at least two independently operated endpoints. It takes the latest block number from the first, performs every read at that block on both, and the answers MUST agree. If the second endpoint has not reached that block, the verifier waits briefly and retries. Disagreement, or no agreement within the timeout, is an `ERROR` and never a failure of the COA. So is a record whose effective status, as the contract reports it, differs from the one 7.3 gives for its raw fields and its signers' state: the verifier recomputes it for every record it reads.

**Checks.** Each produces `pass`, `fail`, `warn`, or `skip`. Core checks decide the verdict. Extended checks are reported beside it and may finish after the verdict is shown.

Core checks:

| ID               | Check                                                                                                                                                                                                  | Outcome                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bundle.schema`  | The bundle conforms to 6.1 and 6.6, apart from its `record`                                                                                                                                            | Fail if not. Nothing else is checked.                                                                                                                                                        |
| `record.schema`  | The record conforms to 6.1 and 6.2                                                                                                                                                                     | Fail if not                                                                                                                                                                                  |
| `record.hash`    | `SHA-256(JCS(record))` equals the bundle's `recordHash`                                                                                                                                                | Fail on mismatch                                                                                                                                                                             |
| `record.id`      | `record.coaId` equals the `coaId` in the link                                                                                                                                                          | Fail on mismatch. Link mode only.                                                                                                                                                            |
| `record.issuer`  | `record.issuer` equals the trusted records-chain issuer                                                                                                                                                | Fail on mismatch                                                                                                                                                                             |
| `file.hash`      | SHA-256 of the file equals `record.file.sha256`                                                                                                                                                        | Fail on mismatch. Only when a file is present.                                                                                                                                               |
| `chain.exists`   | The registry has this `recordHash` under the issuer, with kind `Coa`, and it is not void                                                                                                               | Fail if not found, wrong kind, or void                                                                                                                                                       |
| `chain.fields`   | On-chain `fileHash` equals `record.file.sha256`; on-chain `purpose` is the code for `report.purpose`; on-chain `supersedes` equals `report.supersedes.recordHash`, or is zero when the record has none | Fail on mismatch                                                                                                                                                                             |
| `chain.status`   | Effective status (7.3)                                                                                                                                                                                 | Never fails. Yields active, superseded with the successor's `recordHash`, or revoked with the reason code.                                                                                   |
| `issuer.binding` | The 6.5 binding check                                                                                                                                                                                  | Core only when the issuer was resolved from a domain: fail if inconsistent, `ERROR` if unreachable. When the issuer was pinned it is an extended check: warn if unreachable or inconsistent. |

Extended checks:

| ID                    | Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Outcome                                                                                                                                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chain.finality`      | `recordedAt` is earlier than the timestamp of the chain's latest finalized block                                                                                                                                                                                                                                                                                                                                                                                        | Warn if not yet                                                                                                                                                                                                                              |
| `time.issue`          | `recordedAt − issuedAt` is between −5 minutes and the late-recording threshold (default 24 hours)                                                                                                                                                                                                                                                                                                                                                                       | Warn outside the window                                                                                                                                                                                                                      |
| `intake.exists`       | `sample.intake.recordHash` is on-chain under the issuer with kind `Intake`                                                                                                                                                                                                                                                                                                                                                                                              | Warn if the record names no intake. Fail if it names one that is not found or is void. Warn if that intake is revoked.                                                                                                                       |
| `intake.batch`        | The intake's on-chain `batchRef` equals the COA's                                                                                                                                                                                                                                                                                                                                                                                                                       | Fail on mismatch                                                                                                                                                                                                                             |
| `intake.timing`       | The intake's `recordedAt` is earlier than the COA's and, when `sample.receivedAt` is present, no more than the late-intake threshold (default 4 hours) after it                                                                                                                                                                                                                                                                                                         | Warn if not. An intake recorded in the same second as its COA, or later, was not committed before the result.                                                                                                                                |
| `batch.proof`         | For every VRF key in the authority's metadata that is not `lost`, the bundle supplies a proof and it verifies (6.3); and the on-chain `batchRef` equals the reference derived from one of the verified proofs. For the record's own issuer, the metadata is the bundle's `issuerMetadata` or the document the binding check fetched, whichever hashes to the on-chain `metadataHash`. A proof under a `lost` key is used when it verifies and ignored when it does not. | Skip when the record has no tracking key; the on-chain `batchRef` must then be zero, else fail. Fail if no metadata matches the on-chain hash, if a required proof is missing or invalid, or if no proof matches. Warn if any key is `lost`. |
| `batch.history`       | Read `batchIndex` for each verified reference and take the union                                                                                                                                                                                                                                                                                                                                                                                                        | Never fails. Yields every record with its kind, purpose, time, and effective status. Void records are included and marked.                                                                                                                   |
| `results.consistency` | The arithmetic checks below                                                                                                                                                                                                                                                                                                                                                                                                                                             | Warn only                                                                                                                                                                                                                                    |
| `evidence.inclusion`  | Each supplied evidence proof verifies to a root recorded under the issuer with kind `EvidenceRoot`, and its `leafHash` is listed in the record's `evidence`                                                                                                                                                                                                                                                                                                             | Fail if a supplied proof is invalid or its leaf is not listed. Warn if a root was recorded after the COA.                                                                                                                                    |
| `seal.inclusion`      | Each supplied seal proof verifies (8.5)                                                                                                                                                                                                                                                                                                                                                                                                                                 | Fail if a supplied proof is invalid. Warn if the record is more than 48 hours old and has none.                                                                                                                                              |

**File-only mode.** Look the file's hash up with `recordHashByFile` under the issuer, on every registry the issuer's metadata lists with role `records`. If the record found is void, follow its `supersedes` to the record before it, at most 8 times, until one is not void. The record reached MUST have kind `Coa` and an on-chain `fileHash` equal to the file's hash; a verifier MUST check both, and the result is `NOT_FOUND` when either differs. Then run `chain.status`. With the record's hash the verifier can fetch its bundle (9.2) and run every other check. A verifier with no issuer configured asks which lab issued the file; in state mode it tries every licensed lab.

**Intake bundles** are verified the same way with kind `Intake`, leaving out the file, supersession, intake, and consistency checks. For an intake, `time.issue` measures `recordedAt − receivedAt` against the late-intake threshold.

**Consistency checks** (informational; each runs only when the values it needs are present): `totalDelta9Thc` equals `delta9Thc` + 0.877 × `thca`, and `totalCbd` equals `cbd` + 0.877 × `cbda`, within rounding of the reported precision; every analyte with a `limit` and a numeric value has a `status` consistent with it; a panel's `status` is `fail` if any of its analytes fails; `report.result` is `fail` if any panel fails. `totalThc` is not checked, because states define it differently (Texas reports delta-9 THC, total delta-9 THC, and total THC as three separate values).

**Verdict.** Decided by the core checks.

| Verdict            | Condition                                                                                                                                                                          | Shown as                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `VALID`            | Every core check passes; status active                                                                                                                                             | Authentic and current                                                                                |
| `VALID_SUPERSEDED` | Every core check passes; status superseded                                                                                                                                         | Authentic, replaced by a newer COA, with a link to it                                                |
| `REVOKED`          | Every core check passes; status revoked                                                                                                                                            | Withdrawn by the lab, with the reason                                                                |
| `PENDING`          | Link mode only: the bundle came from the issuer's own API, has no anchor, its record is well-formed, `report.issuedAt` is within the last 24 hours, and the record is not on-chain | Not verified yet: the lab reports this COA is being recorded. Check again in a few minutes.          |
| `INVALID`          | A core check fails                                                                                                                                                                 | Does not match the lab's record                                                                      |
| `NOT_FOUND`        | File-only mode, and no record that is not void has this file hash                                                                                                                  | No record of this file. Byte-for-byte copies only: a re-saved or printed-to-PDF copy will not match. |
| `ERROR`            | The chain cannot be read, endpoints disagree, or the issuer's domain is unreachable where that check is core                                                                       | Could not check; try again                                                                           |

Precedence: `ERROR`, then `PENDING`, then `INVALID`.

`PENDING` is never an affirmative result and is never shown for a bundle a user supplies as a file; there, a record that is not on-chain is `INVALID`. Without this rule a forged bundle could sit at "recording in progress" indefinitely.

**Extended results never change the verdict and are never hidden.** A failed extended check is shown beside the verdict with the weight of a warning banner. In particular, when `batch.proof` fails, the page says the lab did not supply a valid batch proof and the batch's history could not be checked. The lab controls the server that supplies the proof, so its absence is the lab's doing, and a reader should be told.

The result object lists every check with its outcome and the values compared, so a user interface or a script can show its work.

### 6.8 Verification link and QR code

**Link.** `<verifyBaseUrl>/v/<coaId>`. The `coaId` is 128 random bits, so the link is unguessable and acts as the permission to view the COA.

**QR content.** The same link in uppercase, for example `HTTPS://VERIFY.EXAMPLELAB.COM/V/3N8KQ2T7…`. Uppercase letters, digits, and `:/.` fit QR alphanumeric mode, which gives a smaller, more scannable code on packaging. The verifier host MUST accept `/V/` and `/v/` and normalize the identifier per 6.1. When `verifyBaseUrl` has a path, the QR form uppercases it too, so the host MUST serve that path case-insensitively; if any character of the link falls outside QR alphanumeric mode (`0`–`9`, `A`–`Z`, space, `$%*+-./:`), the QR code carries the link as is. A verifier parsing a link lowercases the scheme and host, keeps the base path, and ignores any query or fragment, which a label printer or marketing tool may add.

**How the link reaches the COA and the package.** Three modes. The jurisdiction profile (9.9) sets the default and the lab can override it.

| Mode          | How                                                                                                                                  | When                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| As-is         | The PDF is hashed exactly as produced. The link and QR artwork are delivered alongside it for the client's packaging.                | Always safe. Needed where the COA must be a locked or unmodified file (Florida requires a locked PDF).                                                                                                                          |
| Reserved link | The publisher reserves a `coaId` first, and whatever produces the PDF prints its QR code on the COA.                                 | Preferred where the QR code must be on the COA itself (Texas) and the report tool can print one from a supplied link                                                                                                            |
| Stamped       | The service adds a QR code or a verification page to the PDF, then hashes the result; `file.sourceSha256` keeps the original's hash. | Where the QR code must be on the COA and the report tool cannot print it. A stamped page is part of a regulated document (California requires a set header on every COA page), so the lab's QA must approve the stamped layout. |

In every mode the file-check path works without any QR code: the exact file is on record, so any copy of it verifies.

## 7. Registry contract

`CoaRegistry` is the only on-chain code. It is written in Solidity for an EVM chain.

### 7.1 Design rules

- **Immutable.** No proxy, no owner, no pause switch, no fees. It holds no funds and calls no other contract. There is nothing global to compromise.
- **Open to any issuer.** Anyone may register an issuer. Being in the registry confers no trust; trust comes from the binding in 6.5 and, in state mode, from a regulator's list (section 14).
- **Hashes only.** It stores digests, addresses, times, and small codes.
- **Small.** Target under 400 lines, so it can be reviewed in an afternoon.
- **Versioned by redeployment.** A new version is a new contract. An issuer's metadata lists every registry it uses, and verifiers check all of them.

### 7.2 Data

```solidity
enum Kind      { None, Intake, Coa, EvidenceRoot, Statement, Seal }
enum Status    { None, Active, Superseded, Revoked }           // stored
enum Effective { None, Active, Superseded, Revoked, Void }     // computed by views, never stored (7.3)

struct Issuer {
    address admin;
    address pendingAdmin;
    uint40  registeredAt;
    bytes32 metadataHash;     // SHA-256 of the canonical issuer metadata document (6.5)
    string  metadataURI;
}

struct Signer {
    uint40 validFrom;         // 0 = never authorized
    uint40 validUntil;        // 0 = no end
    uint40 invalidFrom;       // 0 = not invalidated
}

struct Record {
    bytes32 batchRef;         // 0 = none
    bytes32 fileHash;         // Coa only, otherwise 0
    bytes32 supersedes;       // Coa only, otherwise 0
    uint40  recordedAt;       // block timestamp when first recorded; never changes
    address signer;           // who first recorded it; never changes
    Kind    kind;
    Status  status;
    uint8   purpose;
}

struct StatusChange {
    bytes32 ref;              // successor recordHash (Superseded) or reasonHash (Revoked)
    uint40  at;
    address by;
    uint8   reasonCode;
}

struct Reattest {
    address signer;           // zero = never re-attested
    uint40  at;
}

struct RecordInput {
    Kind    kind;
    uint8   purpose;
    bytes32 recordHash;
    bytes32 batchRef;
    bytes32 fileHash;
    bytes32 supersedes;
}
```

| Mapping         | Key → value                                                 |
| --------------- | ----------------------------------------------------------- |
| `issuers`       | `issuerId` → Issuer. Ids are `uint64`, assigned from 1.     |
| `signers`       | `issuerId`, address → Signer                                |
| `records`       | `issuerId`, `recordHash` → Record                           |
| `statusChanges` | `issuerId`, `recordHash` → StatusChange                     |
| `reattests`     | `issuerId`, `recordHash` → Reattest                         |
| `fileIndex`     | `issuerId`, `fileHash` → `recordHash`                       |
| `batchIndex`    | `issuerId`, `batchRef` → list of `recordHash`               |
| `batchIssuers`  | `batchRef` → list of `issuerId` that have recorded under it |

`Seal` is the kind for an Ethereum seal (8.5). `Statement` is a general-purpose kind for any other hash an issuer wants on record. Version 1 does not use `Statement`; section 14 does (transparency reports, brand acknowledgments, regulator lists), and including it now avoids a second deployment.

`batchIssuers` costs one storage write the first time an issuer uses a batch reference. With per-lab VRF keys each reference has exactly one issuer. In state mode, where labs share a reference, it is what makes a batch's history across labs readable from the chain.

**Purpose codes** (`uint8`): 0 unspecified, 1 compliance, 2 R&D, 3 retest, 4 QA, 5 regulatory, 255 other.

**Revocation reason codes**: 1 issued in error, 2 sample or data invalid, 3 withdrawn at a regulator's direction, 4 duplicate, 5 key-compromise cleanup, 255 other. `reasonHash` is zero, or the SHA-256 of the canonical form of a revocation notice `{ type: "revocation", v: 1, nonce, issuer, recordHash, reasonCode, reason, date }`, which the bundle of a revoked record carries.

### 7.3 Signers, void actions, and re-attestation

A signer **may write** at time `t` when `validFrom ≠ 0`, `validFrom ≤ t`, (`validUntil = 0` or `t < validUntil`), and `invalidFrom = 0`.

An **action** is creating a record, re-attesting a record, or changing a record's status. An action taken by address `a` at time `t` is **void** when `signers[issuerId][a].invalidFrom ≠ 0` and `t ≥ invalidFrom`.

Ending a signer normally (setting `validUntil`) voids nothing. Invalidating a signer says "this key was not ours from this moment", and everything it did from then on is disregarded by every reader. An invalidated key can never be re-authorized.

**A record is void** when its creation is void and it has no re-attestation that is itself not void.

**Re-attestation.** After a key is invalidated, the genuine records it made in the void window are restored by a current signer calling `record` again with the identical input. The contract keeps the original record, with its original `recordedAt`, and stores who re-attested it and when. A status change made in the window is redone by a current signer in the same way it was first made.

**Nothing is ever overwritten or deleted.** A voided record stays on the chain and in every index, and every reader shows it as void. This matters as much as the recovery does: without it, a lab could declare a key compromised, re-attest everything except one unwelcome result, and that result would vanish. With it, the result stays in the batch's history marked void, beside a public `SignerInvalidated` event, and its original entry is already sealed into Ethereum.

**Effective status** of a record, as an `Effective` value, by the first rule that applies:

1. `None` if `kind = None` (no such record).
2. `Void` if the record is void.
3. `Active` if `status = Active`.
4. `Active` if its status change is void.
5. Otherwise its `status`.

Verifiers use effective status only. The contract exposes it, and the `core` library recomputes it from raw fields as a cross-check.

### 7.4 Functions

```solidity
function registerIssuer(bytes32 metadataHash, string calldata metadataURI) external returns (uint64 issuerId);
function setIssuerMetadata(uint64 issuerId, bytes32 metadataHash, string calldata metadataURI) external;
function transferIssuerAdmin(uint64 issuerId, address newAdmin) external;
function acceptIssuerAdmin(uint64 issuerId) external;
function setSigner(uint64 issuerId, address signer, uint40 validFrom, uint40 validUntil) external;
function invalidateSigner(uint64 issuerId, address signer, uint40 invalidFrom) external;
function record(uint64 issuerId, RecordInput calldata input) external;
function recordBatch(uint64 issuerId, RecordInput[] calldata inputs) external;
function revoke(uint64 issuerId, bytes32 recordHash, uint8 reasonCode, bytes32 reasonHash) external;

function getIssuer(uint64 issuerId) external view returns (Issuer memory);
function getSigner(uint64 issuerId, address signer) external view returns (Signer memory);
function getRecord(uint64 issuerId, bytes32 recordHash) external view
    returns (Record memory rec, StatusChange memory change, Reattest memory reattest, Effective effective);
function recordHashByFile(uint64 issuerId, bytes32 fileHash) external view returns (bytes32);
function batchRecordCount(uint64 issuerId, bytes32 batchRef) external view returns (uint256);
function batchRecords(uint64 issuerId, bytes32 batchRef, uint256 offset, uint256 limit) external view returns (bytes32[] memory);
function batchIssuerCount(bytes32 batchRef) external view returns (uint256);
function batchIssuers(bytes32 batchRef, uint256 offset, uint256 limit) external view returns (uint64[] memory);
function issuerCount() external view returns (uint64);
function VERSION() external pure returns (uint32);
```

| Function                                        | Caller                                | Rules                                                                                                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registerIssuer`                                | Anyone                                | Caller becomes admin                                                                                                                                                                                                                                    |
| `setIssuerMetadata`                             | Admin                                 |                                                                                                                                                                                                                                                         |
| `transferIssuerAdmin`, then `acceptIssuerAdmin` | Admin, then the new admin             | Two steps, so control cannot be sent to a wrong address. The zero address cancels a pending transfer.                                                                                                                                                   |
| `setSigner`                                     | Admin                                 | New signer: `validFrom = 0` means now, and a nonzero value must not be in the past. Existing signer: only `validUntil` changes, and `validFrom` MUST be passed as 0. `validUntil` is 0 or later than `validFrom`. Reverts if the signer is invalidated. |
| `invalidateSigner`                              | Admin                                 | The signer must be known. `invalidFrom` is not in the future and not before `validFrom`. If already invalidated, it may only move earlier.                                                                                                              |
| `record`                                        | A signer that may write now           | See below                                                                                                                                                                                                                                               |
| `recordBatch`                                   | Same                                  | Applies `record` to each input in order; all or nothing                                                                                                                                                                                                 |
| `revoke`                                        | Admin, or a signer that may write now | The record exists, is not void, is an `Intake`, `Coa`, or `Statement`, and its effective status is `Active`. `reasonCode ≠ 0`. Repeating a revocation with the same code and hash does nothing.                                                         |

**`record` rules.** Applied in this order; the first that fails decides the error.

1. `kind` is one of the five real kinds and `recordHash ≠ 0`.
2. **Shape by kind.** `Intake` and `Statement`: `fileHash = 0` and `supersedes = 0`. `Coa`: `fileHash ≠ 0`. `EvidenceRoot` and `Seal`: `batchRef`, `fileHash`, `supersedes`, and `purpose` all zero.
3. **Existing record.** If a record already exists under this hash:
   - with a different `kind`, `purpose`, `batchRef`, `fileHash`, or `supersedes`: revert with `AlreadyRecorded`;
   - identical and not void: do nothing and stop;
   - identical and void: re-attest it. Store `Reattest { signer: caller, at: now }`, apply rule 5 if `supersedes ≠ 0`, emit `Reattested`, and stop.
4. **File uniqueness** (`Coa` only). If `fileIndex` already points at another record for this `fileHash`, revert with `FileAlreadyRecorded` unless that record is void, has effective status `Revoked`, or is the one named in `supersedes`. Then point the index at this record.
5. **Supersession.** If `supersedes ≠ 0`, the target must exist under the same issuer, be a `Coa`, differ from this record, and have effective status `Active`; otherwise revert with `InvalidSupersedes`. The target's `status` becomes `Superseded`, with StatusChange `{ ref: recordHash, at: now, by: caller, reasonCode: 0 }`.
6. Store the record with `status = Active`, `recordedAt = block.timestamp`, `signer = caller`.
7. **Indexes.** If `batchRef ≠ 0`: add the issuer to `batchIssuers[batchRef]` if this is its first record under that reference, and append `recordHash` to `batchIndex`.
8. Emit `Recorded`.

Because records are never overwritten or removed, every index entry stays true forever. A reader of `batchIndex` receives void records too and MUST report them as void, not drop them. A reader of `fileIndex` that lands on a void record follows that record's `supersedes` back, as 6.7 describes.

A record whose hash was taken by a void record with different fields cannot be recorded under that hash. The service gives it a new nonce, which gives it a new hash, and records that; this is a recovery step and is written to the audit log.

**Events.**

```solidity
event IssuerRegistered(uint64 indexed issuerId, address indexed admin, bytes32 metadataHash, string metadataURI);
event IssuerMetadataUpdated(uint64 indexed issuerId, bytes32 metadataHash, string metadataURI);
event IssuerAdminTransferStarted(uint64 indexed issuerId, address indexed newAdmin);
event IssuerAdminTransferred(uint64 indexed issuerId, address indexed previousAdmin, address indexed newAdmin);
event SignerSet(uint64 indexed issuerId, address indexed signer, uint40 validFrom, uint40 validUntil);
event SignerInvalidated(uint64 indexed issuerId, address indexed signer, uint40 invalidFrom);
event Recorded(uint64 indexed issuerId, bytes32 indexed recordHash, bytes32 indexed batchRef,
               Kind kind, uint8 purpose, bytes32 fileHash, bytes32 supersedes, address signer);
event Reattested(uint64 indexed issuerId, bytes32 indexed recordHash, address signer);
event Revoked(uint64 indexed issuerId, bytes32 indexed recordHash, uint8 reasonCode, bytes32 reasonHash, address by);
```

Every event's first indexed parameter is the `issuerId`. The seal (8.5) depends on that, and together with block timestamps these events are sufficient to rebuild an issuer's entire state.

Two rules make that rebuild exact (invariant I10):

- **An event is emitted exactly when state changes.** A call that changes nothing, such as recording an identical record that is not void or repeating a revocation with the same code and hash, emits no event. Otherwise a replay would overwrite a time or an address the contract kept.
- **Events carry the stored values after the call, not the arguments.** `SignerSet` carries the resolved `validFrom`, so a new signer authorized with `validFrom = 0` emits the block timestamp, and an existing signer, called with `validFrom = 0`, emits its unchanged `validFrom`. `SignerInvalidated` carries the stored `invalidFrom`.

The side effects of an event are implied by it, not emitted separately: a `Recorded` or `Reattested` event for a record with nonzero `supersedes` also sets the target's status to `Superseded`, with the event's signer and block time; a `Recorded` event of kind `Coa` also points `fileIndex` at the record; one with a nonzero `batchRef` also appends to `batchIndex`.

**Errors.** Custom errors, one per rule: `NotAdmin`, `NotPendingAdmin`, `NotAuthorizedSigner`, `UnknownIssuer`, `UnknownSigner`, `SignerIsInvalidated`, `InvalidWindow`, `InvalidKind`, `InvalidShape`, `ZeroHash`, `AlreadyRecorded`, `FileAlreadyRecorded`, `InvalidSupersedes`, `NotRevocable`, `ZeroReason`.

### 7.5 Invariants

These are the properties the contract tests must establish, by fuzzing and invariant testing as well as by example.

| ID  | Invariant                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| I1  | Once written, a record's `kind`, `purpose`, `batchRef`, `fileHash`, `supersedes`, `recordedAt`, and `signer` never change, and no record is ever removed                             |
| I2  | Every record was created, and every re-attestation made, by an address that could write for that issuer at that block time                                                           |
| I3  | Once a record's effective status is `Superseded` or `Revoked` by an action that is not void, it is never `Active` again unless the acting address is later invalidated for that time |
| I4  | Every record with a nonzero `batchRef`, void or not, appears exactly once in its `batchIndex` list                                                                                   |
| I5  | An issuer appears in `batchIssuers[b]` exactly once if its `batchIndex` list for `b` is non-empty, and not otherwise                                                                 |
| I6  | `fileIndex[i][f]`, when set, points at a record of issuer `i` whose `fileHash` is `f`                                                                                                |
| I7  | Only an issuer's admin changes its admin, metadata, or signers                                                                                                                       |
| I8  | Nothing an issuer does alters another issuer's records, signers, or indexes, other than appending itself to a `batchIssuers` list                                                    |
| I9  | No function is payable and none sends value                                                                                                                                          |
| I10 | The contract's `Effective` status for any record equals the value computed from the issuer's event log by the replay in 8.5                                                          |

### 7.6 Build and deployment

- Solidity compiler pinned to an exact version; optimizer settings and EVM version set explicitly to what the chosen chain supports.
- Gas for a single `record` call, whole transaction, storage cold, measured on 2026-11-10 (`packages/contracts/gas-snapshot.json`): 167,312 for the first intake of a batch (it opens two index lists), against a target of 185,000; 150,795 for a COA on an existing batch (target 165,000); 224,864 for a COA that supersedes another (target 225,000, which it meets with 136 to spare). Also measured: a second intake of a batch 105,743; a COA with no batch reference 100,820; an evidence root 56,077; a revocation 85,275; `recordBatch` of 10 COAs 141,988 a record. The snapshot test fails on any change, and on any of the three targets being exceeded.
- Deployed with CREATE2 through the standard deterministic deployer, so the address can be the same on any chain it is later deployed to.
- Source verified on the chain's block explorer and on Sourcify. The deployment transaction, address, block, compiler settings, and bytecode hash are committed to the repository under `deployments/`.
- Static analysis (Slither) with every finding fixed or justified in writing. An independent review before mainnet is recommended; the contract holds no funds, so what is at risk is the integrity of the record, which is the product.

## 8. The Ethereum seal

### 8.5 The Ethereum seal (normative)

A seal commits to every event the registry emitted for one issuer on the records chain over a range of blocks. It exists so that the issuer's whole history can be proven, and if necessary rebuilt, from Ethereum alone.

**Leaves.** Every log emitted by the registry whose `issuerId` topic is this issuer, in blocks `fromBlock` to `toBlock` inclusive, ordered by block number and then log index. Only finalized blocks are sealed. For each log:

```
leafHash = SHA-256( uint64be(blockNumber) ‖ uint64be(blockTimestamp) ‖ uint32be(logIndex)
                    ‖ uint8(topicCount) ‖ topics… ‖ data )
```

The block timestamp is in the leaf because the events themselves carry no time, and a record's `recordedAt` and whether an action is void both depend on it.

**Root.** The Merkle root of the leaves, built as in 6.4.

**Seal document**, in the 6.1 profile:

```
type       "seal"
v          1
issuer     { chainId, registry, issuerId }    whose logs these are, on the records chain
fromBlock  integer
toBlock    integer
count      integer, number of leaves
root       Hash
prev       Hash, the recordHash of the previous seal document; absent on the first
```

`toBlock` is not before `fromBlock`. In a seal proof, `index` is below `seal.count`, `log.blockNumber` is within the seal's block range, `log.topics` has one to four entries, and `log.data` is lowercase hexadecimal of whole bytes, possibly empty.

A seal document is not a 6.2 record: it has no nonce, because everything in it is derived from public logs. `recordHash = SHA-256(JCS(seal))` is recorded with kind `Seal` in the registry on Ethereum mainnet. The party that records it is the **sealer**.

**Who seals.** By default the lab seals its own logs, under its own issuer on mainnet (a separate `issuerId` there; its metadata lists both registries, 6.5). Any other party may also seal a lab's logs under its own mainnet issuer: a regulator, an auditor, the operator. A verifier's trust configuration lists the sealers it accepts. A lab's own seal protects its records against the records chain being altered or lost. It is not a check on the lab, which could seal a false root; an independent sealer is, and so is anyone who recomputes (below).

**Chain of seals.** A sealer's first seal for an issuer starts at the block in which that issuer was registered on the records chain. Each later seal's `fromBlock` is the previous `toBlock + 1` and its `prev` is the previous seal's hash. A range with no events produces no seal and is absorbed into the next. Two seals from one sealer that are not void and cover overlapping blocks are a conflict, and a verifier that walks the chain MUST report it.

**Schedule.** Daily, shortly after 00:00 UTC, covering blocks finalized since the last seal. The interval is configurable down to hourly.

**Seal proof**, carried in a bundle's `seals` array once the record's block has been sealed:

```
seal      the seal document
log       { blockNumber, blockTimestamp, logIndex, topics: Hash[], data }
index     integer, position of the leaf
path      Hash[], RFC 6962 audit path
anchor    { chainId, registry, issuerId, txHash }     the sealer and its transaction; a hint
```

**Verifying a seal proof** (check `seal.inclusion` in 6.7):

1. `seal.issuer` equals the record's issuer.
2. Recompute `leafHash` from `log`.
3. `log` is this record's `Recorded` event: its first topic is the event's signature constant, its second and third are the `issuerId` and the `recordHash`, its fourth and its decoded data match the record's on-chain fields, and `log.blockTimestamp` equals the record's `recordedAt`.
4. `path` leads from the leaf at `index` to `seal.root`.
5. The hash of the seal document is recorded with kind `Seal`, and is not void, under an accepted sealer on the seal chain. The sealer is the one `anchor` names; a proof whose sealer the trust configuration does not accept is ignored, as if not supplied. By default the accepted sealers are the registries with role `seal` in the issuer's metadata, once that metadata's hash matches the on-chain `metadataHash`.

The result reports `log.blockTimestamp` as when the record was made and the seal's `recordedAt` as when it was sealed.

**Checking that a seal is honest.** While the records chain exists, anyone can fetch the logs and block timestamps for the range, rebuild the root, and compare. The CLI does this (`coa-verify seal`). A regulator, an auditor, or a competitor can run it continuously.

**Published leaf lists.** The service publishes each seal document with its ordered list of logs (9.2). Anyone can mirror them.

**Replay: verifying without the records chain.** Given every seal for an issuer and its leaf lists, each list checked against its seal's root and each seal against the seal chain, a verifier replays the logs in order and rebuilds the issuer's state exactly as the contract would hold it: signers and their validity, every record with its `recordedAt` taken from the block timestamp, status changes, re-attestations, and so the effective status of every record. Verification then proceeds as in 6.7 with the rebuilt state in place of chain reads. This is the exit in 8.7. It requires that the events contain everything the contract stores, which 7.4 guarantees and invariant I10 tests.

## Appendix A. Contract constants (normative)

Computed from the compiled registry (`packages/contracts`, solc 0.8.38, EVM version osaka). A
verifier needs no Keccak-256 implementation: it uses these constants (6.1).

### A.1 Event topics

The first topic of every log, `keccak256` of the event signature. Enums are `uint8` in signatures.

| Event                      | Signature                                                              | Topic                                                              |
| -------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| IssuerRegistered           | `IssuerRegistered(uint64,address,bytes32,string)`                      | `c4fb92daead11d6f97f0278882b9559549a22b51ec87fb457a442c3201eb822e` |
| IssuerMetadataUpdated      | `IssuerMetadataUpdated(uint64,bytes32,string)`                         | `28863a212bba50880b59627e3a41cc57028fef438f77a3f70bc6ae7d6e8c6176` |
| IssuerAdminTransferStarted | `IssuerAdminTransferStarted(uint64,address)`                           | `ff84036d4ffd5ca0dbc98956f77d9cb8fafe26845160901e476495c81b728930` |
| IssuerAdminTransferred     | `IssuerAdminTransferred(uint64,address,address)`                       | `24fee4549a570049dcde5a4fb8ef4e833fd029d9823b65869bcde02671e546e1` |
| SignerSet                  | `SignerSet(uint64,address,uint40,uint40)`                              | `176175f838ef29621f7b3b157eb9e4e747eca2bfe6b8c3cb5cbe74ec34bd0f47` |
| SignerInvalidated          | `SignerInvalidated(uint64,address,uint40)`                             | `2e7f6796a7a694cc81dc07a5a1fe9c7834c25629872daf68593072de8083f4e8` |
| Recorded                   | `Recorded(uint64,bytes32,bytes32,uint8,uint8,bytes32,bytes32,address)` | `900b79f1c853d38cfcdb72113bca33f420f977696713147d534837d557502547` |
| Reattested                 | `Reattested(uint64,bytes32,address)`                                   | `43eb7b9356f2b8219ae5fd3a8f5b98e128983faf7d3f661e591a3143e99b14fa` |
| Revoked                    | `Revoked(uint64,bytes32,uint8,bytes32,address)`                        | `dc86ddfd704c9f7a29f6f4cb56e6e924dc07155f8b6058dc167f434a8f7ba811` |

Indexed parameters follow as topics, in order; the others are ABI-encoded in `data`. The
parameters of each event are listed in 7.4.

### A.2 Read functions

| Function                                       | Selector     |
| ---------------------------------------------- | ------------ |
| `VERSION()`                                    | `0xffa1ad74` |
| `batchIssuerCount(bytes32)`                    | `0x23b8ed72` |
| `batchIssuers(bytes32,uint256,uint256)`        | `0x5c1e6616` |
| `batchRecordCount(uint64,bytes32)`             | `0x03486b2d` |
| `batchRecords(uint64,bytes32,uint256,uint256)` | `0xbb3dc8ff` |
| `getIssuer(uint64)`                            | `0x56cafdcc` |
| `getRecord(uint64,bytes32)`                    | `0x2abb9a56` |
| `getSigner(uint64,address)`                    | `0xe0e84c06` |
| `issuerCount()`                                | `0xb4d7b98b` |
| `recordHashByFile(uint64,bytes32)`             | `0x2133cbfd` |

Calls are `eth_call` with the selector followed by the ABI-encoded arguments, each argument
one 32-byte word (`uint64` and `uint256` big-endian, `bytes32` as is, `address` left-padded).

### A.3 Return layouts

Every value below is static, so the return data is exactly this many 32-byte words, in this
order. Integers and enums are big-endian in the low bytes of their word; an address is the low
20 bytes. `batchRecords` and `batchIssuers` return a dynamic array (offset word, length word,
then one word per element); `getIssuer` returns a tuple containing a string, ABI-encoded as
usual.

**VERSION** returns 1 word:

0. value (uint32)

**batchIssuerCount** returns 1 word:

0. value (uint256)

**batchRecordCount** returns 1 word:

0. value (uint256)

**getRecord** returns 15 words:

0. rec.batchRef (bytes32)
1. rec.fileHash (bytes32)
2. rec.supersedes (bytes32)
3. rec.recordedAt (uint40)
4. rec.signer (address)
5. rec.kind (uint8, enum CoaRegistry.Kind)
6. rec.status (uint8, enum CoaRegistry.Status)
7. rec.purpose (uint8)
8. change.ref (bytes32)
9. change.at (uint40)
10. change.by (address)
11. change.reasonCode (uint8)
12. reattest.signer (address)
13. reattest.at (uint40)
14. effective (uint8, enum CoaRegistry.Effective)

**getSigner** returns 3 words:

0. validFrom (uint40)
1. validUntil (uint40)
2. invalidFrom (uint40)

**issuerCount** returns 1 word:

0. value (uint64)

**recordHashByFile** returns 1 word:

0. value (bytes32)

### A.4 Write functions

| Function                                                              | Selector     |
| --------------------------------------------------------------------- | ------------ |
| `acceptIssuerAdmin(uint64)`                                           | `0x3084e159` |
| `invalidateSigner(uint64,address,uint40)`                             | `0xc9da7f37` |
| `record(uint64,(uint8,uint8,bytes32,bytes32,bytes32,bytes32))`        | `0xf80b069a` |
| `recordBatch(uint64,(uint8,uint8,bytes32,bytes32,bytes32,bytes32)[])` | `0xfec63ccd` |
| `registerIssuer(bytes32,string)`                                      | `0xd97f4557` |
| `revoke(uint64,bytes32,uint8,bytes32)`                                | `0xd0edef86` |
| `setIssuerMetadata(uint64,bytes32,string)`                            | `0x93b17427` |
| `setSigner(uint64,address,uint40,uint40)`                             | `0xa11f4688` |
| `transferIssuerAdmin(uint64,address)`                                 | `0x7b96827e` |

### A.5 Errors

| Error               | Selector     |
| ------------------- | ------------ |
| AlreadyRecorded     | `0x103b4afe` |
| FileAlreadyRecorded | `0xde685fa3` |
| InvalidKind         | `0x2b79ed30` |
| InvalidShape        | `0x5a9168be` |
| InvalidSupersedes   | `0x057ebbd9` |
| InvalidWindow       | `0x392334ed` |
| NotAdmin            | `0x7bfa4b9f` |
| NotAuthorizedSigner | `0x54ac7bfc` |
| NotPendingAdmin     | `0x058d9a1b` |
| NotRevocable        | `0x9414820d` |
| SignerIsInvalidated | `0xcfd05b52` |
| UnknownIssuer       | `0x3264d6ca` |
| UnknownSigner       | `0x5e4b9f75` |
| ZeroHash            | `0xf1ae58d5` |
| ZeroReason          | `0x08e6da2f` |

## Appendix B. Where verifiers find bundles

From the system specification, section 9.2.

**Public endpoints**, under `/public/v1` on the verification host, that is at `<verifyBaseUrl>/public/v1`, so anything holding a verification link can find its bundle on the same host it already trusts for the issuer document (6.5): no authentication, rate-limited, `Access-Control-Allow-Origin: *`. A bundle can contain names as printed on the COA (approvers, samplers), so responses carry `Cache-Control: private` and are reachable only by someone who holds the link, the record hash, or the file.

| Method and path                       | Returns                                                                                       |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /coas/{coaId}`                   | The proof bundle. `404` if unknown, `410` if the lab has unpublished it.                      |
| `GET /coas/{coaId}/file`              | The exact file bytes                                                                          |
| `GET /coas/by-record/{recordHash}`    | The bundle for a record hash. This is how a verifier opens the successor of a superseded COA. |
| `GET /coas/by-file/{sha256}`          | The bundle for a file hash, for someone who holds the file                                    |
| `GET /issuer`                         | The issuer metadata document                                                                  |
| `GET /seals`, `GET /seals/{sealHash}` | Seal documents, and each seal's ordered list of logs, for anyone to mirror                    |
| `GET /config`                         | Chain, registry, `issuerId`, and suggested RPC endpoints, as hints                            |

## Appendix C. Test vectors and schemas

- **Test vectors**: `packages/core/test-vectors/`. Every conforming implementation reproduces
  every vector; its `README.md` says what each proves. The verdict scenarios include the
  registry's event logs, so a verifier can be tested without a chain by replaying them (8.5).
- **JSON Schema** for every document: `packages/core/json-schema/`. JSON Schema cannot express
  the cross-member rules or the canonical JSON profile; the text above is normative.
