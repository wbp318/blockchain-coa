# Verified COA — System Specification

| | |
|---|---|
| Status | Draft 2. Reviewed once by a reader with no context, and its findings applied; the sections rewritten in response (6.7, 7.2 to 7.5, 8.5) have not been reviewed again. The protocol stays open to correction until mainnet launch (see the plan's ground rule 4). |
| Date | 2026-11-09 |
| Companion | [PLAN.md](./PLAN.md), the phased build plan |
| Working name | "Verified COA" (repo `blockchain-coa`); rename freely |

## Decisions already made

| # | Decision | Choice | Made by |
|---|---|---|---|
| D1 | Who issues COAs | Testing labs. A deployment serves one lab at first; data is organization-scoped so the same deployment can serve many (5.1). | Owner |
| D2 | Version 1 scope | Verification layer: ingest finished COAs, anchor them, verify them. Not a LIMS. | Owner |
| D3 | Goals | All four: stop fake or altered COAs, make lab shopping and inflation auditable, consumer trust, regulatory audit trail | Owner |
| D4 | Rules engine | State-agnostic core. Jurisdictions are configuration profiles, not code (9.9). | Owner |
| D5 | Batch history shown to the public | Count and status only, to people who hold a COA for that batch. One consequence to know: the chain also shows anyone how many records each unnamed batch has, without saying which batch (6.3). | Owner |
| D6 | Existing systems | None. Greenfield; no LIMS to integrate with. | Owner |
| D7 | Business model | A product to operate, license, or sell to testing labs and multi-state operators. It must be clean to hand over and must not lock a lab in. | Owner |
| D8 | First market | Texas: the consumable-hemp rules in force, and the 2027 legislative session (2.3). Then, side by side, Missouri for sales and Wisconsin for shaping its 2027 law and rules ([plan](./docs/markets/wisconsin.md)); then Kansas, which has no rule yet, so the opening there is testimony on a 2027 hemp bill (owner, 2026-11-15 and 2026-11-16; research notes: [Kansas](./docs/research/kansas-2027.md), [Wisconsin](./docs/research/wisconsin-2027.md)) | Owner |
| D9 | Blockchain | Base (an Ethereum layer-2) for records, with every record sealed daily into Ethereum mainnet (section 8) | Owner |
| D10 | On-chain design | One small purpose-built registry contract, one on-chain record per intake and per COA, Merkle batches for high-volume evidence | Spec |
| D11 | Document hash | SHA-256 over exact file bytes; canonical JSON (RFC 8785) for structured records | Spec |

"Spec" decisions are recommendations made in this document; the reasoning is given where each appears, and section 15 lists what is still open.

---

## 1. Summary

A cannabis testing lab issues a Certificate of Analysis (COA) for every sample it tests. Today a COA is a PDF. Anyone can edit a PDF, and nobody outside the lab can tell whether the lab ran other tests on the same batch that it did not report.

This system gives every COA the lab issues a public, tamper-evident record:

1. When a sample arrives, the lab commits a fingerprint of the intake record to a public blockchain, before any result exists.
2. When the COA is issued, the lab commits a fingerprint of the exact PDF and of its structured data.
3. Anyone can then check a COA file or scan a QR code and learn, without trusting the lab's servers, that the lab issued it, when, that it is unaltered, whether it has been replaced or withdrawn, and how many times the lab sampled and reported on that batch.
4. Raw instrument data and the system's own audit log are fingerprinted in batches, so an auditor can later prove that the data behind a result existed at the time and has not changed.

Nothing readable goes on the chain: only hashes. A record's hash is salted, and a file's hash tells nothing to someone who does not already hold the file. The verifier and the on-chain contract are open source, so verification keeps working even if the lab's own software does not.

It is built as a product. One deployment can serve one lab or many, and each lab controls its own on-chain identity, so a lab can change vendors and keep its history.

## 2. Background, market, and problem

### 2.1 The problem

**What the evidence shows.** The documented harm in legal cannabis testing is inaccurate results, with potency inflation the best studied:

- Colorado, 2023: 23 retail flower samples measured on average 23.1% below the lowest THC value on their labels ([Schwabe et al., PLOS ONE](https://doi.org/10.1371/journal.pone.0282396)).
- Colorado, 2025: of 277 products, 56.7% of flower was within 15% of its labeled THC, against 96% of concentrates ([Scientific Reports](https://doi.org/10.1038/s41598-025-03854-3)).
- Nevada and Washington, 2021: reported THC values bunch just above the 20% mark, a pattern that honest measurement does not produce ([Journal of Cannabis Research](https://doi.org/10.1186/s42238-021-00064-2)).
- Massachusetts, 2026: a regulator shelf audit found 13 of 63 flower products outside 75–125% of labeled THC ([WWLP](https://www.wwlp.com/news/massachusetts/ma-cannabis-control-commission-finds-13-cannabis-products-innacurate-labeled-thc-potency/amp/)).

Regulators have responded with license revocations, mandated test methods, and shelf testing. California has proposed that a distributor arrange only one lab and one representative sample per batch, with no second sample package or second lab unless the regulator approves in writing because the first lab cannot complete the testing ([DCC-2026-02-R proposed text, §15304 and §15305.1](https://www.cannabis.ca.gov/cannabis-laws/rulemaking/dcc-2026-02-r/proposed-text/), with 4 CCR §15705(g); comment closed 20 July 2026, not adopted as of 19 November 2026), and from 1 January 2027 California retailers must provide a COA on request and let the regulator take products off the shelf for testing ([AB 1965](https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260AB1965), Statutes of 2026, chapter 564, adding Business and Professions Code §26070(l) and (m)).

**What the enforcement record does not show.** The named enforcement cases we found concern inaccurate results, not doctored documents. Altering a PDF is trivial and one lab already markets blockchain COAs against "QR code tampering, visual modifications and data alterations" ([ACS Laboratory, 2023](https://www.acslab.com/acs-news/acs-laboratory-addresses-coa-fraud)), but document forgery is the cheaper problem to solve and the less differentiating one. This spec therefore treats authenticity as the baseline and puts equal weight on making the lab's own conduct auditable.

### 2.2 Existing products

Blockchain COAs are not new, so "it uses a blockchain" is not a differentiator. What is recorded, what can be checked, and by whom, is.

| Product | What is public about how it works |
|---|---|
| Blockticity with ACS Laboratory | Each COA minted as an NFT on Avalanche's C-Chain since 2021; about 37,000 by late 2023 ([Avalanche blog](https://www.avax.network/about/blog/blockticity-mints-275m-in-hemp-and-other-product-certifications-on-avalanche)). ASTM guide D8558 describes this approach. The scope on ASTM's public listing says the certificate is "minted on the blockchain, featuring a screenshot of the summary page", with QR verification ([listing for D8558-24, which shows D8558-25 as the current edition](https://store.astm.org/d8558-24.html)). The full text has not been read. |
| CannaTrack by SmartLedger | Lab data pushed by API to the BSV blockchain, with a QR code for consumers. Formed 2021, piloted with one lab. The sources are the vendor and the chain's promoters ([BSV Association](https://bsv-case-studies.bsvblockchain.org/supply-chain/cannatrack-by-smartledger)). |
| SICPA CERTUS with Ionization Labs | A digitally signed QR code backed by the KSI blockchain, for potency data; announced 2021 ([SICPA](https://www.sicpa.com/index.php/news/chain-custody-blockchain-authentication-certusr)). |
| HealthLOQ with Alkemist Labs | Document fingerprints on a ledger, for botanical and supplement COAs. |
| Metrc Retail ID | Not blockchain. A QR code on each retail unit; scanning shows compliance results and the COA. Live in 21 markets by mid-2025. In New York, every unit a distributor transfers to a dispensary has carried a Retail Item ID since 1 March 2026 ([OCM bulletin 14](https://cannabis.ny.gov/system/files/documents/2026/02/sts-bulletin-14.pdf)). |
| Lab portals (such as SC Labs), Lucid Green | Not blockchain. A QR code opens a page on the operator's site. |

"VeriScan" and "Cal Laboratories", two names from an AI-generated list the owner collected, could not be found in any source. They are not treated as competitors unless confirmed.

Earlier attempts did not last: TruTrace's StrainSecure (a 2019 pilot on a permissioned ledger; the company was delisted in 2025) and several 2017-era token projects. None of them was undone by the cryptography. A product in this space succeeds or fails on whether labs adopt it and regulators care, which is why the plan puts a design-partner lab and the Texas rule ahead of features.

Cannlytics, an open-source project, already identifies COAs by the SHA-256 of the file. That is the fingerprint this system anchors, so the two interoperate at no cost.

### 2.3 Texas

Texas regulates consumable hemp products under 25 TAC Chapter 300, as amended effective 31 March 2026 ([Texas Register](https://www.sos.state.tx.us/texreg/archive/March202026/Adopted%20Rules/25.HEALTH%20SERVICES.html)), re-read against the adopted text on 19 November 2026 with no amendment since. DSHS has said it will amend the chapter to take in the definitions of tetrahydrocannabinols reinstated in the state's controlled substances schedule on 31 July 2026. The rules already ask for what this system does:

| Rule | Requirement |
|---|---|
| §300.301(d)(10) | A COA must carry a "QR code on the COA verifying the authenticity of testing conducted at an accredited laboratory" |
| §300.402(a)(6) | The product label must carry a conspicuously marked URL that links to a webpage where the COA is found in three or fewer steps. DSHS's response to comments on the rule adds that a QR code may be added, but the URL is required |
| §300.101(2), §300.302(b)(1) | Testing by a laboratory accredited to ISO/IEC 17025 "or a comparable or successor standard" |
| §300.303(c) | The laboratory must be independent of the license holder: no ownership interest, or 10 percent or less in a publicly traded laboratory |
| §300.301(d) | The COA contains at least: the lab's name, address, and contact information; the hemp cultivator's, processor's, or manufacturer's name and address; sampler identification; sample identifying information, including matrix type; the lot identification number; the sample received date and the dates of analyses; units of measure; analytical methods and instrumentation with LOD and LOQ; an expiration date; the QR code; measurement uncertainty; and the results of all requested analyses, including the percentage of delta-9 THC, total delta-9 THC, and total THC per container |
| §300.301(e) | Forging, falsifying, or altering the results of a laboratory test is a violation. The adopted rule dropped the words "with the intent to deceive" |
| §300.101(45) | Total delta-9 THC = (0.877 × THCA) + delta-9 THC |
| §300.301(f) | Expired COAs are not valid |
| §300.203(c), §300.303(f) | Records, and test results, kept three years. These are duties of the manufacturer, processor, and retailer; the chapter sets none for the laboratory |

The rule does not say how a QR code verifies authenticity; its definition (§300.101(34)) says only that a QR code stores information or directs a user to product information, including the accredited laboratory's COA. A QR code that opens a web page satisfies it today. A QR code whose target anyone can check against a public ledger is the strongest available reading of the requirement, and it is this system's way into Texas.

Context, as reported in the week after the 3 November 2026 election and to be confirmed before it is relied on: Democrats won the statewide executive offices and the Texas House, Republicans kept the Senate, the Legislature convenes 12 January 2027, and adult-use legalization bills were among the first filed (confirmed by the bill texts: HB 362 and HB 369, each cited as the "Texas Regulation of Cannabis Act", and SB 237, which adds the same chapter without that title; each would have the Texas Department of Licensing and Regulation license testing labs and set testing, packaging and labelling, and tracking standards by rule, due by 1 July 2028; none mentions certificates of analysis or QR codes; see [docs/research/texas-2027-bills.md](./docs/research/texas-2027-bills.md)) ([Houston Public Media](https://www.houstonpublicmedia.org/articles/news/politics/2026/11/09/566649/texas-democrats-set-sights-on-2027-legislative-session-as-bill-filing-begins/)). Separately, the federal definition of hemp narrows, in part from 12 November 2026 and in full from 11 December 2026: the limit counts total THC, including THCA, and a final product may hold no more than 0.4 milligrams per container ([Public Law 119-37](https://www.govinfo.gov/content/pkg/PLAW-119publ37/html/PLAW-119publ37.htm), division B, §781, as delayed by [Public Law 119-103](https://www.govinfo.gov/content/pkg/PLAW-119publ103/html/PLAW-119publ103.htm), division B, §2019; [Foley Hoag](https://foleyhoag.com/news-and-insights/blogs/cannabis-and-the-law/2026/september/a-temporary-reprieve-for-hemp-thc-products%E2%80%A6-but-what-now/)). That removes most intoxicating hemp products from the federal carve-out and makes a state framework the live question. The 11 December date is also when the stopgap law that set it expires, so it may move again. A testing regime that officials can check without taking the industry's word is a concrete thing to bring to that debate. Section 14 describes the state-level mode that follows from it.

### 2.4 The gap this system fills

| Question | Blockchain COA products, as publicly described | This system |
|---|---|---|
| Can a third party verify without the vendor's site? | Not shown; verification runs through the vendor | Yes. Open contract, open verifier, published format. |
| Does anything readable go on-chain? | Blockticity: a screenshot and metadata | No. Hashes only. |
| Is the sample committed before results exist? | Not described | Yes: intake commitment |
| Can a COA holder see how often the batch was tested? | Not described | Yes: batch history |
| Can raw data be shown unaltered after the fact? | Not described | Yes: evidence batches |
| Can a lab change vendors and keep its history? | Not described | Yes. The lab controls its on-chain identity. |
| Token or NFT | NFT per COA (Blockticity) | None |

The middle column reflects only what those vendors publish. Their internals are mostly undisclosed, so these are claims to re-check before they are used in sales material.

The system complements Metrc Retail ID rather than competing with it: a COA downloaded from any source can be checked against the lab's on-chain record.

## 3. Goals, non-goals, and what the system proves

### 3.1 Goals

| ID | Goal | Met by |
|---|---|---|
| G1 | A forged or altered COA is detected by anyone, with no account and no trust in the lab's servers | File and record hashes on-chain; open verifier (6.7) |
| G2 | The lab's handling of a batch is auditable: every sample committed at intake, every report committed at issue, nothing silently dropped or replaced | Intake commitments, batch history, supersession on-chain (6.3, 7) |
| G3 | A consumer or buyer gets a clear answer in seconds from a phone | Public verifier (9.4) |
| G4 | A regulator or auditor can independently establish what existed when | On-chain timestamps, evidence batches, audit package (6.4, 9.5) |
| G5 | Verification outlives the vendor and the lab's software | Open protocol, open-source verifier and contract, no dependence on the lab's servers for the file-check path |
| G6 | The lab's staff never handle cryptocurrency in daily work | Server-side signing key, tiny pre-funded gas balance (10.2) |

### 3.2 Non-goals for version 1

- A LIMS: sample workflows, instrument integration, QC review, or COA generation. The system ingests a finished PDF.
- State-specific pass/fail rule checking. The record carries the lab's own determinations.
- Tokens, NFTs, payments, or any on-chain value.
- Self-service sign-up, billing, and plan management for many labs. Organizations are created by the operator.
- Cross-lab detection of lab shopping. One lab cannot see another's tests. The registry and the batch reference are designed so that a state or a group of labs can turn this on later (section 14).
- Brand-side features for producers and multi-state operators (section 14).

### 3.3 What a successful verification proves, and what it does not

The verifier must state these limits in plain words wherever it shows a result.

| A verified COA proves | It does not prove |
|---|---|
| The lab's authorized key recorded this exact file and data | That the measurements are accurate |
| It existed no later than the recorded block time | That the product in your hand came from the tested batch |
| It has not been altered since | That the sample was representative of the batch |
| It is current, superseded, or revoked, as of now | That the lab tested everything it received (only what it committed) |
| How many intakes and COAs the lab recorded for the batch | Anything about tests done at other labs |

## 4. Users and core scenarios

| Actor | What they do |
|---|---|
| Sample receiver | Records each sample at intake |
| Publisher | Uploads the finished COA PDF and its data, links it to an intake |
| Approver (lab director or QA) | Approves publication; authorizes supersession or revocation |
| Admin | Manages users, API keys, lab profile, signer status |
| Operator | Runs the deployment: creates organizations, monitors anchoring. May be the lab itself or a vendor serving several labs. |
| Client (producer or distributor) | Receives the COA, the verification link and QR artwork |
| Verifier (consumer, retail buyer, distributor) | Scans a QR code or drops in a COA file |
| Auditor or regulator | Verifies records independently with the CLI; receives audit packages |

**S1. Intake.** A sample arrives. The receiver enters it. Within minutes an intake commitment is on-chain. The sample has no results yet.

**S2. Publish.** The COA is final. The publisher uploads the PDF, selects the intake, and enters or imports the key data. The approver approves. The system hashes, records on-chain, and produces a verification link, QR artwork, and a proof bundle.

**S3. Scan.** A shopper scans the QR code on a package. Their phone shows: authentic, issued by which lab and when, current status, the batch identifiers to compare with the label, the headline results, and "this lab recorded 2 samples and 2 COAs for this batch."

**S4. File check.** A retail buyer downloads a COA from Metrc, a marketplace, or email, and drops it into the verifier. The file is hashed in the browser and looked up on-chain. It matches, or it does not.

**S5. Correction.** The lab finds an error. With whatever regulator approval its state requires, it issues a corrected COA that names the one it replaces. The old COA now verifies as "superseded" and points to the new one.

**S6. Withdrawal.** A COA is revoked with a reason. It verifies as "revoked" from then on.

**S7. Audit.** An auditor receives a package for a sample: the records, the raw-data manifests, the proofs. They run one command and get a per-check report tied to on-chain timestamps, then hash the lab's raw data files themselves and compare.

**S8. Key compromise.** The signing key is misused. The admin invalidates it from a chosen time. Everything that key did from that time on stops verifying and stays visible as void. A current key re-attests the genuine items, which keep their original times.

## 5. System overview

```mermaid
flowchart TB
  subgraph LAB["Lab, private"]
    console["Lab console, web<br/>intake · publish · approve · supersede"]
    agent["Lab agent, optional<br/>watch folder · instrument-data hashing"]
  end
  subgraph SERVICE["Service"]
    api["API service<br/>auth · records · files · public read endpoints"]
    pg[("Postgres<br/>records · outbox · audit log")]
    obj[("Object store<br/>PDFs · JSON · bundles")]
    worker["Anchor worker<br/>outbox to transactions · confirmations · daily seal"]
    key["Signing key<br/>cloud key service"]
  end
  subgraph CHAINS["Public chains: hashes only"]
    reg["CoaRegistry on the records chain"]
    seal["CoaRegistry on Ethereum<br/>seals, 8.5"]
  end
  subgraph PUBLIC["Public"]
    verifier["Public verifier<br/>static web app · QR landing<br/>file drop · batch history"]
    cli["CLI verifier<br/>auditors, scripts"]
  end
  console -->|HTTPS| api
  agent -->|"HTTPS, hashes only<br/>for instrument data"| api
  api --> pg
  api --> obj
  worker -->|"reads the outbox"| pg
  worker -->|"signs with"| key
  key -->|"record transactions"| reg
  key -->|"seal transactions"| seal
  verifier -->|"JSON and PDF"| api
  verifier -->|"reads from 2+ RPCs"| reg
  verifier -->|"reads seals"| seal
  cli -->|reads| reg
  cli -->|reads| seal
```

**Components**

| Component | Role | Trust position |
|---|---|---|
| `core` library | Canonical JSON, hashing, schemas, batch reference, Merkle trees, proof bundles, the verification algorithm. Runs in browsers and Node. | Open source. The reference implementation of section 6. |
| `CoaRegistry` contract | The public record: issuers, signers, record hashes, status, batch index | Open source, immutable, no owner |
| API service | Authenticated lab operations; unauthenticated read endpoints for bundles and files | Untrusted by verifiers |
| Anchor worker | Turns queued records into transactions, tracks confirmation | Holds permission to use the signing key |
| Lab console | Staff user interface | Private |
| Public verifier | Static site; all checks run in the visitor's browser | Open source; untrusted data in, chain is the authority |
| CLI | Same checks from a terminal, plus audit-package verification | Open source |
| Lab agent | Optional. Uploads finished COA PDFs from a folder as drafts; hashes instrument data in place | For instrument data, sends hashes only |

**The trust boundary that matters.** A verifier trusts three things: SHA-256, the chain's consensus, and the binding between the lab and its on-chain issuer identity (6.5). It does not trust the API service, the database, or the object store. Everything they return is checked against the chain.

**Issuance never waits on the chain.** Regulators set deadlines for delivering a COA (California: upload to track-and-trace and email the regulator within one business day of completing analyses, [4 CCR §15726(c)](https://www.law.cornell.edu/regulations/california/4-CCR-15726)). Anchoring is asynchronous. If the chain or the signing service is unavailable, the COA is still issued and is recorded when service returns; the verifier shows "recording pending" in the meantime.

### 5.1 Organizations and deployment

The owner intends to operate the system, license it, or sell it (D7). Three rules follow.

**Everything belongs to an organization.** An organization is one lab: one on-chain issuer, one signing key, one VRF key, one verification domain, its own users, API keys, files, and settings. Every table carries an organization identifier and every query is scoped by it, from the first migration. Version 1 ships the user interface for working inside one organization; the operator creates organizations with a command-line tool.

| Deployment | Organizations | Run by |
|---|---|---|
| Single lab | One | The lab, or a vendor on its behalf |
| Hosted for several labs | Many, isolated | A vendor |
| Sold or licensed | Whatever the buyer needs | The buyer |

**The lab owns its identity; the operator only borrows a signing key.** Each lab's issuer is controlled by an admin address the lab holds (10.2). The operator's service uses a signing key that the lab's admin has authorized and can de-authorize at any time. A lab that leaves keeps its `issuerId`, its history, and every COA it ever issued remains verifiable; it authorizes a new signer and carries on. An operator can never forge a lab's past and cannot hold a lab hostage. This is a selling point and it must stay true in every feature.

**The codebase is an asset that has to transfer cleanly.** No secrets in the repository, every third-party dependency under a license compatible with commercial use and recorded, infrastructure defined in code, and runbooks sufficient for a new team to operate it (section 13). The open-source parts (protocol library, contract, chain client, CLI, verifier, and the Python verifier) are separated from the commercial parts (API, worker, console, agent, database schema) at the package boundary (section 12), so the owner can publish the first without publishing the second.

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

| Name | Format |
|---|---|
| `Hash` | `^[0-9a-f]{64}$` |
| `Address` | `^0x[0-9a-f]{40}$` (lowercase, no checksum casing) |
| `Decimal` | String matching `^-?(0|[1-9][0-9]*)(\.[0-9]+)?$`. Keeps reported significant figures: `"21.50"` and `"21.5"` are different values. |
| `Timestamp` | `YYYY-MM-DDTHH:MM:SSZ`, UTC, seconds precision |
| `Date` | `YYYY-MM-DD` |
| `Id26` | 26 characters of Crockford Base32, uppercase, encoding 128 random bits (the leading character is `0`–`7`). Parsers accept lowercase and map `I`, `L` to `1` and `O` to `0`. |
| `Nonce` | `^[0-9a-f]{32}$`, 128 random bits |
| `Jurisdiction` | ISO 3166-2 code such as `US-CA`, or ISO 3166-1 alpha-2: `^[A-Z]{2}(-[A-Z0-9]{1,3})?$` |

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

**Code lists.** The lists of values below (matrix, panel code, party role, tracking scheme, evidence kind) are closed: a value not in them makes the record fail `record.schema`. They may grow before launch, and a verifier built before a value was added refuses a record that uses it, so a verifier must be as new as the records it reads. The cotton values (`cotton-lint`, `cottonseed`, `hvi`, `ginner`, `warehouse`, `merchant`, `mill`, `pbi`, `bale-record`) were added this way; no existing record, hash, or batch reference changes.

#### 6.2.1 COA record

`R` required, `O` optional. "Required for history" means the batch history feature needs it.

| Member | | Type | Meaning |
|---|---|---|---|
| `coaId` | R | Id26 | Public identifier; appears in the verification link |
| `report.number` | R | string | Report number as printed on the COA |
| `report.revision` | R | integer | 0 for the first issue; previous + 1 for each superseding issue. At least 1 when `report.supersedes` is present. |
| `report.issuedAt` | R | Timestamp | When the lab issued this document |
| `report.purpose` | R | Purpose | See below |
| `report.result` | R | `"pass"` `"fail"` `"none"` | The lab's overall determination; `none` when no pass/fail applies |
| `report.jurisdiction` | O | Jurisdiction | Regulatory regime the report was issued under |
| `report.profile` | O | string | Jurisdiction profile the lab applied (9.9), for example `us-tx-hemp` |
| `report.expiresOn` | O | Date | COA expiration date, where a state requires one (Texas, Florida) |
| `report.language` | O | string | The language of the lab's own text in this record (names, product, reasons), as a BCP 47 tag such as `es` or `en-US`; at most 35 characters. A reader's software marks that text with it (WCAG 3.1.2). Absent: not stated, and the text is shown as the page's own language. |
| `report.approvedBy` | R | array of `{ name, title }` | Authorized signatories as printed |
| `report.supersedes` | O | object | Present on a corrected reissue; see 6.2.4 |
| `lab` | R | `{ name, licenses: [{ jurisdiction, number }], accreditations?: [{ standard, body, certificate }], address? }` | As printed on the COA |
| `parties` | O | array of `{ role, name, license?, address? }` | `role` is `client`, `distributor`, `cultivator`, `manufacturer`, `processor`, `ginner`, `warehouse`, `merchant`, `mill`, or `other` |
| `sample.labSampleId` | R | string | The lab's sample identifier |
| `sample.name` | R | string | Product or sample name |
| `sample.matrix` | R | Matrix | See below |
| `sample.strain` | O | string | |
| `sample.tracking` | Required for history | `{ scheme, jurisdiction, id, samplePackageId? }` | The batch's track-and-trace identifier; see 6.3 |
| `sample.batch` | O | `{ number?, size?: Quantity }` | Producer batch or lot number as printed, and batch size |
| `sample.sampleSize` | O | Quantity | |
| `sample.collectedAt`, `sample.receivedAt` | O | Timestamp | |
| `sample.collectedBy` | O | `"lab"` `"client"` `"third-party"` | Who drew the sample |
| `sample.sampler` | O | `{ name?, id? }`, at least one of the two | Sampler identification, where a state requires it (Texas) |
| `sample.intake` | Required for history | `{ recordHash: Hash }` | The intake record for this sample |
| `sample.photoSha256` | O | array of Hash | |
| `file` | R | `{ name, mediaType: "application/pdf", size: integer, sha256: Hash, sourceSha256?: Hash }` | The distributed COA file. `sourceSha256` is the pre-stamping original when 6.8 stamping is used. |
| `results` | R | Results | At least the panels reported and their status; see 6.2.3 |
| `evidence` | O | array of `{ leaf: Hash, kind, label? }` | Evidence leaves behind this report; see 6.4 |

`Purpose` is one of `compliance`, `rnd`, `retest`, `qa`, `regulatory`, `other`. `retest` means a new sample of a batch already tested, taken under whatever authorization the jurisdiction requires. `regulatory` means ordered by a regulator.

`Matrix` is one of `flower`, `preroll`, `infused-preroll`, `concentrate`, `vape`, `edible`, `beverage`, `tincture`, `topical`, `capsule`, `plant-material`, `cotton-lint`, `cottonseed`, `other`.

`Quantity` is `{ value: Decimal, unit: string }`.

#### 6.2.2 Intake record

| Member | | Type | Meaning |
|---|---|---|---|
| `intakeId` | R | Id26 | |
| `receivedAt` | R | Timestamp | When the lab took custody |
| `purpose` | R | Purpose | Declared at intake, before results |
| `sample.labSampleId` | R | string | |
| `sample.matrix` | R | Matrix | |
| `sample.name` | O | string | |
| `sample.tracking` | Required for history | as in 6.2.1 | |
| `sample.batch`, `sample.sampleSize`, `sample.collectedAt`, `sample.collectedBy` | O | as in 6.2.1 | |
| `sample.containerCount` | O | integer | |
| `sample.condition` | O | `"accepted"` `"accepted-with-deviation"` `"rejected"` | |
| `sample.conditionNotes` | O | string | |
| `sample.photoSha256` | O | array of Hash | |
| `sample.custodyFormSha256` | O | Hash | Chain-of-custody form scan |
| `parties` | O | as in 6.2.1 | |
| `requestedPanels` | O | array of PanelCode | |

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

`PanelCode` is one of `cannabinoids`, `terpenes`, `pesticides`, `heavy-metals`, `microbials`, `mycotoxins`, `residual-solvents`, `moisture`, `water-activity`, `foreign-material`, `hvi`, `other`. `hvi` is the fiber properties of cotton measured by high volume instrument: length, strength, uniformity, micronaire, color, and trash.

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

`authorization` records the regulator's approval where one is required. California permits amending a COA only for minor errors, only after a request emailed to the regulator is approved, and treats any error in reported results as not minor ([4 CCR §15726(h)](https://www.law.cornell.edu/regulations/california/4-CCR-15726)). New York requires a revised COA to mark its changes and name the COA it supersedes ([9 NYCRR §130.23(g)](https://www.law.cornell.edu/regulations/new-york/9-NYCRR-130.23)). The console MUST require `reason` always, and MUST require `authorization` when the lab's configured jurisdiction policy says so.

A retest is not a supersession. A new sample of the same batch gets a new intake and a new COA; the earlier COA stays active as the record of the earlier sample. Both appear in the batch history.

### 6.3 Batch reference

The batch reference links every record about one batch, so that anyone holding one COA can see how many intakes and COAs the lab recorded for it.

**Requirement.** The link must be (a) deterministic, so the lab cannot give two samples of one batch different references and hide one, (b) checkable by anyone holding a COA, and (c) not computable by outsiders, because track-and-trace tags are sequential and a plain hash of the tag would let anyone enumerate a producer's tags and count their tests.

**Construction.** A verifiable random function built from a BLS signature, which is unique for a given key and message.

- Curve and scheme: BLS12-381, public key in G1 (48 bytes compressed), signature in G2 (96 bytes compressed), ciphersuite `BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_` (the IETF "basic" scheme).
- Tracking key: `scheme`, `jurisdiction`, and `id` from `sample.tracking`. `id` is normalized in three steps: apply Unicode NFKC; reject the id if any character outside ASCII remains; then convert `a`–`z` to uppercase and delete every character that is not `A`–`Z`, `0`–`9`, or `|`. The result MUST be non-empty. In the `lot` scheme it MUST contain exactly one `|` with characters on both sides; in every other scheme it MUST contain none. In the `pbi` scheme the result MUST be exactly twelve digits.
- Encodings: `sigma` is the 96-byte compressed G2 point written as 192 lowercase hexadecimal characters; a public key is the 48-byte compressed G1 point written as 96; a key id matches `^[a-z0-9-]{1,32}$`. Points use the compressed serialization that draft-irtf-cfrg-bls-signature specifies for BLS12-381 (the ZCash format): coordinates big-endian; the three most significant bits of the first byte are the compression flag (always 1), the infinity flag, and the sign flag, set when y is the lexicographically larger of y and −y. A G2 x-coordinate x0 + x1·u is written x1 then x0, and y is compared by y1 first, then by y0 when y1 is 0.
- Message: `"coa-batchref-v1" ‖ 0x00 ‖ scheme ‖ 0x00 ‖ jurisdiction ‖ 0x00 ‖ normalizedId`, each part UTF-8.
- Proof: `sigma = BLS.Sign(vrfSecretKey, message)`.
- Reference: `batchRef = SHA-256("coa-batchref-v1:out" ‖ 0x00 ‖ sigma)`.

`scheme` is `metrc`, `biotrack`, `ccrs`, `lot`, `pbi`, or `other`. For `pbi`, `id` is a cotton bale's Permanent Bale Identification number: twelve digits, a five-digit gin code and a seven-digit gin bale number. For `metrc`, `id` is the source package tag of the batch that was sampled, not the sample package's own tag. Where there is no track-and-trace system, `scheme` is `lot` and `id` is the producer's identifier and the producer's lot number joined by `|`. The jurisdiction profile (9.9) fixes which identifier names the producer, a licence or registration number wherever one exists, so that two people entering the same lot arrive at the same key. `|` is not allowed in the id of any other scheme.

**Verifying.** Given a record and a proof `{ authority, keyId, sigma }`: rebuild the message from the record, look up the public key `keyId` in the metadata of the issuer named by `authority` (6.5), check `BLS.Verify(publicKey, message, sigma)`, and recompute `batchRef`. Implementations MUST reject the identity point as a public key or signature and MUST perform subgroup checks. They MUST also reject any encoding of `sigma` or a public key that is not the canonical compressed form, for example a field element written as its value plus the field modulus: `batchRef` is a hash of `sigma`'s bytes, so accepting two encodings of one point would give one batch two references.

**Authority.** `authority` is `{ chainId, registry, issuerId }`: whose VRF key made the proof. A verifier accepts proofs only from authorities in its trust configuration and ignores any other. The default configuration accepts the record's own issuer and nothing else, which is how every version 1 deployment runs. Naming the authority now is what lets a state run one key for all its labs later, so that every lab derives the same reference for a batch (14.1), without changing the format; a verifier configured for that state adds the state's authority to its list.

**What each party can do.**

| Party | Can |
|---|---|
| Lab | Compute `batchRef` for any tracking key |
| Holder of any COA for the batch | Verify the proof, then list every record the lab made for that batch from the chain alone |
| Outsider with only a tag number | Cannot find that batch. Without `sigma` the reference cannot be computed. |
| Anyone reading the chain | See that a set of records shares a reference: how many intakes and COAs some unnamed batch has had, and when. Not which batch it is, nor whose. |

**Fixing a reference at first use.** The service stores `sigma` for each tracking key the first time it is seen and reuses it. This keeps a batch's history intact if the VRF key is later rotated.

**VRF key rotation.** Issuer metadata lists every VRF key with a status of `active`, `retired`, or `lost`. A new tracking key uses the `active` key. A bundle MUST carry a proof under every key that is not `lost`. A verifier fails `batch.proof` if one is missing, so a lab cannot hide history by leaving a proof out, and it takes the union of the histories found under all of them. A bundle also carries the stored proof under a `lost` key when the service has one, which keeps a batch first seen before the loss linked. A key is marked `lost`, with the time, only if its secret is unrecoverable. That is a public metadata change and one of the few events that can split a batch's history, so a verifier warns whenever the issuer has a `lost` key.

**Records with no tracking key.** `batchRef` is zero on-chain. The verifier states that batch history is unavailable for this record.

**What the chain reveals.** Records that share a batch reference are visibly grouped on-chain. Anyone can therefore see, for a lab, how many of its unnamed batches have one record, or two, or five, with their kinds, purposes, and times. In effect that is the lab's retest rate. Nobody can tell which real batch a group is, or whose, without a proof. The owner's choice (D5) governs what is shown about an identified batch, and that still requires holding one of its COAs.

The grouping is the price of a property worth more. Because every record for a batch sits in one public list, a COA holder can be certain the list is complete. A design that hid the grouping, by giving each record its own unlinkable tag in a sequence, was considered and rejected: it would let a lab record a result where no ordinary verifier would find it, by leaving a gap in the sequence, and only an audit would catch that.

**What the reference does not prevent.** A lab can still enter a different identifier for the same batch, leave the tracking key off, or declare a key lost. Each leaves a trace a reader can see: the identifier on the COA does not match the label; the verifier says batch history is unavailable; the lost key is public and warned about. The reference makes concealment visible. It does not make it impossible.

### 6.4 Evidence batches

Evidence leaves commit to data that supports a result without publishing it: instrument raw-data folders, sequence and calibration files, QC worksheets, and checkpoints of the system's audit log.

**Evidence leaf.** A 6.2 record with `type: "evidence"`, so it carries the envelope, plus:

| Member | | Type | Meaning |
|---|---|---|---|
| `kind` | R | `raw-data` `sequence` `calibration` `qc` `worksheet` `audit-log` `document` `bale-record` `other` | |
| `createdAt` | R | Timestamp | When the leaf was made |
| `source` | O | `{ instrument?, host?, software? }` | |
| `labSampleIds` | O | array of string | |
| `manifest` | R | array of `{ path: string, size: integer, sha256: Hash }` | Sorted by `path`; paths use `/` |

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

`contact.email` is an address with no space, one `@`, and a dot after it: `^[^\s@]+@[^\s@]+\.[^\s@]+$`.

Rules on the members: `domain` is a lowercase host name. `verifyBaseUrl` is `https://`, a lowercase host, an optional port, and an optional path, with no user name, query, fragment, or trailing `/`; `http://localhost` and `http://127.0.0.1` are also accepted so that development can run without certificates, and a production verifier MUST refuse them. `lookupUrl` values are `https://`. Each `vrfKeys` id is unique; at most one key is `active`; `lostAt` is present exactly when `status` is `lost`. In each `registries` entry, `toBlock`, when present, is not before `fromBlock`.

`metadataHash` on-chain is the SHA-256 of the document's canonical form (6.1), whatever whitespace it is served with. `metadataURI` says where to fetch it and is only a hint. The document is served from the verification host at `<verifyBaseUrl>/.well-known/coa-issuer.json`, with `Access-Control-Allow-Origin: *`. The API also includes it in every bundle, where a verifier checks it against `metadataHash` and need fetch nothing. In `registries`, `fromBlock` and `toBlock` give the block range on that chain during which the issuer used that registry in that role; `toBlock` is absent while it is current.

**Binding check.** (1) Read the issuer's `metadataHash` from the registry. (2) Fetch the document from the verification host over HTTPS. (3) The hash of its canonical form equals `metadataHash`. (4) Its `registries` lists this chain, registry, and `issuerId`. (5) The host of its `verifyBaseUrl` is the host it was fetched from, and `domain` is that host or a parent of it on a dot boundary.

**What the binding is worth.** It connects a web domain and an on-chain issuer in both directions: a verifier that starts from a link can find the issuer, and one that starts from an issuer can show a domain. It is not two-factor protection. A verifier that resolves the issuer from a domain trusts whoever controls that domain, who could register a new issuer and point the domain at it. A verifier with the issuer pinned trusts whoever holds the issuer's admin key. So:

- The lab's own verifier, the CLI given an explicit issuer, and a regulator's verifier all pin the issuer and do not depend on the domain.
- A neutral verifier that resolves by domain shows the domain and the issuer's registration date prominently, and treats `issuer.binding` as a core check (6.7).
- In state mode the regulator's list of licensed issuers (14.1) is an anchor independent of both the domain and the lab.

**Human-checkable anchors.** The verifier displays the domain, license numbers, and accreditation certificate with links to the regulator's and the accreditation body's public lookups, so a person can confirm the lab is who it claims. The lab SHOULD also print its registry address and `issuerId` on its website and on its COAs.

A verifier run by the lab ships with the lab's issuer pinned. A neutral verifier resolves the issuer from the domain in the verification link and shows that domain prominently.

**Linked registries.** A lab that moves its records to another chain (8.7) has an issuer on each registry, and its records on the old one must keep verifying under the new one, and the other way round. Both sides say so:

- The lab's metadata lists each registry with role `records`. The trusted issuer's admin sets that document, so the trusted side vouches for the other.
- Each registry records, under its own issuer, a **registry link** naming the other: the document `{ type: "registry-link", v: 1, issuer, linked }`, `issuer` the registry it is recorded in and `linked` the other, each an issuer reference as in 6.2 (`chainId`, `registry`, `issuerId`). It is recorded as a record of kind `Statement` whose `recordHash` is the hash of the document's canonical form (6.1), with `batchRef`, `fileHash`, `supersedes`, and `purpose` all zero. Only a signer of that issuer can record it, so the other side vouches too. Nobody needs the document: a verifier computes its hash from the two references.

A registry `X` is **linked** to the trusted issuer `T` when `X`'s registry holds, under `X`'s `issuerId`, the registry link `{ issuer: X, linked: T }` as a record of kind `Statement` whose effective status is `Active`. A link that is void, or that the lab has revoked, links nothing. Both conditions are needed: a lab cannot claim another lab's records by listing its registry, nor push its records onto another lab by recording a link alone.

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
issuerMetadata  the issuer metadata document (6.5)                            always present; checked against the on-chain metadataHash
```

`anchor.recordedAt` is a Timestamp (6.1) and `anchor.txHash` is `0x` followed by 64 lowercase hexadecimal characters.

There is no separate signature in a bundle. The lab's signature on a record is the transaction its authorized signer sent, which the chain has already verified.

Binary values other than digests (`sigma`, `publicKey`, a log's `data`) are written as lowercase hexadecimal with no prefix. EVM transaction hashes and addresses keep their `0x` prefix.

`intake-bundle` has the same shape around an intake record. An `audit-package` is a zip containing bundles, evidence proofs, the issuer metadata document, and a manifest; its layout is defined in 9.5.

### 6.7 Verification algorithm

**Inputs.** One of: a verification link or `coaId`; a file; a bundle, with or without the file. Plus a trust configuration: the issuer on the records chain and on the seal chain (each a `chainId`, registry address, and `issuerId`); two or more independent RPC endpoints per chain, for every chain the lab's registries are on; the batch authorities and sealers to accept, which by default are the issuer itself; and whether the issuer was pinned in advance or resolved from a domain (6.5).

**Chain reads.** A verifier reads from at least two independently operated endpoints. It takes the latest block number from the first, performs every read at that block on both, and the answers MUST agree. If the second endpoint has not reached that block, the verifier waits briefly and retries. Disagreement, or no agreement within the timeout, is an `ERROR` and never a failure of the COA. So is a record whose effective status, as the contract reports it, differs from the one 7.3 gives for its raw fields and its signers' state: the verifier recomputes it for every record it reads.

**Checks.** Each produces `pass`, `fail`, `warn`, or `skip`. Core checks decide the verdict. Extended checks are reported beside it and may finish after the verdict is shown. They run only when the core checks give `VALID`, `VALID_SUPERSEDED`, or `REVOKED`; a chain read that fails during an extended check makes that check `warn` and leaves the verdict alone. A result lists the core checks in the order of their table, leaving out those that do not apply, then the extended checks in the order of theirs.

Core checks:

| ID | Check | Outcome |
|---|---|---|
| `bundle.schema` | The bundle conforms to 6.1 and 6.6, apart from its `record` | Fail if not. Nothing else is checked. |
| `record.schema` | The record conforms to 6.1 and 6.2 | Fail if not. Nothing else is checked. |
| `record.hash` | `SHA-256(JCS(record))` equals the bundle's `recordHash` | Fail on mismatch. Every chain read uses the hash computed here, never the bundle's `recordHash`. |
| `record.id` | `record.coaId` equals the `coaId` in the link | Fail on mismatch. Link mode only. |
| `record.issuer` | `record.issuer` equals the trusted records-chain issuer, or is a registry the issuer's verified metadata lists with role `records` and that is linked to it (6.5). The issuer's verified metadata is the bundle's `issuerMetadata` when it hashes to the trusted issuer's on-chain `metadataHash`, and otherwise the document the binding check fetches, when that check passes. | Fail otherwise. Every chain read for the record, and its status, then uses the registry `record.issuer` names. |
| `file.hash` | SHA-256 of the file equals `record.file.sha256` | Fail on mismatch. Only when a file is present. |
| `chain.exists` | The registry has this `recordHash` under the issuer, with kind `Coa`, and it is not void | Fail if not found, wrong kind, or void |
| `chain.fields` | On-chain `fileHash` equals `record.file.sha256`; on-chain `purpose` is the code for `report.purpose`; on-chain `supersedes` equals `report.supersedes.recordHash`, or is zero when the record has none | Fail on mismatch. Only when `chain.exists` passes. |
| `chain.status` | Effective status (7.3) | Never fails. Yields active, superseded with the successor's `recordHash`, or revoked with the reason code. Only when `chain.exists` passes. |
| `issuer.binding` | The 6.5 binding check | Core only when the issuer was resolved from a domain: it then runs after the chain checks whatever they gave, fails if inconsistent, and is `ERROR` if unreachable. When the issuer was pinned it is the last extended check: warn if unreachable or inconsistent. |

Extended checks:

| ID | Check | Outcome |
|---|---|---|
| `chain.finality` | `recordedAt` is not later than the timestamp of the chain's latest finalized block | Warn if not yet |
| `time.issue` | `recordedAt − issuedAt` is between −5 minutes and the late-recording threshold (default 24 hours) | Warn outside the window |
| `intake.exists` | `sample.intake.recordHash` is on-chain under the issuer with kind `Intake`: on the record's registry, or else on another of the lab's registries (below) | Warn if the record names no intake. Fail if it names one that is not found or is void. Warn if that intake is revoked. |
| `intake.batch` | The intake's on-chain `batchRef` equals the COA's | Fail on mismatch |
| `intake.timing` | The intake's `recordedAt` is earlier than the COA's and, when `sample.receivedAt` is present, no more than the late-intake threshold (default 4 hours) after it | Warn if not. An intake recorded in the same second as its COA, or later, was not committed before the result. |
| `batch.proof` | For every VRF key in the authority's metadata that is not `lost`, the bundle supplies a proof and it verifies (6.3); and the on-chain `batchRef` equals the reference derived from one of the verified proofs. For the record's own issuer, which is the lab whichever of its registries the record is in, the metadata is the bundle's `issuerMetadata` when it hashes to the trusted issuer's on-chain `metadataHash`; otherwise the document the binding check fetched, when that check passes (with a pinned issuer, the verifier runs the binding check at this point). A proof under a `lost` key is used when it verifies and ignored when it does not. | Skip when the record has no tracking key; the on-chain `batchRef` must then be zero, else fail. Fail if no metadata matches the on-chain hash, if a required proof is missing or invalid, or if no proof matches; a tracking id that does not normalize (6.3) has no valid proof. Warn if any key is `lost`. |
| `batch.history` | Read `batchIndex` for each verified reference under the issuer on each of the lab's registries and take the union, each record once, ordered by `recordedAt` (records with the same time in the order read: the record's registry first, then the others in the order the metadata lists them) | Skip when no reference verified. Never fails. Yields every record as `{ recordHash, kind, purpose, recordedAt, status }`, `kind` and `purpose` as their on-chain codes and `status` one of `active`, `superseded`, `revoked`, `void`. Void records are included and marked, with `voidFrom`, the time their signer was invalidated from. |
| `batch.parties` | State mode only, and only when the verifier can fetch a lot authority's list of parties (14.1). The list, `{ type: "lot-parties", v: 1, authority, batchRef, parties }`, is believed only if the authority named in it is one the verifier accepts, it is for a verified `batchRef`, and its hash is recorded under that authority, with kind `Statement` and that `batchRef`, and is `active`. Each history entry from an issuer then carries `party`: true for the authority and the listed parties, false for any other. | Pass if every issuer in the history is a party. Warn, naming them, if any is not. Skip if the authority publishes no list. Fail if the list it serves is not a list for this lot, or is not one it has recorded and not revoked. Never changes the verdict. |
| `issuer.licensed` | State mode only, and only when the verifier is configured with a regulator and can fetch its list of licensed labs (14.1). The list, `{ type: "licensed-labs", v: 1, regulator, seq, labs }`, is believed only if the regulator named in it is one the verifier is configured with and its hash is recorded under that regulator, with kind `Statement`, and is `active`. | Pass if the record's issuer is on the list. Warn if it is not. Skip if the regulator publishes no list, or it could not be fetched. Fail if the list it serves is not its own, or is not one it has recorded and not revoked. Never changes the verdict. It says who is licensed now, not who was when the record was made. |
| `transparency.counted` | COAs only, and only when the verifier can fetch the issuer's transparency report for the COA's month (14.3), and the month is over. The report, `{ type: "transparency-report", v: 1, issuer, period, counts, panels, potency, commitment: { leaves, root } }`, is believed only if it is the issuer's for that month and its hash is recorded under the issuer, with kind `Statement`, and is `active`; the proof is a `transparency-proof` (the COA's leaf, its index, the tree size, and the RFC 6962 audit path) that must lead to the report's root. | Pass if the proof is valid and the leaf's flags are those of the COA's own record. Warn if the report does not count this COA, or counts it as something other than its record says. Skip if no report is published, or the month is not over, or it could not be fetched. Fail if the report or proof served is not the issuer's recorded one. Never changes the verdict. |
| `brand.ack` | COAs only, and only when the verifier is configured with brands and can fetch what they say (14.2). The acknowledgment, `{ type: "brand-ack", v: 1, brand, seq, coa: { issuer, recordHash }, lot, product }`, is believed only if it names a brand the verifier is configured with, this COA and its issuer, and its hash is recorded under that brand, with kind `Statement`, and is `active`. | Pass, with each brand's lot and product, if at least one brand's acknowledgment is believed. Skip if none is published or it could not be fetched. Fail if every acknowledgment served is not a brand's recorded one for this COA. Never changes the verdict. It is the brand's word that the COA is for its lot, not proof about the product in a hand. |
| `results.consistency` | The arithmetic checks below | Warn only |
| `evidence.inclusion` | Each supplied evidence proof verifies to a root recorded under the issuer with kind `EvidenceRoot`, on any of the lab's registries, and its `leafHash` is listed in the record's `evidence` | Fail if a supplied proof is invalid or its leaf is not listed. Warn if a root was recorded after the COA. |
| `seal.inclusion` | Each supplied seal proof verifies (8.5) | Fail if a supplied proof is invalid. Warn if the record is more than 48 hours old and has none. |

**File-only mode.** Look the file's hash up with `recordHashByFile` under the issuer, on each records registry in the trust configuration (by default the trusted issuer's own; a verifier holding the issuer's verified metadata may add the registries it lists with role `records`). A registry other than the trusted issuer's is searched only when it is linked to it (6.5). If the record found is void, follow its `supersedes` to the record before it, at most 8 times, until one is not void. The record reached MUST have kind `Coa` and an on-chain `fileHash` equal to the file's hash; a verifier MUST check both, and the result is `NOT_FOUND` when either differs. Then run `chain.status`. With the record's hash the verifier can fetch its bundle (9.2) and run every other check. A verifier with no issuer configured asks which lab issued the file; in state mode it tries every licensed lab.

**Intake bundles** are verified the same way with kind `Intake`, leaving out the file, supersession, intake, and consistency checks. For an intake, `chain.fields` expects a zero `fileHash` and `supersedes` and the code for its `purpose`, and `time.issue` measures `recordedAt − receivedAt` against the late-intake threshold.

**Consistency checks** (informational; each runs only when the values it needs are present): `totalDelta9Thc` equals `delta9Thc` + 0.877 × `thca`, and `totalCbd` equals `cbd` + 0.877 × `cbda`, within rounding of the reported precision: the difference may be up to half a unit in the last reported place of the total and of the neutral form, plus 0.877 of half a unit in the last place of the acid, all three in one unit; every analyte with a `limit` in its own unit and a numeric value has a `status` consistent with it, a limit being the most allowed; a panel's `status` is `fail` if any of its analytes fails; `report.result` is `fail` if any panel fails. `totalThc` is not checked, because states define it differently (Texas reports delta-9 THC, total delta-9 THC, and total THC as three separate values).

**Verdict.** Decided by the core checks.

| Verdict | Condition | Shown as |
|---|---|---|
| `VALID` | Every core check passes; status active | Authentic and current |
| `VALID_SUPERSEDED` | Every core check passes; status superseded | Authentic, replaced by a newer COA, with a link to it |
| `REVOKED` | Every core check passes; status revoked | Withdrawn by the lab, with the reason |
| `PENDING` | Link mode only: the bundle came from the issuer's own API, has no anchor, and its record is not on-chain at all; none of `record.hash`, `record.id`, `record.issuer`, `file.hash`, and, where it is core, `issuer.binding` failed; and `report.issuedAt` (an intake's `receivedAt`) is at most 24 hours before the verifier's clock and at most 5 minutes after it | Not verified yet: the lab reports this COA is being recorded. Check again in a few minutes. |
| `INVALID` | A core check fails | Does not match the lab's record |
| `NOT_FOUND` | File-only mode, and no record that is not void has this file hash | No record of this file. Byte-for-byte copies only: a re-saved or printed-to-PDF copy will not match. |
| `ERROR` | The chain cannot be read, endpoints disagree, or the issuer's domain is unreachable where that check is core | Could not check; try again |

Precedence: `ERROR`, then `PENDING`, then `INVALID`.

`PENDING` is never an affirmative result and is never shown for a bundle a user supplies as a file; there, a record that is not on-chain is `INVALID`. Without this rule a forged bundle could sit at "recording in progress" indefinitely.

**The lab's registries.** For a record, the registry it is in, then each other registry the issuer's verified metadata lists with role `records` that is the trusted issuer's or linked to it (6.5). A lab that has never moved has one.

**Extended results never change the verdict and are never hidden.** A failed extended check is shown beside the verdict with the weight of a warning banner. In particular, when `batch.proof` fails, the page says the lab did not supply a valid batch proof and the batch's history could not be checked. The lab controls the server that supplies the proof, so its absence is the lab's doing, and a reader should be told.

The result object lists every check with its outcome and the values compared, so a user interface or a script can show its work. It carries the record's `recordHash` (the one computed, or in file-only mode the one found) unless the verdict is `ERROR` or a schema check failed; its `status` when the verdict is `VALID`, `VALID_SUPERSEDED`, or `REVOKED`; and the batch history when `batch.history` ran. `status` is `{ effective, recordedAt }`, with `successor` (its `recordHash`) when superseded and, when revoked, `reasonCode`, `reason` (the code's name in 7.2, left out for a code it does not know), and `notice`: `verified` when the bundle's revocation notice hashes to the on-chain `reasonHash`, `mismatch` when it does not, and `absent` when the bundle carries none.

### 6.8 Verification link and QR code

**Link.** `<verifyBaseUrl>/v/<coaId>`. The `coaId` is 128 random bits, so the link is unguessable and acts as the permission to view the COA.

**QR content.** The same link in uppercase, for example `HTTPS://VERIFY.EXAMPLELAB.COM/V/3N8KQ2T7…`. Uppercase letters, digits, and `:/.` fit QR alphanumeric mode, which gives a smaller, more scannable code on packaging. The verifier host MUST accept `/V/` and `/v/` and normalize the identifier per 6.1. When `verifyBaseUrl` has a path, the QR form uppercases it too, so the host MUST serve that path case-insensitively; if any character of the link falls outside QR alphanumeric mode (`0`–`9`, `A`–`Z`, space, `$%*+-./:`), the QR code carries the link as is. A verifier parsing a link lowercases the scheme and host, keeps the base path, and ignores any query or fragment, which a label printer or marketing tool may add.

**How the link reaches the COA and the package.** Three modes. The jurisdiction profile (9.9) sets the default and the lab can override it.

| Mode | How | When |
|---|---|---|
| As-is | The PDF is hashed exactly as produced. The link and QR artwork are delivered alongside it for the client's packaging. | Always safe. Suits a COA that must be a locked or unmodified file (Florida requires a locked PDF), as does a reserved link; stamping changes the file. |
| Reserved link | The publisher reserves a `coaId` first, and whatever produces the PDF prints its QR code on the COA. | Preferred where the QR code must be on the COA itself (Texas) and the report tool can print one from a supplied link |
| Stamped | The service adds a QR code or a verification page to the PDF, then hashes the result; `file.sourceSha256` keeps the original's hash. | Where the QR code must be on the COA and the report tool cannot print it. A stamped page is part of a regulated document (California requires "Regulatory Compliance Testing" in the upper-right corner of every COA page, with nothing above it, 4 CCR §15726(e)(1)), so the lab's QA must approve the stamped layout. |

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

| Mapping | Key → value |
|---|---|
| `issuers` | `issuerId` → Issuer. Ids are `uint64`, assigned from 1. |
| `signers` | `issuerId`, address → Signer |
| `records` | `issuerId`, `recordHash` → Record |
| `statusChanges` | `issuerId`, `recordHash` → StatusChange |
| `reattests` | `issuerId`, `recordHash` → Reattest |
| `fileIndex` | `issuerId`, `fileHash` → `recordHash` |
| `batchIndex` | `issuerId`, `batchRef` → list of `recordHash` |
| `batchIssuers` | `batchRef` → list of `issuerId` that have recorded under it |

`Seal` is the kind for an Ethereum seal (8.5). `Statement` is a general-purpose kind for any other hash an issuer wants on record. Version 1 uses it for registry links (6.5), when a lab moves its records to another chain; section 14 uses it more (transparency reports, brand acknowledgments, regulator lists), and including it now avoids a second deployment.

`batchIssuers` costs one storage write the first time an issuer uses a batch reference. With per-lab VRF keys each reference has exactly one issuer. In state mode, where labs share a reference, it is what makes a batch's history across labs readable from the chain.

**Purpose codes** (`uint8`): 0 unspecified, 1 compliance, 2 R&D, 3 retest, 4 QA, 5 regulatory, 255 other.

**Revocation reason codes**: 1 issued in error, 2 sample or data invalid, 3 withdrawn at a regulator's direction, 4 duplicate, 5 key-compromise cleanup, 255 other; a verifier's result names them `issued-in-error`, `sample-or-data-invalid`, `regulator-directed`, `duplicate`, `key-compromise-cleanup`, and `other`. `reasonHash` is zero, or the SHA-256 of the canonical form of a revocation notice `{ type: "revocation", v: 1, nonce, issuer, recordHash, reasonCode, reason, date }`, which the bundle of a revoked record carries.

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

| Function | Caller | Rules |
|---|---|---|
| `registerIssuer` | Anyone | Caller becomes admin |
| `setIssuerMetadata` | Admin | |
| `transferIssuerAdmin`, then `acceptIssuerAdmin` | Admin, then the new admin | Two steps, so control cannot be sent to a wrong address. The zero address cancels a pending transfer. |
| `setSigner` | Admin | New signer: `validFrom = 0` means now, and a nonzero value must not be in the past. Existing signer: only `validUntil` changes, and `validFrom` MUST be passed as 0. `validUntil` is 0 or later than `validFrom`. Reverts if the signer is invalidated. |
| `invalidateSigner` | Admin | The signer must be known. `invalidFrom` is not in the future and not before `validFrom`. If already invalidated, it may only move earlier. |
| `record` | A signer that may write now | See below |
| `recordBatch` | Same | Applies `record` to each input in order; all or nothing |
| `revoke` | Admin, or a signer that may write now | The record exists, is not void, is an `Intake`, `Coa`, or `Statement`, and its effective status is `Active`. `reasonCode ≠ 0`. Repeating a revocation with the same code and hash does nothing. |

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

| ID | Invariant |
|---|---|
| I1 | Once written, a record's `kind`, `purpose`, `batchRef`, `fileHash`, `supersedes`, `recordedAt`, and `signer` never change, and no record is ever removed |
| I2 | Every record was created, and every re-attestation made, by an address that could write for that issuer at that block time |
| I3 | Once a record's effective status is `Superseded` or `Revoked` by an action that is not void, it is never `Active` again unless the acting address is later invalidated for that time |
| I4 | Every record with a nonzero `batchRef`, void or not, appears exactly once in its `batchIndex` list |
| I5 | An issuer appears in `batchIssuers[b]` exactly once if its `batchIndex` list for `b` is non-empty, and not otherwise |
| I6 | `fileIndex[i][f]`, when set, points at a record of issuer `i` whose `fileHash` is `f` |
| I7 | Only an issuer's admin changes its admin, metadata, or signers |
| I8 | Nothing an issuer does alters another issuer's records, signers, or indexes, other than appending itself to a `batchIssuers` list |
| I9 | No function is payable and none sends value |
| I10 | The contract's `Effective` status for any record equals the value computed from the issuer's event log by the replay in 8.5 |

### 7.6 Build and deployment

- Solidity compiler pinned to an exact version; optimizer settings and EVM version set explicitly to what the chosen chain supports.
- Gas for a single `record` call, whole transaction, storage cold, measured on 2026-11-10 ([packages/contracts/gas-snapshot.json](packages/contracts/gas-snapshot.json)): 167,312 for the first intake of a batch (it opens two index lists), against a target of 185,000; 150,795 for a COA on an existing batch (target 165,000); 224,864 for a COA that supersedes another (target 225,000, which it meets with 136 to spare). Also measured: a second intake of a batch 105,743; a COA with no batch reference 100,820; an evidence root 56,077; a revocation 85,275; `recordBatch` of 10 COAs 141,988 a record. The snapshot test fails on any change, and on any of the three targets being exceeded.
- Deployed with CREATE2 through the standard deterministic deployer, so the address can be the same on any chain it is later deployed to.
- Source verified on the chain's block explorer and on Sourcify. The deployment transaction, address, block, compiler settings, and bytecode hash are committed to the repository under [deployments/](deployments/).
- Static analysis (Slither) with every finding fixed or justified in writing. An independent review before mainnet is recommended; the contract holds no funds, so what is at risk is the integrity of the record, which is the product.

## 8. Blockchain selection

### 8.1 Decision

Records go on **Base**, an Ethereum layer-2. Once a day, everything the registry logged for an issuer is sealed into **Ethereum mainnet**. The owner chose this on 2026-11-09.

| | Network | Chain id | Used for |
|---|---|---|---|
| Production | Base | 8453 | Every intake, COA, evidence root, and status change |
| Production | Ethereum mainnet | 1 | One seal a day per issuer |
| Test | Base Sepolia | 84532 | As Base |
| Test | Ethereum Sepolia | 11155111 | As mainnet |

The same `CoaRegistry` bytecode is deployed on both chains at the same address (7.6). On mainnet it holds only issuers and seals.

### 8.2 What the chain has to provide

1. Node software under an open-source licence, so anyone can run a node and read everything.
2. Open participation: no permission needed to deploy a contract, send a transaction, or read.
3. A predictable cost well under a cent per record.
4. Good odds of operating through a 7-year retention period, and a way out if it does not.
5. Mainstream tooling: several independent RPC providers, block explorers, and a multi-signature wallet for the admin key.
6. Nothing a lab has to understand about tokens.

### 8.3 Options compared

Facts as read on 2026-11-09. Stage, control, value secured, and activity for the layer-2s are from ETHBEAT, where l2beat.com now redirects ([Base](https://ethbeat.org/scaling/projects/base), [OP Mainnet](https://ethbeat.org/scaling/projects/op-mainnet)).

| | Base | OP Mainnet | Ethereum mainnet | Avalanche C-Chain |
|---|---|---|---|---|
| Kind | Ethereum layer-2 (optimistic rollup, Stage 1) | Ethereum layer-2 (optimistic rollup, Stage 1) | Base layer | Independent chain |
| Licence | MIT ([base/base](https://github.com/base/base)) | MIT ([optimism](https://github.com/ethereum-optimism/optimism)) | Open source, several independent clients | Open source; exact licence not confirmed |
| Who can change the chain's contracts | Coinbase multisig (3 of 6) together with the Base security council (8 of 11); no delay | Optimism Foundation together with its security council; no delay | Nobody | Its validators |
| Value secured | About $13.9B | About $1.45B | n/a | n/a |
| Activity | About 74 operations a second | About 21 operations a second | n/a | About 2.5M transactions a day (Q2 2026) |
| Cost per record | About 0.15 to 0.25 cents. The base fee has sat at its 0.005 gwei floor since March 2026. | Under a tenth of a cent | About 1 to 12 cents at the past year's monthly medians (0.03 to 0.30 gwei); about 65 cents at a bad month's 90th percentile; dollars in a spike | Under a cent (estimate) |
| If the operator refuses a transaction | Force it through Ethereum within 12 hours | Same | No operator | No operator |
| Recent change | Left the Optimism ecosystem in March 2026 for its own stack; three protocol upgrades since May 2026; a chain stall on 25 June 2026 and three further major incidents since | Its council moved tokens out of an exploiter's address on 31 October 2026 through a temporary upgrade | Fees at multi-year lows | Fees cut about 96% during 2025 |

Per-record costs assume this contract's gas use (about 100,000 to 225,000 for an ordinary record, measured; see 7.6) at ETH $2,130. Fee levels are base fees sampled from public RPC endpoints over November 2025 to November 2026 by a research pass on 2026-11-09, which can miss short spikes, cross-checked against the Etherscan gas tracker the same day (0.048 gwei). All cost figures are estimates until the soak test in the plan measures them.

**Ruled out.**

| Option | Reason |
|---|---|
| Arbitrum One | Its node software is under the Business Source License 1.1, which is not an open-source licence. The date it converts to Apache-2.0 was pushed out to 2030 in January 2026. |
| Hedera | Open source (Apache-2.0), with fees fixed in dollars at about $0.0002 to $0.0008 per consensus message, but its consensus nodes are run by an invited council and are "currently permissioned" |
| Solana | Needs the contract rewritten in another language, its attestation service is mid-rewrite, and its consensus was replaced in October 2026 |
| Polygon PoS | Validator entry became permissioned in October 2026 and a 5-of-9 multisig can upgrade it with no delay, for no cost advantage over an Ethereum layer-2 |
| A private or consortium chain | With one operator it proves nothing a signed database would not |
| Bitcoin (OpenTimestamps) | Timestamps only; nowhere to keep status or a batch index. A candidate for a third seal later (14.4). |
| Ethereum Attestation Service on any chain | A general attestation contract. This design needs signer rotation with void windows, lookup by file hash, a batch index, and effective status in one call, which would mean a custom resolver contract plus a dependency. A 400-line purpose-built registry is simpler to audit. |

### 8.4 Why Base, and what it costs in trust

**Why.** It is the most used layer-2 by a wide margin, which is the best available evidence that it will still be running, and still cheap, in seven years. Its software is MIT-licensed and anyone can run a node. Records cost a fraction of a cent and confirm in seconds.

**The cost.** Base is controlled by one company. Three consequences, and how each is contained:

| Concern | Containment |
|---|---|
| The upgrade keys could, in principle, alter recorded history. The councils of OP Mainnet and Arbitrum both used the equivalent power during 2026 to move or freeze a specific address's assets, so this is not hypothetical for chains of this type. | The Ethereum seal (8.5). Once a day's records are sealed into mainnet, any later alteration on Base contradicts Ethereum, and the records stay provable without Base. |
| Coinbase runs the only sequencer and could decline the registry's transactions | Forced inclusion: any transaction can be submitted through Ethereum and must be included within 12 hours. New records can also move to another chain (8.7). Reading cannot be blocked, because anyone can run a node. |
| Base stalls. It had a critical chain stall in June 2026 and three major incidents since. | Issuance never waits on the chain (section 5). Operations queue and are recorded when it returns. |
| Coinbase's prohibited-business list names "Marijuana dispensaries and related businesses", and its Developer Platform terms (June 2026) bar any business on that list from using its tools ([policy](https://www.coinbase.com/legal/prohibited_use)). This governs Coinbase's accounts and services, not transactions on Base. | The system uses no Coinbase service. |

**Rules that follow.** These bind the implementation and the runbooks.

- **R1.** No Coinbase account and no paid Coinbase service: not its paymaster, wallet, or developer platform. Base's public RPC endpoint may be one of several sources for reads, never the only one.
- **R2.** Verification reads from at least two independently operated RPC providers. Each provider's acceptable-use terms are checked for cannabis exclusions before an account is opened.
- **R3.** The seal is mandatory in production. A deployment that has not sealed for 48 hours raises an alert.
- **R4.** A forced-inclusion runbook exists and is rehearsed on the test networks.
- **R5.** Gas is paid from the operator's or lab's own wallet, funded from an exchange or wallet whose terms allow it.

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

**Replay: verifying without the records chain.** Given every seal for an issuer and its leaf lists, each list checked against its seal's root and each seal against the seal chain, a verifier replays the logs in order and rebuilds the issuer's state exactly as the contract would hold it: signers and their validity, every record with its `recordedAt` taken from the block timestamp, status changes, re-attestations, and so the effective status of every record. Verification then proceeds as in 6.7 with the rebuilt state in place of chain reads, the latest finalized block being the last sealed log's, so every sealed record is final. A lab with linked registries (6.5) has seals for each; each registry is replayed from its own seals, and verification reads each from its rebuilt state. This is the exit in 8.7. It requires that the events contain everything the contract stores, which 7.4 guarantees and invariant I10 tests.

### 8.6 Operating details

**Finality.** The worker marks a record `confirmed` when its receipt arrives, which takes seconds, and `finalized` when Base's `finalized` block reaches it, which means its data sits in a finalized Ethereum block, usually within about 20 minutes. The verifier shows a confirmed record as valid with a note that finalization is pending.

**Fees.** EIP-1559 transactions with a configured cap on both chains. When the fee is above the cap, operations wait in the queue, so nobody pays a spike. The mainnet seal waits out spikes the same way, and a day's delay in sealing does not weaken any record already on Base.

**How stable the cost is.** Base's base fee sat at its protocol floor of 0.005 gwei in every sample from March to November 2026, so the per-record cost has been flat. The fees that swing are Ethereum mainnet's, and the design touches mainnet once a day. A lab never sees a gas figure: the operator pre-funds the signer and charges in dollars. No credible public chain is free, because the fee is what prevents spam. For a price fixed in dollars by the chain itself the alternative is Hedera (8.3), at the cost of its permissioned validators.

**Budget.** Estimates at November 2026 fee levels, to be replaced by measured figures.

| Lab volume | Records a day | Base | Mainnet seal | Monthly total |
|---|---|---|---|---|
| 100 samples a day | About 200, plus evidence roots | About $15 | Under $2 | About $15 to $30 |
| 1,000 samples a day | About 2,000, plus evidence roots | About $105 | Under $2 | About $110 to $200 |

**A fee change to watch.** EIP-8037, in last call for Ethereum's next upgrade with no date set, would raise the cost of writing a new storage slot from 20,000 to 97,920 gas. A COA record writes about five new slots, so its gas would roughly triple, and Base usually follows Ethereum's gas schedule. At Base's fee floor that is still under a cent a record, but the gas targets in 7.6 and this budget would need revising, and it is a reason to keep the contract's storage as lean as section 7 has it.

**Funding.** The signing key's address holds a balance on each chain sized to about 90 days of spend, so that top-ups come a few times a year: roughly 0.02 ETH on Base for a lab at 100 samples a day, 0.15 ETH at 1,000 a day, and 0.005 ETH on mainnet for seals. The balance watch (9.3) alerts when 14 days remain on either chain.

**Providers.** Two or more RPC providers per chain from different companies, or one provider plus a self-hosted node. As read on 2026-11-09, the terms of Alchemy, Infura, and QuickNode prohibit only unlawful use and contain no cannabis clause; re-read them before signing up. The verifier's default list contains only endpoints that allow browser requests.

### 8.7 Changing chains later

The contract deploys to any EVM chain at the same address. An issuer's metadata lists every registry it uses, each with a role (`records` or `seal`) and the block range it was in use, and verifiers accept records on every `records` registry linked to the trusted one (6.5). To move:

1. The lab's admin registers the issuer on the new chain.
2. The operator moves the organization: new records go to the new chain from then on, waiting until they can be sent, and the service's key is set up there. The console shows the call that authorizes the service's signer on the new registry, which the admin sends.
3. The service records a registry link on each registry naming the other (6.5).
4. The admin sets metadata listing both registries, the old one with `toBlock`, on the new registry, and on the old one too while it runs, so that a verifier pinned to the old issuer accepts the new records.

Until step 4 is on the chain, a verifier that follows the lab's current details does not accept the old records, so steps 2 to 4 are done together, at a time agreed with the lab. A change to a record on the old registry, a correction or a withdrawal, is made on that registry while it runs: a superseding record must be on the same registry as the one it replaces (7.4). Each registry keeps its own chain of seals (8.5): the new registry's starts at its registration, and the old one's goes on, so changes made there are sealed too. Old records keep verifying on the old chain for as long as it runs, and from their seals after that. The operator's runbook is [docs/runbooks/RB-08-move-to-another-chain.md](./docs/runbooks/RB-08-move-to-another-chain.md).

## 9. Application

### 9.1 Lab console

A web application for the lab's staff.

**Roles.** `receiver` (create intakes), `publisher` (create and submit COAs), `approver` (approve, supersede, revoke), `admin` (users, API keys, settings), `auditor` (read-only, exports). A user may hold several. Sign-in requires a second factor (passkey or TOTP). Approval, supersession, revocation, and any settings change require a fresh second-factor check.

**Passwords and lost second factors.** A user changes their own password with the current one and a fresh second factor; their other sessions end. An administrator, with a fresh second factor, can give another user a new password, shown once, or clear their second factor so that they set one up again at their next sign-in; either ends that user's sessions. Nobody does either to themselves, so an administrator's own needs another administrator. A user's TOTP secret is held in the service's secret store (10.2), and the database keeps only its reference.

**Passkeys.** A passkey is a second factor in place of a TOTP code, set up by a signed-in person (a person with no second factor yet may set up their first at sign-in; anyone else needs a second factor confirmed in the last five minutes) and used wherever a code is, including the fresh check. It is WebAuthn with ES256 (ECDSA on P-256 and SHA-256) only; attestation is not requested and not checked, since a passkey shows that a person holds a key, not which maker built it; and user verification (fingerprint, face, or PIN) is required of every ceremony, so a touch alone is not a second factor. Each ceremony's challenge is 32 random bytes kept on the session for five minutes and used once; the origin must be one the deployment lists, and the relying party id is the console's host. The authenticator's counter must rise (a copy of the passkey does not), unless the authenticator keeps none. The database keeps only the credential id, the public key, and the counter. A user lists, adds, and removes their own passkeys on the console's account page (adding and removing need the fresh check), and may never remove their last second factor, and an administrator's reset of a second factor removes the passkeys too. A wrong passkey counts toward the same five-per-window limit as a wrong code. Passkeys are off until a deployment sets its relying party (`PASSKEYS=1` on the gateway, or `PASSKEY_RP_ID` and `PASSKEY_ORIGINS`); the relying party id cannot change afterwards without every passkey being set up again.

**Session length.** A session ends `sessionHours` (default 12) after sign-in. Five minutes before, the console warns the person and offers one action, "Stay signed in", which asks for a fresh second-factor check and then moves the end to `sessionHours` from now, never past `sessionMaxHours` (default 24) from sign-in; at that limit the console says the session cannot be extended, so the person can save their work and sign in again over the page. A session that has ended cannot be extended. Each extension is in the audit log (`auth.session.extend`). API keys have no session.

**Sign-in limits.** A refusal says the same thing, after the same password-hashing work, whether the organization, the user, or the password was wrong, so neither the answer nor its timing tells which accounts exist. Failed attempts are counted in 15-minute windows: 10 per account (organization and email), 50 per client address, and 5 second-factor codes per user. Past any of them, sign-in answers `429` with `Retry-After` until the window ends, even for the right password or code. Confirming the second factor replaces the session token, so a token seen before it, on a shared machine or in a log, never becomes a signed-in session.

| Area | What it does |
|---|---|
| Dashboard | Records queued, confirmed, finalized; signer gas balance and days remaining; alerts; recent activity |
| Intakes | New intake form; list and search; detail with the record, its on-chain status, and linked COAs; revoke with reason |
| COAs | Reserve a link; upload a PDF (hashed in the browser and again on the server, and the two must match); choose the intake; enter or import data; link the evidence behind the results (6.2 `evidence`), found by lab sample or fingerprint; see profile validation; preview the public page; submit; approve; download QR artwork, the proof bundle, and a print sheet; supersede; revoke |
| Evidence | Evidence batches and leaves; search by sample; a leaf's files, its batch, and the COAs it supports; proof download |
| Audit | Audit log viewer with hash-chain status; audit package export by COA, sample, or date range |
| Settings | Lab profile and the issuer metadata it generates; users and roles; API keys; signer and VRF key status; jurisdiction profile; verification page branding; retention |

**Rules.**

- A COA must name an intake. Publishing without one requires an approver to choose a reason (`legacy`, `intake-not-recorded`, `other`), which is stored in the audit log; the verifier will show that the COA has no intake commitment.
- Evidence linked to a COA must be the lab's own leaves, each of the kind the link states and linked once; anything else is an error. A leaf whose batch is not yet on-chain is a warning: if the COA were recorded first, verifiers would warn that the evidence was recorded after it (6.7 `evidence.inclusion`).
- A record with no tracking key (6.3): the console says, on the intake form, on the intake, and as a warning on the draft, that readers will see the batch history is unavailable, so they cannot tell how many samples and COAs the lab recorded for the batch. Where the profile requires a key, its error says so instead.
- A draft can be edited. An approved record is frozen: its JSON, nonce, and hash never change. The one exception is the recovery step in 7.4.
- Supersession creates a new draft pre-filled from the old record. `reason` is always required; `authorization` is required when the profile says so.
- Stamped mode (6.8) offers a verification page at the end of the PDF, or the QR code in the bottom-right corner of the first page, which the lab's QA checks before approval since it lands on the COA itself. It refuses a locked (encrypted) PDF, which stamping would unlock, and a digitally signed one, whose signature any change breaks, and says what to do instead: publish the file as it is with the QR code delivered alongside, or reserve the link and have the report tool print the code.
- The console never holds the issuer admin key. For actions that need it (authorizing or invalidating a signer, changing metadata, transferring admin) the console prepares the transaction and shows it for the admin to execute from their own wallet.

**Accessibility.** WCAG 2.2 AA, as for the verifier (9.4), in English (owner, 2026-11-18). A session ends a fixed time after sign-in; when it ends mid-work, the console asks the user to sign in again over the page, which keeps its unsaved work. The audit and how it is kept are in [docs/accessibility.md](./docs/accessibility.md).

**Automatic publishing.** Off by default. When an organization enables it, an API key with the `coa:publish` scope may approve a COA without a person. This is for a lab whose LIMS already enforces approval. The audit log records the key as the approver.

### 9.2 API

REST over HTTPS, JSON, versioned under `/api/v1`. Errors use `application/problem+json` (RFC 9457). Every write accepts an `Idempotency-Key` header: a repeat of the same request with the same key gets the first answer instead of acting twice. A key belongs to one caller and lasts 24 hours; the same key with a different request is a `422`, and a repeat while the first is still running is a `409`. A `5xx` answer is not kept, so the client can retry. Every request is scoped to one organization by the session or the API key. The API serves an OpenAPI document generated from its route declarations at `/api/v1/openapi.json`.

Every answer carries `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; a JSON answer also carries `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, so it can do nothing if opened as a page; and nothing under `/api/` may be cached (`Cache-Control: no-store`). A request body may be at most 1 MiB, except a COA upload and an evidence leaf, whose manifest may list many files: those may be up to 50 MiB. A larger body is a `413`.

**Authentication.** Staff: session cookie. Machines: `Authorization: Bearer <key>`. Keys are shown once, stored only as a SHA-256 hash, and carry scopes: `intake:write`, `coa:write`, `coa:publish`, `evidence:write`, `read`.

| Method and path | Purpose |
|---|---|
| `POST /intakes` | Create an intake. Returns `intakeId`, `recordHash`, state. |
| `GET /intakes`, `GET /intakes/{intakeId}` | List, read |
| `POST /intakes/{intakeId}/revoke` | Revoke with reason |
| `POST /coas/reserve` | Reserve a `coaId`. Returns the verification link and QR artwork. |
| `POST /coas` | Multipart: the PDF and a JSON draft. Returns the draft with validation findings. |
| `PATCH /coas/{coaId}` | Edit a draft |
| `POST /coas/{coaId}/submit` | Send for approval |
| `POST /coas/{coaId}/approve` | Freeze the record, compute its hash, queue it for recording |
| `POST /coas/{coaId}/supersede` | Start a superseding draft |
| `POST /coas/{coaId}/revoke` | Revoke with reason |
| `GET /coas`, `GET /coas/{coaId}` | List, read |
| `GET /coas/{coaId}/qr.svg`, `qr.png` | QR artwork |
| `GET /coas/{coaId}/evidence/{leafHash}/qr.svg`, `qr.png` | QR artwork for a bale the COA lists: the link `<verifyBaseUrl>/bale/<coaId>/<leafHash>` (6.4, 6.8), as is, for the verifier's page for that bale. `404` if the COA does not list the leaf. |
| `PUT /lot-parties` | As a lot authority, set the list of a lot's parties (14.1): `batchRef` and `parties`. Needs an administrator with a fresh second factor. Records the list's hash as a `Statement` under the reference and revokes the list it replaces. |
| `PUT /licensed-labs` | As a regulator, set the list of licensed labs (14.1): `labs`. Needs an administrator with a fresh second factor. Records the list's hash as a `Statement` under the regulator's own issuer and revokes the list it replaces. The same labs again change nothing. |
| `PUT /brand-acks` | As a brand, acknowledge a COA (14.2): `coa` (its issuer and record hash), `lot`, `product`. Needs an administrator with a fresh second factor. Records the acknowledgment's hash as a `Statement` under the brand's own issuer and revokes the acknowledgment it replaces. The same words again change nothing. |
| `DELETE /brand-acks/{recordHash}` | Withdraw the brand's acknowledgment of a COA: revoke its `Statement`. `404` if none is in force. |
| `GET /brand-acks` | The acknowledgments this organization has made, newest first, each with its state and whether it is on-chain. |
| `POST /transparency/{period}` | As a lab, make the transparency report for a finished month `YYYY-MM` (14.3). Needs an administrator with a fresh second factor. Counts the COAs the chain shows this lab recorded in the month, commits to them, and records the report's hash as a `Statement`, revoking the report it replaces. The same report again changes nothing. `409` while the month is not over, while a COA approved in it is not on the chain yet, or when none was recorded. |
| `GET /transparency` | The reports this organization has made, newest month first, each with its state and whether it is on-chain. |
| `GET /licensed-labs` | The lists this organization has set, newest first, each with its state and whether it is on-chain. |
| `POST /evidence` | Submit an evidence leaf: `kind`, `manifest`, and optionally `createdAt` (at most 5 minutes ahead of the service's clock), `source`, `labSampleIds`. The service adds the envelope. Returns `leafHash` and the leaf. Needs an API key with `evidence:write`; no staff role includes it, since evidence comes from instruments and the lab agent (9.6). Kind `audit-log` is refused (`422`): only the worker's checkpoint (9.3) makes one, so a checkpoint on-chain is always the service's own log. |
| `GET /evidence` | Leaves, newest first, without their manifests: by `labSampleId`, `kind`, or `batch`. Each with its state and batch |
| `GET /evidence-batches` | Batches, newest first: root, size, state, and the transaction and block that recorded the root |
| `GET /evidence/{leafHash}` | The leaf, its state (`waiting`, `batched`, `recorded`, `finalized`), its batch's root, size, and index and where the root was recorded, and the COAs whose draft or record links it |
| `GET /evidence/{leafHash}/proof` | Evidence proof, once its batch is recorded; `409` with the state until then |
| `POST /audit-packages` | Build an audit package (9.5) for one scope: `coaId`, `labSampleId`, or `from` and `to`. Returns the zip. Needs `audit`; the export is in the audit log with what it held |
| `GET /status` | Queue depth, last confirmation, signer balance |
| `/users`, `/api-keys`, `/settings`, `/organization` | Administration |

**Public endpoints**, under `/public/v1` on the verification host, that is at `<verifyBaseUrl>/public/v1`, so anything holding a verification link can find its bundle on the same host it already trusts for the issuer document (6.5): no authentication, rate-limited per client address (behind a reverse proxy, the address it appends to `X-Forwarded-For`, the last entry, since a client can write anything before it), `Access-Control-Allow-Origin: *`. A bundle can contain names as printed on the COA (approvers, samplers), so responses carry `Cache-Control: private` and are reachable only by someone who holds the link, the record hash, or the file.

| Method and path | Returns |
|---|---|
| `GET /coas/{coaId}` | The proof bundle. `404` if unknown, `410` if the lab has unpublished it. |
| `GET /coas/{coaId}/file` | The exact file bytes |
| `GET /coas/by-record/{recordHash}` | The bundle for a record hash. This is how a verifier opens the successor of a superseded COA. |
| `GET /coas/by-file/{sha256}` | The bundle for a file hash, for someone who holds the file |
| `GET /lots/{batchRef}/parties` | The lot authority's current list of a lot's parties (14.1), once the `Statement` that records its hash is on-chain and not revoked: `{ "type": "lot-parties", "v": 1, authority, batchRef, parties }`. `404` if none. |
| `GET /licensed-labs` | The regulator's current list of licensed labs (14.1), once the `Statement` that records its hash is on-chain and not revoked: `{ "type": "licensed-labs", "v": 1, regulator, seq, labs }`. `404` if none. |
| `GET /transparency/{period}` | The lab's current transparency report for a month (14.3), once the `Statement` that records its hash is on-chain and not revoked. `404` if none. |
| `GET /acknowledgments/{recordHash}` | The brand's current acknowledgment of a COA (14.2), once the `Statement` that records its hash is on-chain and not revoked. `404` if none. |
| `GET /transparency/{period}/leaves` | The leaves it commits to: `{ "type": "transparency-leaves", "v": 1, period, leaves }`, each a COA's record hash and outcome flags. |
| `GET /transparency/{period}/proof/{recordHash}` | The proof that a COA is counted: a `transparency-proof`. `404` if the report does not count it. |
| `GET /coas/{coaId}/evidence/{leafHash}` | The evidence proof (6.4) of one leaf the COA lists, as `{ "type": "bale-proof", "v": 1, "coaId", "proof" }`: what a QR on a bale tag leads the verifier to. `404` if the COA does not list that leaf, `409` while the leaf's root is not on-chain. |
| `GET /issuer` | The issuer metadata document |
| `GET /seals`, `GET /seals/{sealHash}` | Seal documents, and each seal's ordered list of logs, for anyone to mirror. One seal is `{ sealHash, seal, anchor, recordedAt, final, logs }`, `logs` in leaf order, which is what replay (8.5) takes. |
| `GET /config` | Chain, registry, `issuerId`, and suggested RPC endpoints, as hints |

**COA states.** `reserved → draft → submitted → approved → recorded`, then possibly `superseded` or `revoked`; `failed` if recording cannot succeed. `recorded` means confirmed on-chain. Between `approved` and `recorded` the public endpoint serves the bundle without an anchor and the verifier shows `PENDING`.

### 9.3 Anchor worker

Turns approved records into on-chain records. It is the only component allowed to use the signing key.

- **Outbox.** Approving a COA, creating an intake, revoking, or closing an evidence batch writes four things in one database transaction: the business change, its audit-log entry, the batch reference lookup or creation where there is a tracking key, and a row in `chain_ops`. The worker reads that table. Nothing is recorded on-chain that is not in the database, and nothing approved is lost.
- **Watching for changes it did not make.** The worker follows the registry's events for its issuers on both chains and alerts on any signer, admin, or metadata change, any revocation, and any re-attestation that the service did not itself request.
- **Confirming the admin's changes.** The console has no chain access, so the worker keeps what the chain says that the console shows: the issuer metadata hash and the service's own signer, each with its block. When the metadata hash set on-chain is that of the document prepared in the console, the worker makes that document the active one and writes an audit entry: the chain is the confirmation, nobody activates it by hand, and the served document never disagrees with the chain for longer than the worker takes to notice.
- **Batching.** Per organization, the worker takes up to 50 queued operations, or whatever is waiting once the oldest is 5 seconds old, and sends one `recordBatch` transaction. A COA never goes in the same transaction as its own intake: the batch ends before it, so the intake lands in an earlier block and passes `intake.timing` (8.5) even when both are entered at once.
- **Pre-check.** Before sending, it reads each record from the chain and drops any already recorded identically. With the contract's idempotence this makes retries safe.
- **One transaction in flight per signer**, under a database lock, with the nonce read from the chain each time.
- **Fees.** EIP-1559 with a cap from configuration. A transaction not mined within the timeout is resent with the same nonce and a higher fee.
- **Failure.** On a revert the worker decodes the custom error, retries the batch one operation at a time to isolate the cause, marks that operation `failed`, and raises an alert. A failed operation never blocks the others.
- **Confirmation.** `submitted → confirmed` when the receipt arrives; `confirmed → finalized` when the block is at or below the chain's finalized block and its hash still matches. If the hash does not match, the operation is re-queued.
- **Evidence batcher.** Every 10 minutes per organization, if leaves are waiting: build the tree, store the batch and each leaf's proof, queue the root. However many leaves wait, one batch takes them all; 10,000 close within 30 seconds (11).
- **Audit-log checkpoint.** Every hour, an evidence leaf of kind `audit-log` commits the head of the organization's audit-log hash chain. Each checkpoint covers the entries from the one after the last checkpoint's to the head, and goes into the batch closed in the same tick. The first comes an hour after the worker first sees the organization. No new entries, no leaf, and the worker's own entries alone do not call for one: each checkpoint leads to a batch, a transaction, and a seal, all logged by the worker, and each would otherwise call for the next, every hour for ever, at the cost of a transaction an hour and an Ethereum seal a day for an idle lab. They are covered by the next checkpoint something else calls for. Only the worker makes `audit-log` leaves; the API refuses them.
- **Ethereum seal.** Daily per organization: read the registry's finalized logs for the issuer since the last seal, build the seal (8.5), record it on mainnet, store the seal and its leaf list, and add a seal proof to each affected bundle.
- **Balance watch.** Alert when the signer's balance covers fewer than 14 days at the trailing 7-day spend.
- **Alerts** are rows in `alerts` (9.7), shown on the console dashboard (9.1) and written to the structured log; delivery to the operator by email or pager is configured per deployment.
- **Monitoring.** Once a minute the worker logs, per organization and chain, the queue (waiting, the oldest one's age, in flight), failures in the last day, the time from approval to the chain over the last hour against the target below, the signer's balance and days left, and how long the oldest unsealed record has waited. It alerts when an hour brings at least 50 intakes and COAs and more than five times the past week's hourly rate (warning: the signing key may be misused, T9), when an operation has waited 15 minutes (warning), when fewer than 95% of the last hour's records reached the chain within 60 seconds (warning), when a record has waited 48 hours for a recorded seal (critical, R3), and when a second RPC endpoint from another provider gives a different hash for the primary's finalized block (critical) or falls 50 blocks behind (warning). Each alert is written to the structured log once, which is how it reaches the operator.
- **Target.** 95% of approvals confirmed within 60 seconds under normal chain conditions.

### 9.4 Public verifier

A static single-page application. Every check in 6.7 runs in the visitor's browser using the `core` library.

**Routes.** `/` (drop a file, a proof bundle saved from a result page with or without its file, or type an id); `/v/{coaId}` and `/V/{COAID}` (QR landing); `/about` (what a result does and does not prove); `/independent` (how to verify without this site); `/bale` (check one bale of a lot: a bale proof file against the certificate that lists it, 6.4); `/journey` (follow a bale across the parties: a file naming each party's host, certificate, and the bale's tag, each checked on that party's host and against the issuer its domain names); `/bale/{coaId}/{leafHash}` (what a QR on a bale tag leads to: the proof is fetched from this host, `GET /coas/{coaId}/evidence/{leafHash}`, and checked at once).

**The result page, top to bottom.**

1. **Verdict banner**, in words and colour and icon: authentic and current; authentic but replaced; withdrawn; recording in progress; does not match; could not check.
2. **Who and when.** Lab name and domain, license and accreditation with lookup links, issue date, the time it was recorded on-chain.
3. **Match it to your product.** Product name, batch or lot number, tracking identifier, with the instruction to compare them to the label. This is the only defence against a genuine COA attached to the wrong product, so it is prominent.
4. **Results.** Panels with pass or fail; headline potency when present; expiry date and whether it has passed.
5. **Batch history.** "This lab recorded N samples and M COAs for this batch", as a timeline of kind, purpose, date, and status. No contents of other records. Void records are shown and marked, with the date their signing key was invalidated. If the batch proof is missing or invalid, this section says so as a warning; it is never silently left out.
6. **The document.** PDF viewer and download.
7. **What this does not prove.** The right-hand column of 3.3, in plain words.
8. **Technical details**, collapsed: every check and its outcome, hashes, registry address, transaction link to a block explorer, the bundle to download, and the command to re-verify with the CLI.

**Requirements.**

- Chain reads go to at least two independent RPC endpoints and must agree. A visitor may add their own (`?rpc=<url>`, repeatable): they are added to every chain's configured endpoints, never put in their place, and all must agree, so a link that names someone else's endpoints can make a check fail but never pass. The Content Security Policy lets the page reach any HTTPS endpoint for this; scripts stay limited to the page's own.
- A dropped file is hashed locally and is never uploaded.
- A dropped bundle is checked against the chain without the lab's server, batch history included, so a reader who saved one can check the COA and its batch while that server is down.
- No cookies, no analytics scripts, no third-party requests other than the lab API, the RPC endpoints, and the issuer's `.well-known` file.
- Works on a three-year-old mid-range phone on a 4G connection: verdict visible within 2.5 seconds at the 75th percentile. The PDF viewer and the BLS code are loaded only when needed.
- WCAG 2.2 AA. English and Spanish at launch.
- Strict Content Security Policy, no inline script, Subresource Integrity on every asset. COA text fields are untrusted input and are rendered as text only. PDFs are rendered with scripting disabled.
- The build is reproducible and its hash is published, so anyone can host an identical mirror.
- Pages carry `noindex` and `Referrer-Policy: no-referrer`.

### 9.5 CLI and audit package

`coa-verify` runs the same `core` checks from a terminal.

| Command | Does |
|---|---|
| `coa-verify <file \| link \| coaId \| bundle.json>` | Verify one COA; prints the verdict and each check |
| `coa-verify audit <package.zip \| directory> [--files <dir>]` | Verify every bundle and evidence proof in an audit package; with `--files`, re-hash local raw data against the evidence manifests |
| `coa-verify issuer <domain>` | Run the 6.5 binding check and print the issuer's registry details |
| `coa-verify seal <domain \| issuer> [--from] [--to]` | Rebuild each seal's root from the records chain's logs and compare it with what is on mainnet |
| `coa-verify replay <seals directory \| URL> [bundle…]` | Rebuild an issuer's state from its seals and leaf lists alone, and verify records against it with no access to the records chain (8.5) |
| `coa-verify report --regulator <chain>:<registry>:<issuer>@<URL> [--since] [--until] [--names] [--html \| --json]` | The regulator's view (14.1): read the regulator's list of licensed labs, believe it only if the regulator recorded it and has not revoked it, read every log each listed lab's registry emitted, and report |
| `coa-verify console --regulator <chain>:<registry>:<issuer>@<URL> [--listen] [--refresh] [--behind-tls]` | The same report as a live, read-only console behind a password (14.1): HTTP Basic against a salted scrypt hash from `COA_CONSOLE_PASSWORD_HASH` (`coa-verify console --make-hash`), five wrong passwords in fifteen minutes lock an address out, loopback unless `--behind-tls`, refreshed from the chain when older than `--refresh` seconds, and a failed refresh shows the last good report under a banner that says so |
| `coa-verify transparency <domain \| base URL> <YYYY-MM>` | Check a lab's transparency report for a month against the chain (14.3): believed only if the lab recorded it, its leaves rebuild the committed root, they are exactly the COAs the chain's logs show the lab recorded that month, and its figures are the leaves' (and the chain's, for purposes and reissues) |
| `coa-verify <…> --brand <chain>:<registry>:<issuer>@<URL>` | Also read what a brand says of the COA (14.2); repeatable |

Flags: `--rpc <url>` (repeatable), `--chain`, `--registry`, `--issuer`, `--json`. Exit codes: 0 `VALID`, 10 `VALID_SUPERSEDED`, 11 `REVOKED`, 12 `PENDING`, 20 `INVALID`, 21 `NOT_FOUND`, 30 `ERROR`, and 2 for a usage error.

With `--chain`, `--registry`, and `--issuer` the issuer is pinned; without them it is resolved from the domain of the link, or of the bundle's `verifyBaseUrl`, through the binding check (6.5). A link or bare `coaId` fetches its bundle from `<verifyBaseUrl>/public/v1/coas/<coaId>`; a bare `coaId` needs `--base-url`. A file is looked up by its hash, and with `--base-url` its bundle is then fetched by record hash and every check runs. Two development-only flags exist and a production verifier never sets them: `--single-rpc` accepts one RPC endpoint, and `--dev` accepts `http://localhost` verification hosts.

**`coa-verify replay`.** The source is the lab's domain or base URL, whose `/public/v1/seals` lists each seal and serves it with its leaf list, or a folder of mirrored seals, each file what `/public/v1/seals/{sealHash}` serves. The sealers trusted are those given with `--sealer`, or else those the lab's metadata on its domain names with role `seal`; a folder alone names no sealer, since anyone can write one. The issuer is pinned with flags, or is the records registry that metadata names. Each seal must hash to its name, be for the issuer, have a leaf list that rebuilds its root, and be recorded, and not void, by a trusted sealer on the seal chain; the accepted seals must link up from the issuer's registration with no gap or overlap. Their logs are replayed into the issuer's state (8.5), and each bundle given is verified against it (6.7). The seal chain is read, for the seals and for seal proofs; the records chain never is, and `--rpc` is refused. A record made since the last seal is not in the replay, so its bundle fails `chain.exists`: the window threat T14 names. Exit codes as for one COA, and 20 when the seals do not check.

**Audit package layout.**

```
manifest.json                 { type: "audit-package", v: 1, createdAt, issuer, files: [{ path, sha256 }] }
issuer.json                   issuer metadata document
coas/<coaId>/bundle.json
coas/<coaId>/<file name>.pdf
intakes/<intakeId>/bundle.json
evidence/<leafHash>.json      evidence proof
audit-log/<from>-<to>.jsonl   audit-log entries, with the evidence proof for the checkpoint that covers them
```

**What a package holds.** For a COA: it, the COAs it corrects and that correct it, their intakes, the evidence they link, and the evidence and intakes of the same lab sample. For a lab sample: its issued COAs, its intakes, and its evidence. For a date range: what was approved, received, or stored in it. Evidence whose batch root is not yet on-chain has no proof to give and is left out; the audit entry counts it. The audit log: the entries about any of these (every entry, for a date range), each run of them carried on to the first hourly checkpoint after it (9.3), with that checkpoint's proof, since an entry is tamper-evident only within the hash chain up to a committed head. Runs that touch are merged; entries no checkpoint covers yet form a run of their own.

**What `coa-verify audit` checks.** The manifest lists every other file with its SHA-256, nothing unlisted is in the package, and it names the issuer being checked. `issuer.json` hashes to the issuer's on-chain `metadataHash`. Each bundle passes 6.7, a COA's evidence proofs supplied to `evidence.inclusion`, and its folder is named for its record. Each evidence proof verifies to a root recorded under the issuer with kind `EvidenceRoot`, whose time is when the leaf's files are proven to have existed. Each `audit-log/<first>-<last>.jsonl` holds exactly those entries, each hash recomputed (9.7) and linked to the one before (the first to 64 zeros when it is entry 1); every checkpoint in the package that falls inside the run agrees with it, and one ends it. A run no checkpoint ends is a warning; anything else that fails makes the package `INVALID`. With `--files`, each raw-data leaf's files are re-hashed in the given folder by their manifest paths, and a file missing, or differing in size or content, is reported at its leaf and path and makes the package `INVALID` (T8). A file in a leaf's run folder that its manifest does not list, other than those the agent ignores (9.6), is reported as not in the evidence: added after the run was fingerprinted, or never notarized. It does not change the verdict; what it means is the auditor's judgement. Exit codes 0 `VALID`, 20 `INVALID`, 30 `ERROR`.

### 9.6 Lab agent

An optional program for a lab workstation or instrument PC. It is the bridge to whatever produces PDFs and raw data, without requiring any particular LIMS.

| Command | Does |
|---|---|
| `coa-agent watch-coas <dir>` | Uploads each new PDF with its same-named JSON sidecar as a draft, then moves it to `processed/` |
| `coa-agent notarize <dir> [--watch] [--kind] [--instrument]` | Walks an instrument data folder, builds a manifest of path, size, and SHA-256, and submits it as an evidence leaf |
| `coa-agent qualify` | The qualification run (13): takes a test sample through intake, a COA, a correction, and a withdrawal on the lab's deployment, checks each on the chain with `coa-verify`'s checks, and writes a dated report |

The API is reached over HTTPS: the key goes with every request, so `coa-agent` refuses a plain `http://` address except to the same computer (`localhost`, `127.0.0.1`, `[::1]`), as in development.

`notarize` never uploads file contents. It waits until a run folder has been unchanged for a settle time (default 10 minutes), keeps a local state file so unchanged data is not re-hashed, and spools submissions to disk when the network is down. It runs on Windows without extra software, since instrument PCs are almost all Windows.

**Runs.** Each entry directly in the folder given to `notarize` is a run: a folder, as most instruments write one per run or sequence, or a single file. Each run is one evidence leaf, its manifest's paths relative to the given folder (`run-42/data.raw`). Links and junctions are not followed, so nothing outside the folder can enter a manifest. Files the operating system writes on its own (`Thumbs.db`, `desktop.ini`, `.DS_Store`, and the `~$` lock files of Office programs) are left out, as are names that are not well-formed Unicode, with a warning. A run is still when nothing in it, folders included, has been modified for the settle time and no file changed while it was being hashed. A run that changes after it was notarized is notarized again as a new leaf; the earlier leaf still proves what the run held. The state file trusts a file's size and modification time, so contents changed behind both keep their old hash there; an auditor's re-hash still finds the change (T8).

**The spool.** Every manifest is written to the spool before it is sent, with an `Idempotency-Key` derived from its content, so a crash, an outage, or a lost answer neither loses it nor sends it twice. A leaf's `createdAt` is when its manifest was built, not when it was sent. A manifest the API refuses moves to the spool's `failed/` folder with the API's answer, and its run is not sent again until it changes.

**COAs.** The sidecar holds what the draft form takes besides the file: `draft` (required), and optionally `intakeId`, `coaId` (a reserved id), and `stamp`; any other field is refused. A pair is uploaded once both have been unchanged for 30 seconds. After an upload both files move to `processed/` beside the API's answer (`<name>.result.json`); a pair the agent or the API refuses moves to `failed/` with the reason (`<name>.error.json`), under one name so the pair stays together. While the API cannot be reached the files stay where they are.

**Running it.** The API key comes from `COA_AGENT_KEY` or a file named by `--key-file`, never from an option, which other users of the computer can see in its process list. `watch-coas` needs a key with `coa:write`, `notarize` one with `evidence:write`. `qualify` uses no key: it signs in as a member of staff with the receiver, publisher, approver, and auditor roles, the password and second-factor codes typed in. State and spool are kept per folder under `%LOCALAPPDATA%\coa-agent` unless `--state-dir` says otherwise. The program ships as one executable made with Node's single executable application support, so an instrument PC needs nothing installed; signing it with the company's certificate is a launch task.

### 9.7 Data model

PostgreSQL. Every table has `org_id`, and row-level security enforces it in addition to application scoping: requests run as a role `app` that sees only the organization named in its transaction, and operator tasks run as the owning role. Migrations are plain SQL in [packages/db/migrations/](packages/db/migrations/), applied the same way to PGlite and PostgreSQL. Users belong to one organization; a person who works for two labs has two accounts.

| Table | Holds |
|---|---|
| `organizations` | Slug, name, chain id, registry, `issuerId`, domain, verification base URL, profile, settings |
| `users`, `memberships`, `sessions`, `api_keys` | Identity; role per organization; hashed keys with scopes |
| `signers` | Address, key reference in the key service, validity, status |
| `vrf_keys` | Key id, public key, secret reference, status |
| `batches` | Tracking scheme, jurisdiction, normalized id, key id, `sigma`, `batchRef`, first seen. Unique per organization and tracking key. |
| `intakes` | `intakeId`, record JSON, `recordHash`, `batchRef`, purpose, received time, state |
| `coas` | `coaId`, state, draft JSON, frozen record JSON, `recordHash`, file hash, file location, intake, superseded COA, approver, times |
| `chain_ops` | Outbox: operation, payload, state, transaction hash, attempts, next attempt, error |
| `chain_txs` | Every transaction the worker signs: signer, nonce, hash, the signed bytes for rebroadcast, fees, state, block, gas used. A resend at the same nonce is a new row. The record of every use of the signing key. |
| `chain_records` | `recordHash`, kind, transaction, block number and hash, recorded time, finalized time, effective status as last read |
| `evidence_leaves`, `evidence_batches` | Leaf JSON and hash, batch, index, proof; batch root, size, state |
| `seals`, `seal_leaves` | Seal document and hash, block range, mainnet transaction; each sealed log with its index |
| `audit_log` | Per-organization sequence, time, actor, action, subject, data, previous hash, hash |
| `idempotency_keys` | Key, request hash, response |
| `alerts` | Kind, severity, message, data, time, acknowledgement. A standing condition (a low balance) is one row, not one a minute. |
| `chain_cursors` | How far the worker has read each organization's registry events on each chain |
| `signer_balances` | The signer's balance per chain as the worker last read it, last week's spend, and when: the console's dashboard shows it, since only the worker reads the chain with the signer's address |

**Audit log.** Append-only, enforced by revoking update and delete on the table. Each entry's hash is `SHA-256(JCS({ seq, at, actor, action, subject, data, prevHash }))`. It records every sign-in, every create, edit, submit, approve, supersede, revoke, export, settings change, and key use, with who and when. The hourly checkpoint (9.3) makes it tamper-evident to an outside party, not only to the lab.

### 9.8 Storage and retention

- Files and bundles go to object storage under `orgs/<orgId>/coas/<coaId>/`, encrypted at rest, with versioning on and, in production, a write-once lock for the retention period: Azure Blob Storage with an immutability policy in the chosen deployment (O4), or S3 with object lock.
- Default retention is 7 years from issue, the longest period found among the states reviewed (California 7, 4 CCR §15037(a); New York 5, 9 NYCRR §130.26(a); Texas 3, 25 TAC §300.203(c); Florida 3, rule 64-4.311(4)), and an organization can only lengthen it.
- A lab may unpublish a COA: the file and bundle stop being served and the public endpoint returns `410`. The on-chain record remains, and it is only a hash.
- Database backups with point-in-time recovery. A restore is rehearsed before launch and the chain is the cross-check: a tool re-reads every `chain_records` row from the registry and reports any difference. Asked to, it repairs what the chain shows: a record that landed after the backup is rebuilt from its event, one the chain does not have is re-queued, an anchor or status follows the chain. A record on the chain that the outbox never had (made after the backup) cannot be rebuilt from the chain, which holds only its hash; it is reported for recovery from storage or the lab. A seal recorded after the backup can be: its logs are on the records chain, so the tool rebuilds its document from them and keeps it only if it has the hash on the seal chain. Otherwise the worker would seal the same blocks again. For a lab that moved (8.7), every records registry it has used is read, each record against its own chain.

### 9.9 Jurisdiction profiles

A profile is configuration that makes the console ask for the right things. It never changes what verifies.

```
id, name, jurisdiction       jurisdiction absent for a profile that applies anywhere
trackingSchemes              which schemes are offered, the default, whether a tracking key is
                             required, and a hint for what to enter as the id
requiredFields               record paths the console insists on
restrictedValues             optional: record paths limited to some of the values the schema
                             allows, for reports of given purposes only if they are named
requiredParty                optional: a party with one of these roles, with or without address
analyteKeys                 optional: for a panel code, the analyte keys it is expected to use,
                             each with a name and, if fixed, its units; others are a warning
analysisDateRequired         whether each tested panel needs analyzedAt
askForMethodDetail           whether to ask for method, LOD or LOQ, and uncertainty with analytes
qrMode                       default from 6.8, and a fallback
expiryRequired               whether report.expiresOn is mandatory, and after the issue date
supersessionAuthorization    "never" | "always" | "when-results-change"
resultCorrectionAllowed      whether reasonCode "result-correction" is offered
minimumRetentionYears
citations                    the rules each setting comes from
notes                        where the profile's reading of the rules is not settled
```

A profile's checks (`validateDraft` in `core`) give errors for what it requires and warnings for what it asks for. A report whose `report.profile` names a different profile is an error. An intake is checked against the tracking settings only (`validateIntakeDraft`), since the others describe what a COA must say; the API refuses an intake that fails them.

Version 1 ships three.

| Profile | Settings |
|---|---|
| `generic` | Tracking optional; minimal required fields; QR mode as-is; no expiry; `supersessionAuthorization: never`; result corrections offered |
| `us-tx-hemp` | Tracking scheme `lot`, with the producer named by its Texas consumable-hemp licence or registration number; requires a `cultivator`, `processor`, or `manufacturer` party with address, sampler, lot number, received and analysis dates, expiry date, and delta-9 THC, total delta-9 THC, and total THC in `summary`; an overall result of pass or fail on a compliance, retest, or regulatory report, since a COA states whether the sample passed or failed (§300.101(10); a research or quality-control report may give none, to be confirmed in legal review); asks for methods with LOD and LOQ and measurement uncertainty when analytes are entered; QR mode reserved link, falling back to stamped; `supersessionAuthorization: never` with result corrections offered, since the rule sets no amendment procedure, though §300.301(e) makes altering test results a violation (to be confirmed in legal review); retention at least 3 years. From 25 TAC §300.101, §300.203, §300.301, and §300.402, re-read 19 November 2026. |
| `cotton-classing` | A profile of practice, not of a rule (no regulator sets what a cotton classing certificate must say). Tracking required, as a `lot` or a `pbi` (a bale's twelve-digit Permanent Bale Identification number); the matrix is `cotton-lint` or `cottonseed`; the sample's receipt date is required; the `hvi` panel's analytes are expected to use the keys `micronaire`, `length`, `strength`, `uniformity`, `color`, `leaf`, `rd`, `plusB`, `trash`, with `length` in `in` or `mm`, `strength` in `g/tex`, and `uniformity` and `rd` in `%` (a warning otherwise); no expiry, authorization, or retention period |

Each further state is a new profile, written from that state's rules with citations.

**What is already known per state.** From the rules reviewed on 2026-11-09, re-read against their official or adopted texts on 2026-11-19 (plan P10.10). Each profile is rebuilt from the current rule text before it ships; this table is the starting point, not the profile.

| State | Track-and-trace | Settings the rules imply | Why it matters commercially |
|---|---|---|---|
| Texas | None for hemp; lot numbers. Adult use (if enacted): TDLR to set tracking by rule | `us-tx-hemp`, above. An adult-use profile waits for TDLR's proposed rules (testing, labelling, tracking are all left to rule in HB 362, HB 369, SB 237) | QR-authenticity rule in force for hemp; adult-use bills filed for 2027, with rulemaking by July 2028 the place to propose verifiable COAs |
| California | Metrc; Retail ID live (optional) | Authorization always required to amend; result corrections not offered (4 CCR §15726(h)). COA to the regulator within one business day (§15726(c)). A set header on every COA page, with nothing above it, so stamping needs QA sign-off (§15726(e)(1)). Retention 7 years (§15037(a)). | Largest market. One-lab-one-sample rule proposed (DCC-2026-02-R, not yet adopted); off-the-shelf testing and COA on request from 1 January 2027 (AB 1965). |
| New York | Metrc; a Retail Item ID on every unit sent to a dispensary since 1 March 2026 (OCM bulletin 14) | The lab's permit id and its accreditation id on the COA (9 NYCRR §130.23(e)(3), (4)). Results to the regulator within 48 hours of the COA's release (§130.23(d)). A revised COA marks its changes and names the one it replaces (§130.23(g)). Retention 5 years (§130.26(a)). | Every retail package must carry a QR code or bar code linked to its COA (9 NYCRR §128.5(b)(9), from 3 December 2025); the file-check path fits directly |
| Massachusetts | Metrc; every COA uploaded (Administrative Order 5, from 16 June 2025) | The SOP for each method, the registration numbers of the staff who oversaw the analysis, subcontracted tests, and any sanitization or remediation before reanalysis shown (Administrative Order 5, under 935 CMR 500.160). The Commission is rewriting its testing regulations, with a final vote expected in April 2027 | Lab enforcement and a 2026 shelf audit have made lab credibility a public issue |
| Michigan | Metrc | No COA field list in the rule in force. Results entered within 3 business days of completing the test (R 420.305(13)). A failed product must pass two consecutive tests on new samples (R 420.306(2)), which is exactly what batch history displays. Proposed rule set 2023-25 LR (second hearing 23 July 2026, not adopted) would require the COA uploaded within 5 days and list what a COA shows | A lab's licenses were revoked in 2025; a state reference laboratory proposed in the same rule set |
| Florida | BioTrack | Rule 64-4.311, in force since 28 May 2026. Locked PDF ((1)), so the file is recorded as the lab locked it: as-is or reserved link, never stamped. COA results expire at most one year from the sample date unless a stability study supports longer ((1)(a)17). Retested or amended COAs carry a bold 14-point statement and a narrative of the changes ((1)(a)18, 20). Retention 3 years ((4)). | Medical only; large vertically integrated operators |
| Oregon | Metrc | A report not for compliance says on its first page that it is for quality control or R&D (OAR 333-064-0110(2)(a)(D)). Amended report within 48 hours of learning of an error ((3)(c)). A pass after reanalysis must be confirmed by a second lab's resampling (OAR 333-007-0450(1)). State-run accreditation (ORELAP, OAR 333-064-0005), so accreditation lookups differ. Proposed amendments (notice of 30 September 2026, not adopted) would mark compliance reports, failed tests, and amended reports on page one from 1 March 2027, and require a letter to the regulator before a report is reissued. | Mature market with detailed lab rules |
| Colorado | Metrc | Not yet reviewed | Shelf-surveillance testing proposed in 2025 |
| Kansas | None; hemp only, lot numbers. No medical or adult-use program; every 2025-26 bill died in committee and none is filed for 2027 | `generic`. No COA, label-link, QR, or testing rule for hemp today; a `us-ks-*` profile waits for a law and its rules ([research note](./docs/research/kansas-2027.md), 2026-11-15) | A Democratic governor-elect but an unchanged Republican Senate supermajority; the federal hemp change of 11 December 2026 forces a hemp bill, and the dead SB 292 already linked labels to COAs by QR code. Missouri next door is a $1.5 billion Metrc market |
| North Carolina | None; hemp only, defined by delta-9 THC. No medical or adult-use program | `generic`. No testing, COA, label, or age rule for hemp today; a profile waits for a law ([research note](./docs/research/north-carolina-2027.md), 2026-11-15) | The Senate's 2025 hemp bill had ISO/IEC 17025 labs, a COA for every batch, seed-to-sale tracking, and a label QR code showing the batch and the analysis; the House refused it. The governor's cannabis council discussed "QR codes linked to certificates of analysis" and reports by 31 December 2026 |
| Wisconsin | None; hemp only, lot numbers. No medical or adult-use program; every 2025-26 bill died on 23 March 2026 and none is filed for 2027 | `generic`. No testing, COA, label, or QR rule for hemp today; a `us-wi-*` profile waits for a law and DATCP's rules ([research note](./docs/research/wisconsin-2027.md), [plan](./docs/markets/wisconsin.md), 2026-11-16) | Democrats hold the governorship, both chambers, and Joint Finance from January 2027, and their leaders pledged to legalize in 2027. Every 2025-26 hemp bill, from both parties, required a per-batch COA from an "independent, accredited laboratory" carried by a label QR code (mandatory in AB 680, co-authored by the incoming Speaker); none checks that the linked COA is genuine. The revenue department projects about $1.1 billion of adult-use sales by the fourth year |

## 10. Security, privacy, and compliance

### 10.1 Threat model

| # | Threat | Defence | What remains |
|---|---|---|---|
| T1 | Someone fabricates a COA in the lab's name | The file's hash has no record under the lab's issuer: `NOT_FOUND` | A viewer who never checks |
| T2 | Someone edits a genuine COA | The hash changes: `NOT_FOUND` or `INVALID` | Same |
| T3 | A forged QR code opens a look-alike site that says "verified" | The verifier shows the lab's domain and links to the regulator's license lookup; the lab publishes its verifier address on its site and its COAs; any neutral verifier or the CLI accepts the same link | A person who trusts whatever page a QR code opens. Cryptography alone does not solve this. |
| T4 | A genuine COA is attached to a different product or batch | "Match it to your product" on the result page: batch or lot, tracking id, and expiry are prominent | Depends on someone comparing. Brand acknowledgments (14.2) narrow it. |
| T5 | Lab staff change a result after issue | The issued file and record are fixed by hash. Any change is a public supersession with a reason. | None for an issued COA |
| T6 | The lab tests a batch several times and reports the result it prefers | Every sample is committed at intake. Any COA holder sees the full count, void and revoked records included. One tracking key always gives one reference (6.3), and nothing recorded can be removed (7.3). | A sample never entered at intake, or entered under a different identifier. Procedure: intake is recorded at the receiving bench, and auditors compare against custody forms and track-and-trace sample records. A reader compares the identifier on the COA with the label. |
| T7 | Backdating a record | The chain sets the time. Late recording is flagged (`time.issue`). | None |
| T8 | Raw data altered later to match a reported number | Evidence batches committed the files' hashes at the time; `coa-verify audit --files` names each changed or missing file at its leaf, and each file added to a run since | Data fabricated before it was first hashed |
| T9 | The signing key is misused after a server compromise | Key held in a cloud key service and usable only by the worker; an alert on records the service did not make, and on an hour of records far above the lab's usual rate (9.3); `invalidateSigner` voids everything from a chosen time; a current key re-attests the genuine records | Forged records verify until the misuse is noticed |
| T10 | The issuer admin key is stolen | Multi-signature admin on hardware keys, used a few times a year. Every signer the thief authorizes is a public event, and the worker alerts on any signer change the service did not request (9.3). | Records forged by a signer the thief authorized verify until the lab notices. Recovery is a new `issuerId`, announced through the lab's domain and its regulator; the old one's history stays readable. |
| T11 | The issuer admin key is lost | 2-of-3 multi-signature with one key stored offline | Losing two keys freezes signer management. Records already made stay valid. |
| T12 | An RPC endpoint lies to the verifier | Two or more independent endpoints must agree; a visitor can add their own, which must agree with the configured ones (9.4); the CLI can use a self-hosted node | Collusion of every endpoint used |
| T13 | Base is down or its operator refuses the lab's transactions | Issuance never waits on the chain; operations queue and retry; forced inclusion through Ethereum within 12 hours (8.4) | New records verify late |
| T14 | Base is retired, or its history is altered through an upgrade | Every record is sealed into Ethereum mainnet daily and the sealed logs are published (8.5); new records can move to another chain (8.7) | Records made in the hours since the last seal |
| T15 | Business information leaks from the chain | Record hashes are salted. A batch reference cannot be tied to a real batch without a proof. | Public for each lab: record counts and timing, and how many records each unnamed batch has (6.3) |
| T16 | Verification links are guessed | 128-bit random ids; rate limits; `noindex` | None |
| T17 | A COA field or PDF carries an attack on viewers | Fields rendered as text; PDF scripting disabled; strict CSP | None known |
| T18 | A dependency is hostile or compromised | Lockfile and pinned versions; few dependencies in `core` and the verifier; audit in CI; SRI | Ordinary supply-chain risk |
| T19 | Another issuer records the lab's hashes as its own | A record names its issuer, and verifiers reject it anywhere else | None |
| T20 | One organization reads another's data in a shared deployment | Scoping in every query plus row-level security, with isolation tests | None known |
| T21 | The operator forges or withholds a lab's records | The lab's admin can remove the operator's signer at any time and invalidate it from a chosen moment; every record is public | As T9, until noticed |
| T22 | The lab's verification domain is hijacked and pointed at a different issuer | Verifiers that pin the issuer are unaffected: the regulator's, the CLI given an explicit issuer, any app that saved it. The genuine on-chain history cannot be changed. Registrar lock and multi-factor access on the domain. | Visitors to the hijacked site see whatever it shows, as in T3 |
| T23 | The lab stages a key compromise to make a result disappear | Nothing is ever removed (7.3). The voided record stays in the batch history marked void, the invalidation is a public event, and the original entry is sealed into Ethereum. | The record reads as void and not as a result, so a reader has to ask why. An auditor can see what it was from the seal. |

Each threat with a defence has at least one test that names it (`T<n>:` at the start of a test's title or of a comment on it); `scripts/check-threats.ts`, run by `pnpm test`, fails if one has none.

### 10.2 Keys

| Key | Held by | Used for | If lost | If stolen |
|---|---|---|---|---|
| Issuer admin | The lab. Recommended: a 2-of-3 multi-signature wallet (Safe) on hardware keys, one kept offline. | Authorizing and invalidating signers, metadata, admin transfer. A few uses a year. | T11 | T10 |
| Signing key | Cloud key service (secp256k1), one per organization, usable only by the worker | Sending recording transactions. Holds a small gas balance. | Authorize a new one | Invalidate from the time of compromise; re-attest the genuine records with a new key |
| VRF key | Secret store, one per organization, with an offline backup | Computing batch references | Mark it `lost`. Stored proofs keep existing batches linked; new batches use a new key. | Outsiders could count records per batch. Nothing can be forged. Rotate. |
| API keys and sessions | The service | Access | Reissue | Revoke; the audit log shows what was done |

**Staff never handle cryptocurrency.** The signing key lives in the service. Gas is a prepaid balance topped up a few times a year (section 8 gives the amount). The admin wallet is used at setup and in emergencies.

**One signing address, two chains.** The same signing key records on Base and seals on mainnet, so authorizing, ending, or invalidating it is done in both registries. After an invalidation, the genuine records and seals from the void window are re-attested in their original order. Which ones are genuine is decided from the service's database and audit log, not from the chain.

**Launch ceremony.** Admin keys are generated on hardware, with a written and witnessed record. Signer invalidation and re-attestation are rehearsed on the test networks before any production key exists.

**VRF keys in practice.** The operator creates an organization's first VRF key at setup. Its secret goes straight into the secret store and is never displayed.

- *Secret store.* In production each secret is encrypted with AES-256-GCM under a master key held outside the storage (a secret in Azure Key Vault, given to the API and the worker as a setting) and kept in the object storage under `secrets/`, with the secret's name as additional authenticated data, so that one stored secret cannot stand in for another. Each records which master key sealed it, so the master key can be replaced: while previous keys are given too, the store opens what they sealed, and each secret is written again under the new key as a new version of the same object. Earlier versions stay in storage for the retention period, so after a leak the secrets themselves are rotated as well. Plain files are for development only.
- *Offline backup.* An administrator downloads an encrypted backup of each key, with a fresh second factor, and keeps it offline, with the passphrase kept apart from it. The backup is a JSON document `{ type: "vrf-key-backup", v: 1, issuer, keyId, publicKey, kdf, cipher, createdAt }`. The 32-byte secret is encrypted with AES-256-GCM (`cipher`: `alg`, `iv`, and `ciphertext` with the tag appended) under a key derived from a passphrase of at least 12 characters with scrypt (`kdf`: cost 2^17, block size 8, parallelism 1, and a random 16-byte salt). The additional authenticated data is the canonical form (6.1) of the document without `cipher.ciphertext`, so no member can be changed. Each download is recorded in the audit log.
- *Restore.* If the store loses a secret, the operator restores it from the backup, which must be this issuer's and give the key's published public key. A key is declared `lost` (6.3) only when neither the store nor a backup has its secret, and a key declared lost is never restored: readers have been told it is lost.
- *Rotation.* Replacing the key in use makes a new key that waits. The issuer document prepared with it lists it `active` and the key it replaces `retired`, and the old key goes on making references for new tracking keys until that document's hash is on-chain; then both statuses take effect in the service. A new key that made references before verifiers could see it would leave every batch first seen in the meantime failing `batch.proof`. A retired key still signs a proof for every tracking key, since a bundle needs one under every key that is not lost, so the service keeps its secret. Bundles are built when requested and carry the new key's proofs at once; a bundle a reader saved before a rotation lacks one, and fails `batch.proof` once the new document is on-chain until it is fetched again.
- *Loss.* Declaring a key lost takes effect in the service at once, since it can no longer sign. If it was the key in use, a waiting key, or else a new one, becomes active at the same moment, so that recording never stops. Until the admin sets the document that says so on-chain, batches first seen in the meantime fail `batch.proof`, and the console says to send it straight away. Declaring a key lost needs a fresh second factor and the key's id typed again.

### 10.3 Privacy and disclosure

| Who | Can see |
|---|---|
| Anyone, from the chain | For each issuer: how many intake, COA, and evidence records it makes and when; purpose codes; status changes; signer addresses; the metadata location; and which records share a batch reference, so how many records each unnamed batch has |
| Anyone, never | Any content; any client's identity; which real batch a reference belongs to |
| Holder of a COA link | That COA, and the count, kind, purpose, date, and status of the lab's records for its batch |
| Auditor with a package | Whatever the lab includes, each item provable |

**Client confidentiality.** ISO/IEC 17025 clause 4.2 obliges a lab to tell customers in advance what it will make public. The lab's service terms must therefore say three things: fingerprints of intakes and reports are recorded publicly, grouped by batch without naming it; anyone holding a COA link can see how many samples and reports exist for that batch and their status; the COA is visible to anyone who has its link. The template wording, with the rest a client should know before agreeing (that the record is permanent, what a withdrawal shows, what is never public), is [docs/legal/client-terms-template.md](./docs/legal/client-terms-template.md); it needs a lawyer's review before any lab uses it.

**Personal data.** Names of approvers, samplers, and client contacts appear only in off-chain records. If one is deleted, what remains on-chain is a salted hash that cannot be reversed.

### 10.4 Regulatory alignment

| Requirement | Source | How the system meets it |
|---|---|---|
| QR code on the COA verifying authenticity of testing | Texas, 25 TAC §300.301(d)(10) | Reserved-link or stamped QR code to the verification link, checkable against the chain |
| Label URL reaching the COA in three or fewer steps | Texas, §300.402(a)(6) | The verification link opens the COA directly |
| COA expiration | Texas §300.301(d)(9), (f); Florida 64-4.311(1)(a)17 | `report.expiresOn`; the verifier shows when it has passed |
| COA delivered within one business day | California, 4 CCR §15726(c) | Recording is asynchronous and never delays issue |
| Amendments limited and approved in advance | California, §15726(h) | Supersession requires a reason and, by profile, an authorization |
| A revised COA identifies what it replaces | New York, 9 NYCRR §130.23(g) | `report.supersedes` and the on-chain link |
| Compliance and R&D results distinguished | Oregon, OAR 333-064-0110(2)(a)(D) | `purpose` in the record and on-chain |
| Locked PDF | Florida, 64-4.311(1) | As-is and reserved-link modes hash the file untouched |
| Records kept 3 to 7 years | Texas §300.203(c); Florida 64-4.311(4); New York 9 NYCRR §130.26(a); California 4 CCR §15037(a) | 7-year default |
| One lab and one sample per batch (proposed) | California, DCC-2026-02-R §15304, §15305.1 | Intake commitments and batch history demonstrate it |
| Amendments to reports identified, with the reason | ISO/IEC 17025:2017, 7.8.8.1, 7.8.8.3 | Supersession |
| Data systems validated before use; data protected from tampering | ISO/IEC 17025:2017, 7.11.2, 7.11.3 | Validation pack (section 13), audit log, access control |
| Technical records sufficient to repeat the work | ISO/IEC 17025:2017, 7.5.1 | Evidence batches |
| Confidentiality; customers told what becomes public | ISO/IEC 17025:2017, 4.2.1 | 10.3 |
| Verifying a certificate through a blockchain | ASTM D8558-25 (guide) | Conformance review is a launch task; the standard has to be bought and read first |

This is engineering alignment and not legal advice. The ISO clause numbers were checked against the standard's text on 2026-11-19. Each profile is reviewed by a lawyer or the regulator before a lab relies on it.

## 11. Non-functional requirements

| Area | Requirement |
|---|---|
| Verification speed | Verdict visible within 2.5 s at the 75th percentile on a mid-range phone on 4G. CLI: one COA in under 3 s. |
| Recording latency | 95% of approvals confirmed on-chain within 60 s. Intake commitments queued within 5 s of entry. |
| Availability | Verifier and public endpoints 99.9% a month. The file-check path needs only static hosting and public RPC endpoints. |
| Capacity | 10,000 records a day per organization and 100 organizations per deployment, with headroom. An evidence batch of 10,000 leaves closes, every proof stored and the root queued, within 30 seconds, a twentieth of its interval (measured 3 s on PGlite, 2026-11-17) |
| Durability | No approved record is lost: the outbox is written in the same transaction; point-in-time recovery; object versioning |
| Recovery | Recovery point 5 minutes; recovery time 4 hours; a tool rebuilds chain state into the database from the registry |
| Cost | Per-record chain cost and a monthly budget are set in section 8, with an alert when spend exceeds it |
| Observability | Structured logs. Metrics for queue depth, confirmation latency, failures, RPC disagreement, and signer balance. Alerts reach the operator. |
| Longevity | A version 1 COA must verify in ten years: the v1 formats are frozen, the static verifier is archived, and a second implementation exists (section 13) |
| Portability | Runs anywhere with Node.js, PostgreSQL, and object storage (Azure Blob Storage or S3-compatible). The key service sits behind an interface. |

## 12. Technology and repository layout

Versions are those current on npm on 2026-11-09. Use the latest stable release of each at build time and pin it in the lockfile.

| Concern | Choice | Note |
|---|---|---|
| Runtime | Node.js 24 LTS | |
| Language | TypeScript 7, strict | Fall back to the newest 6.x if a tool in the stack does not support 7 yet |
| Monorepo | pnpm 12 workspaces | |
| Contract toolchain | Hardhat 3 (3.21), Solidity 0.8.38 | Solidity tests with fuzzing and invariants, TypeScript tests with viem. Pure Node, so it runs on Windows without WSL or Docker. |
| Chain client | viem 2 | |
| Cryptography | `@noble/hashes` 2, `@noble/curves` 2 | SHA-256, secp256k1, BLS12-381. Audited, no native code. |
| Schemas | zod 4 | JSON Schema is generated from it for the published protocol |
| API | Hono 4 | Runs on Node; handlers are testable without a network |
| Database | PostgreSQL 17 or later, Drizzle ORM | PGlite for tests and local development |
| Web | React 19, Vite 8 | Console and verifier are both static builds |
| Authentication | A small session layer in the API: passwords hashed with scrypt, TOTP second factor (RFC 6238), sessions and API keys stored only as SHA-256 hashes. Passkeys (`@simplewebauthn/server`) are added with the console in Phase 6. | Chosen at build time over better-auth, whose own tables do not fit the organization-scoped schema and row-level security of 9.7. Requirement: passkey or TOTP second factor, roles, organization membership, API keys. |
| PDF | `@cantoo/pdf-lib` 2 for stamping, `pdfjs-dist` 6 for viewing, `qrcode` | The original `pdf-lib` has had no release since 2022; use the maintained fork |
| Tests | Vitest 5, Playwright | |
| Signing | A `Signer` interface with a local-key implementation for development and a cloud key service for production: Azure Key Vault (an HSM-backed EC key on P-256K, algorithm ES256K) in the chosen deployment, AWS KMS (ECC_SECG_P256K1) also implemented | Other key services can be added behind the same interface |
| Hosting | Azure (O4): Container Apps for the web process and the worker (images built by CI, so no container tooling is needed on a development machine), Azure Database for PostgreSQL Flexible Server, Blob Storage with immutability, Key Vault for the signing key and the secret store's master key, and infrastructure as code in Bicep. The web process ([apps/gateway](apps/gateway)) serves the API, the console, and the verifier, each on its own host, because the verifier must share an origin with the lab's public endpoints and the console with the API, which a static host cannot give | Staging from Phase 8 |

**The development machine** has Node 24, git, Python 3.13, and the GitHub CLI, and has neither Docker nor WSL. Everything needed for development and tests must run without them: Hardhat's built-in network, PGlite, filesystem storage, and the local signer.

```
packages/
  core/         protocol: schemas, canonical JSON, hashing, ids, batch reference,     publishable
                Merkle trees, bundles, profiles, verify()
  contracts/    CoaRegistry.sol, tests, deployment scripts, ABI                       publishable
  chain/        registry client, multi-endpoint reader, Signer interface              publishable
  cli/          coa-verify                                                            publishable
  db/           schema, migrations, row-level security
apps/
  api/          authenticated API and public endpoints
  worker/       anchor worker, evidence batcher, checkpoints
  console/      lab console
  gateway/      the production web process: the API and both sites on their hosts
  verifier/     public verifier                                                       publishable
  agent/        coa-agent
tools/
  pyverify/     independent verifier in Python                                        publishable
docs/           protocol.md (the published form of sections 6, 7, and 8.5), runbooks, validation pack
deployments/    one record per chain
```

`core` depends on nothing outside the two `@noble` packages and zod. Of the workspace packages, `verifier` and `cli` import only `core` and `chain`; their third-party libraries, such as React and the PDF viewer, are their own. Nothing publishable imports anything that is not. Everything is proprietary until the owner publishes a part (O2); `db`, `api`, `worker`, `console`, `gateway`, and `agent` are never meant to be published.

## 13. Testing and validation

| Layer | What is tested |
|---|---|
| Test vectors | Golden files under [packages/core/test-vectors/](packages/core/test-vectors/): canonical JSON cases, record hashes, id encoding, batch references under a fixed test key, Merkle roots and proofs, and complete bundles with the verdict each must produce. They are part of the protocol and are shared by the TypeScript tests, the contract tests, the CLI, and the Python verifier. |
| `core` | Unit tests, and property tests: canonicalization is idempotent; any change to a record changes its hash; an inclusion proof verifies for every leaf of every tree from 1 to 257 leaves and fails when any byte is altered; the batch reference is deterministic |
| Contract | An example test for every rule in 7.4; fuzz tests on inputs; invariant tests for I1 to I10; a gas snapshot checked against 7.6 |
| Integration | API, worker, local chain, and PGlite together, running scenarios S1 to S8 from section 4 |
| Concurrency and isolation | Against real PostgreSQL in CI: two workers with one signer never double-send; one organization can never read another's rows |
| End to end | Playwright: console flows; the verifier at a phone viewport; automated accessibility checks |
| Threat tests | Every threat in 10.1 that has a defence has a test that attempts it and fails |
| Second implementation | [tools/pyverify](tools/pyverify) must reach the same verdict as `core` on every vector. This is the proof that section 6 is complete enough to implement from. |
| Budgets | Verifier bundle size and time-to-verdict are measured in CI and fail the build when exceeded |

**Validation pack.** An accredited lab must validate software in its reporting path before using it (ISO/IEC 17025, 7.11). The project ships what an assessor asks for, in [docs/validation](./docs/validation/README.md): user requirements traced to tests, which `pnpm test` keeps current; a qualification script the lab runs on its own deployment (`coa-agent qualify`), which exercises the full flow and produces a dated report; a change log per release ([CHANGELOG.md](./CHANGELOG.md)), which says whether a lab must run the qualification again; and the operating procedures, as templates a lab adopts. Every CI run builds the pack from the commit it tested, with each traced test's result in that run and the report of a qualification run against a local chain. This is required by customers and is also a sales asset.

**Definition of done**, for any task: tests written and passing; lint and type checks clean; documentation updated; no secret in the repository; any new action appears in the audit log.

## 14. Beyond version 1

### 14.1 State mode

Texas is likely to need a testing framework for an adult-use program, and other states already struggle to police the one they have. State mode is what the system offers a regulator. It uses the version 1 contract unchanged.

**1. A list of licensed labs that the state vouches for.** The regulator registers as an issuer and records a `Statement` whose content is the list of licensed labs' issuer ids: the document `{ type: "licensed-labs", v: 1, regulator, seq, labs }` (each lab an issuer reference as in 6.2, in order of chain, registry, issuer id, none twice), recorded as a `Statement` under the regulator's own issuer (no lot reference) and served by the regulator. It records a new one when the list changes and revokes the old one; `seq` counts the lists from 1, so a list that goes back to an earlier set of labs (a lab reinstated) is still a new document, since a revoked record cannot be recorded again. A verifier configured for that state believes a list it fetches only if its hash is an active `Statement` of the regulator's, and shows "licensed by" from it, and warns when an issuer is not on the list (`issuer.licensed`). The list says who is licensed now; it is not a judgement on any record, and it does not say who was licensed when a record was made.

**2. Batch history across every lab.** The state, or a contractor on its behalf, holds one VRF key for the jurisdiction and runs a small service that returns the proof for a tracking id to any licensed lab. Every lab then derives the same batch reference for the same batch, and the registry's `batchIssuers` list shows every lab that has recorded under it. Anyone holding a COA sees how many labs and samples the batch has had. The regulator sees it for every batch. This makes lab shopping visible as it happens, and it needs no central database of results, because the results never leave the labs.

The authority is a service of its own (`POST /v1/proofs`): it holds the VRF keys (one active), answers a lab only on a credential it minted for that lab and only while the regulator's list of licensed labs (item 1) names it, limits and logs requests (a hash of the tracking key, never the id), and serves its issuer metadata. A lab checks each proof under the key the metadata names before it keeps it. A lab joins by a setting the operator turns on, after which its batch references come only from the state's service; the first proof for a batch is kept, so a later change of the state's key never moves a batch. A verifier configured for the state accepts batch proofs only under the state's key. It reads that key from the state's issuer metadata, and uses the document only when it hashes to the state's on-chain `metadataHash`, so the host serving it cannot substitute a key. It then reads the batch's records under every issuer in `batchIssuers` and shows each lab's counts and dates, never another lab's results. Plan P8.10 demonstrates this with two fictional labs (`pnpm present --policy`); [docs/policy-explainer.md](docs/policy-explainer.md) explains it in plain language.

**Who is a party to a lot.** The chain lets any issuer record under any lot reference, so a lot's history can include an issuer that is not one of its parties. The lot authority may vouch for the list: the document `{ type: "lot-parties", v: 1, authority, batchRef, parties }` (each party an issuer reference as in 6.2, in order of chain, registry, issuer id, none twice), recorded as a `Statement` under the authority's issuer with the lot's `batchRef`, and served by the authority. A new list is recorded and the old one revoked. A verifier that can fetch the list believes it only if its hash is an active `Statement` of the authority's under that reference, and then marks each issuer in the history as a party or not (`batch.parties`). The list is the authority's word about who belongs to the lot, not proof that each party handled it.

**3. A regulator's view.** A read-only report over the chain, with no database and no lab's results: for each licensed lab, records per month, how long a sample takes to a report (from the lab's latest sample record under a batch to its COA), how many COAs are retests, how many have since been superseded, how many revoked, and which batches more than one lab recorded under, with who. `coa-verify report` makes it as text, JSON, or one page with no script (`networkReport` in the core), and `coa-verify console` serves it live behind a password: a process of the regulator's own, with no key, no database and no lab's results. A rate is a count of records as of the registry's latest block, not a judgement: a lab that supersedes often may be one that corrects its mistakes. The chain holds hashes, kinds, purposes, batch references and times, so that is all it can say. The report also names a month that is over in which a lab recorded COAs and no `Statement` of any kind (`silentMonths`), as a place to ask about a missing transparency report; a `Statement` is not necessarily a report, so that is not proof either way. Requests for audit packages are not on the chain: each lab has them in its own audit log (9.3), and they are not in this report.

**4. An independent seal.** The regulator seals each licensed lab's logs under its own issuer on Ethereum (8.5), so the record of what every lab did does not rest on the labs' own seals.

**5. Rule packs.** Optional per-state pass and fail limits checked against structured results.

Nothing here requires a state to adopt the system first. A single lab using version 1 is already producing records in the form a state would later read.

### 14.2 Brands and multi-state operators

- **Brand acknowledgment.** A producer registers as an issuer and records a `Statement` binding its own lot and label to a COA's `recordHash`: the document `{ type: "brand-ack", v: 1, brand, seq, coa: { issuer, recordHash }, lot, product }`, recorded under the brand's own issuer (no lot reference) and served by the brand at `/public/v1/acknowledgments/<recordHash>`. A changed or withdrawn acknowledgment is revoked, and `seq` counts them, so saying the same thing again after taking it back is a new document (a revoked record cannot be recorded again). The verifier, configured with the brands it reads, then shows that the brand confirms this COA is for this lot and product (`brand.ack`), which narrows threat T4. It is the brand's word, not proof that the product in a hand is the one the brand meant.
- **Supplier COA desk.** An operator ingests the COAs it receives from all its labs, verifies each automatically, and is alerted when one is superseded, revoked, or near expiry.
- **Receiving checks.** An API for retail and distribution systems to verify a COA at the dock.

### 14.3 Transparency reports

Each month a lab publishes its counts by purpose, pass and fail rates per panel, flower potency distribution, and retest and supersession rates. The report comes with a commitment: a Merkle tree with one leaf per COA in the period, carrying its `recordHash` and its outcome flags, with the root recorded as a `Statement`. The number of leaves must equal the number of COA records on-chain for the period, so nothing can be left out, and any COA holder can check that their own COA was counted as what it was. A lab whose mold failure rate is a small fraction of its state's, as in the Massachusetts case, then stands out in a figure it cannot quietly edit. This is the feature most directly aimed at product safety. The leaves are in a fixed order (by record hash), each the canonical JSON of the COA's record hash and its outcome flags (the report's overall result, its purpose, its matrix, whether it supersedes another, each panel's status, and for flower a band of its total THC), and the report's figures must be those the leaves give. A COA is counted by the block time of its record, in UTC months, so an auditor can list the month's COAs from the registry's own logs. The lab serves the report, its leaves, and each COA's proof (`transparency.counted`). A report says what the lab recorded, not that its results were right, and a lab that publishes none is not caught by it: a verifier shows nothing for a month with no report.

### 14.4 Other work

- A third seal into Bitcoin through OpenTimestamps, for an anchor independent of Ethereum. Its public calendar servers were all answering on 2026-11-09 and the Python client is maintained; the JavaScript library has had no release since 2021, so this would call the Python client or the calendar servers directly.
- A COA builder: structured entry and PDF generation. It removes the need for reserved and stamped modes and is the first step toward a LIMS.
- Connectors: LIMS products with APIs (Confident LIMS, QBench), and Metrc's lab-test endpoints, including checking whether a PDF uploaded to Metrc comes back byte-identical.
- More state profiles, in the order set out in the plan.
- PDF digital signatures (PAdES), so a PDF reader shows the lab's signature with no website involved.
- Export of COA records as W3C Verifiable Credentials.
- GS1 Digital Link form of the QR code for retail scanners.
- Self-service onboarding and billing. Stripe's restricted-business list (September 2026) names "Cannabis dispensaries and related businesses", so billing needs a payment processor that accepts cannabis-adjacent software companies.

## 15. Open decisions and owner inputs

| # | Decision | Default in this spec | Needed by |
|---|---|---|---|
| O1 | RPC providers for Base and Ethereum, after reading each one's acceptable-use terms (8.4, R2) | Two per chain, from different companies | Staging |
| O2 | Open-source licence | **Decided 2026-11-12 by the owner: proprietary, all rights reserved** ([LICENSE](LICENSE), William Brooks Parker); every package is marked `UNLICENSED`. The parts designed to be publishable (`core`, `contracts`, `chain`, `cli`, `verifier`, `pyverify`) stay free of proprietary imports, so the owner can publish them later, under a licence of the owner's choosing, before launch or as part of a sale. Goal G5 needs the protocol, the verifier, and the contract published by launch (Phase 11). | Before any part is published: verifying the contract's source on a block explorer (P8.4) publishes it, so decide with the patent question first ([docs/legal/legal-plan.md](docs/legal/legal-plan.md)) |
| O3 | Company name, product name, domain | Placeholders | Staging |
| O4 | Cloud provider | **Decided 2026-11-12: Azure.** Key Vault signs with secp256k1 (P-256K, HSM-backed), Blob Storage has immutability policies, and staging costs less than the AWS equivalent. AWS remains supported by the code (KMS signer, S3 storage). | Staging |
| O5 | First lab: an ISO/IEC 17025 accredited lab testing Texas hemp products, as design partner | None yet | Pilot |
| O6 | Legal review of service terms, verifier wording, and the reading of the Texas rule | Not started | Launch |
| O7 | Who holds the three admin keys | 2-of-3 | Launch |
| O8 | Buy and review ASTM D8558-25 | Not started | Hardening |
| O9 | Independent review of the contract | Recommended | Mainnet |

**Inputs the owner should gather:** ten or more real COA PDFs for test fixtures (Texas hemp COAs are public through product label links); branding for the verifier.

**Assumptions.** A lab can state a batch or lot identifier for every compliance sample. Staff will record intake when a sample arrives and not later. Clients accept the disclosures in 10.3. The chain chosen in section 8 remains operable for the retention period, with the migration path as the fallback.

## 16. Glossary

| Term | Meaning |
|---|---|
| COA | Certificate of Analysis: a lab's report of test results for one sample |
| Intake | The lab taking custody of a sample; also the record made at that moment |
| Record | A structured document in the format of 6.2, identified by its `recordHash` |
| Issuer | A lab's identity in the registry, an `issuerId` |
| Admin | The address that controls an issuer; held by the lab |
| Signer | An address the admin has authorized to record for the issuer |
| Void | Disregarded because the signer was invalidated for the time it acted. A void record stays visible. |
| Re-attest | A current signer vouching again for a genuine record that an invalidated key first made, restoring it with its original time |
| Seal | A daily commitment, recorded on Ethereum mainnet, to every event the registry logged for an issuer |
| Sealer | Whoever records a seal: by default the lab, optionally a regulator or auditor as well |
| Replay | Rebuilding an issuer's state from its sealed event logs, without the records chain |
| Supersede | Replace a COA with a corrected one for the same sample |
| Revoke | Withdraw a record without replacing it |
| Tracking key | Scheme, jurisdiction, and identifier of a batch in track-and-trace, or a producer and lot number |
| Batch reference | A 32-byte value linking all of an issuer's records for one batch, computable only with a proof |
| VRF | Verifiable random function: an output only the key holder can compute and anyone can check |
| Evidence leaf, batch | A commitment to supporting files; a Merkle tree of leaves whose root goes on-chain |
| Proof bundle | The record plus everything needed to verify it |
| Profile | A jurisdiction's configuration for the console |
| Organization | One lab's isolated space in a deployment |
| Operator | Whoever runs a deployment |

## 17. References

Standards and specifications:
- JSON Canonicalization Scheme: https://www.rfc-editor.org/rfc/rfc8785
- Certificate Transparency, Merkle tree definition: https://www.rfc-editor.org/rfc/rfc6962#section-2.1
- Hashing to elliptic curves: https://www.rfc-editor.org/rfc/rfc9380
- BLS signatures (IETF draft): https://datatracker.ietf.org/doc/draft-irtf-cfrg-bls-signature/
- Problem details for HTTP APIs: https://www.rfc-editor.org/rfc/rfc9457
- ASTM D8558, public listing for the 2024 edition (D8558-25 is current): https://store.astm.org/d8558-24.html

Rules (re-read 2026-11-19, plan P10.10):
- Texas 25 TAC Chapter 300, adopted March 2026 (Texas Register, 20 March 2026): https://www.sos.state.tx.us/texreg/archive/March202026/Adopted%20Rules/25.HEALTH%20SERVICES.html
- Texas 25 TAC Chapter 300, current text (Secretary of State): https://texas-sos.appianportalsgov.com/rules-and-meetings?chapter=300&interface=VIEW_TAC&part=1&title=25
- Texas 25 TAC Chapter 300 as adopted, from DSHS: https://www.dshs.texas.gov/sites/default/files/CP-Hemp/docs/chapter-300-chp-rules-3.31.26.pdf
- Federal hemp definition, Public Law 119-37, division B, §781: https://www.govinfo.gov/content/pkg/PLAW-119publ37/html/PLAW-119publ37.htm
- Its delay, Public Law 119-103, division B, §2019: https://www.govinfo.gov/content/pkg/PLAW-119publ103/html/PLAW-119publ103.htm
- California 4 CCR §15726: https://www.law.cornell.edu/regulations/california/4-CCR-15726
- California 4 CCR §15037: https://www.law.cornell.edu/regulations/california/4-CCR-15037
- California DCC regulations in effect: https://www.cannabis.ca.gov/cannabis-laws/dcc-regulations/text-of-regulations/
- California DCC-2026-02-R, status: https://www.cannabis.ca.gov/cannabis-laws/rulemaking/dcc-2026-02-r/
- California DCC-2026-02-R, proposed text: https://www.cannabis.ca.gov/cannabis-laws/rulemaking/dcc-2026-02-r/proposed-text/
- California AB 1965 (Statutes of 2026, chapter 564): https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260AB1965
- New York 9 NYCRR Part 130 as adopted: https://cannabis.ny.gov/system/files/documents/2023/03/part-130-cannabis-laboratories-adopted.pdf
- New York 9 NYCRR 130.23: https://www.law.cornell.edu/regulations/new-york/9-NYCRR-130.23
- New York 9 NYCRR 130.26: https://www.law.cornell.edu/regulations/new-york/9-NYCRR-130.26
- New York 9 NYCRR Parts 128 and 129 as adopted (§128.5(b)(9)): https://cannabis.ny.gov/system/files/documents/2025/12/part-128-part-129.pdf
- New York OCM bulletin 14, Retail Item ID: https://cannabis.ny.gov/system/files/documents/2026/02/sts-bulletin-14.pdf
- Oregon OAR 333-064-0110: https://secure.sos.state.or.us/oard/viewSingleRule.action?ruleVrsnRsn=315358
- Oregon OAR 333-007-0450: https://secure.sos.state.or.us/oard/viewSingleRule.action?ruleVrsnRsn=311787
- Oregon proposed amendments, notice of 30 September 2026: https://www.oregon.gov/oha/PH/DISEASESCONDITIONS/CHRONICDISEASE/MEDICALMARIJUANAPROGRAM/Documents/rules/333-007%2c%20064%20Notice%20of%20Proposed%20Rulemaking%2009.30.2026.pdf
- Florida 64-4.311 (effective 28 May 2026): https://flrules.org/gateway/ruleNo.asp?id=64-4.311
- Michigan R 420.305: https://www.law.cornell.edu/regulations/michigan/Mich-Admin-Code-R-420-305
- Michigan R 420.306: https://www.law.cornell.edu/regulations/michigan/Mich-Admin-Code-R-420-306
- Michigan proposed rule set 2023-25 LR, hearing of July 2026: https://www.michigan.gov/cra/public-hearing/public-hearing--administrative-rules-july-2026
- Massachusetts Administrative Order 5: https://masscannabiscontrol.com/2025/04/administrative-order-requiring-licensees-to-upload-certificates-of-analysis-in-metrc/
- Metrc API documentation: https://api-ca.metrc.com/Documentation
- Metrc Retail ID in 21 markets, June 2025: https://www.metrc.com/news/metrc-retail-id-achieves-1-million-weekly-run-rate-of-qr-codes-across-21-markets-an-unprecedented-pace-for-cannabis-supply-chain-technology/

Evidence:
- Schwabe et al., 2023: https://doi.org/10.1371/journal.pone.0282396
- Scientific Reports, 2025: https://doi.org/10.1038/s41598-025-03854-3
- Zoorob, 2021: https://doi.org/10.1186/s42238-021-00064-2

Open tooling:
- Cannlytics: https://github.com/cannlytics/cannlytics
- OpenTHC API models: https://github.com/openthc/api

The rules above were re-read on 19 November 2026 (plan P10.10) from their official or adopted texts, except where only Cornell's copy could be read (Michigan, and California's sections, which match the regulator's own text), and the ISO/IEC 17025 clause numbers against the standard's text. The studies and the enforcement cases come from a research pass that in several cases saw only search excerpts; re-read each before it is quoted outside this document.
