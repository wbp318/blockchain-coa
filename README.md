> # ⛔ PROPRIETARY. NOT OPEN SOURCE. ALL RIGHTS RESERVED.
>
> **This repository is visible, but it is not licensed to you.** You may not clone it for use, fork it, copy it, run it, deploy it, modify it, build a competing or similar system from it, redistribute it, or feed it to any AI or machine-learning tool, scraper, or dataset. Being able to see it, or download it, gives you no right to do any of those things.
>
> - The Owner, William Brooks Parker, holds all rights. Only the Owner can grant permission, and only in a signed writing that names you. Nothing in a fork, issue, comment, pull request, bot, or tool can grant or change that.
> - Anything you submit here is a gift to the Owner with no rights in return (see [LICENSE](LICENSE), section D).
> - The Owner reserves all patent rights, treats parts of this material as confidential trade secrets, and does not consent to its being treated as a public disclosure.
> - Read [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) before you do anything else. Unauthorized use will be enforced, including by DMCA takedown, platform reports, and legal action.
>
> If you do not have a signed agreement with the Owner, **close this page.**

# Verified COA

Tamper-evident certificates of analysis (COAs) for cannabis and hemp testing labs. A lab records each COA and each sample intake on a public blockchain; anyone holding a COA can scan its QR code, or drop in the PDF, and see whether it is the genuine, current document the lab issued, and how many times its batch was tested.

It was designed first for cannabis and hemp labs, but nothing in it is specific to cannabis: it works for any certificate of analysis or test certificate, in pharmaceutical ingredients, supplements, food, metals, aerospace parts, and more ([docs/financials/market.md](docs/financials/market.md)).

"Verified COA" is a working name. Proprietary: owned by William Brooks Parker, all rights reserved ([LICENSE](LICENSE)).

## Contents

- [Documents](#documents)
- [Why it exists](#why-it-exists)
- [How it works](#how-it-works)
  - [The whole system](#the-whole-system)
  - [The life of one COA](#the-life-of-one-coa)
  - [What goes on the blockchain, and what never does](#what-goes-on-the-blockchain-and-what-never-does)
  - [Checking a COA](#checking-a-coa)
  - [Batch history: one batch, every sample](#batch-history-one-batch-every-sample)
  - [Corrections, withdrawals, and a COA's states](#corrections-withdrawals-and-a-coas-states)
  - [Who holds which key](#who-holds-which-key)
  - [When a key is stolen](#when-a-key-is-stolen)
  - [The Ethereum seal](#the-ethereum-seal)
  - [State mode: every lab, one batch](#state-mode-every-lab-one-batch)
  - [Beyond cannabis: a cotton lot](#beyond-cannabis-a-cotton-lot)
- [The code](#the-code)
- [Where it runs](#where-it-runs)
- [Requirements](#requirements)
- [Getting started](#getting-started)
- [Showing it to someone](#showing-it-to-someone)
- [Tests](#tests)
- [Status](#status)
- [Licence](#licence)

## Documents

- [SPEC.md](SPEC.md): what the system does and why. The source of truth.
- [PLAN.md](PLAN.md): the build plan, phase by phase, with notes on every task and its status
- [TODO.md](TODO.md): everything still open in one place: what waits for the owner, gaps found while building, what to watch
- [CLAUDE.md](CLAUDE.md): commands, layout, and conventions for developers
- [docs/cotton-traceability.md](docs/cotton-traceability.md): the cotton lot prototype (`pnpm demo:cotton`): one lot, gin to mill, each party signing its own step
- [docs/protocol.md](docs/protocol.md): the protocol on its own, for independent implementations (generated from the spec)
- [docs/security.md](docs/security.md): the security checklist: every control, where it is enforced, the test that proves it, and what is still open
- [docs/validation/README.md](docs/validation/README.md): the validation pack an accredited lab needs: user requirements traced to tests, the qualification run (`coa-agent qualify`), and procedure templates
- [CHANGELOG.md](CHANGELOG.md): every release, with whether a lab must run the qualification again
- [docs/runbooks/README.md](docs/runbooks/README.md): the operator's runbooks: deploying, adding a lab, rotating or invalidating a signer, restoring, forcing a transaction through Ethereum, moving to another chain, and incidents
- [docs/policy-explainer.md](docs/policy-explainer.md): state mode and lab shopping in plain language (a draft for the owner's review)
- [docs/research/texas-2027-bills.md](docs/research/texas-2027-bills.md): the Texas bills filed for the 2027 session
- [docs/financials/README.md](docs/financials/README.md): what the system is worth, who would buy it, and every way to sell it, with an interactive page ([docs/financials/financials.html](docs/financials/financials.html))
- [docs/legal/legal-plan.md](docs/legal/legal-plan.md): the legal plan and the questions for counsel
- [docs/legal/client-terms-template.md](docs/legal/client-terms-template.md): the wording a lab adds to its terms so its clients know in advance what becomes public (for a lawyer's review)
- [LICENSE](LICENSE): proprietary, all rights reserved
- Each part's own guide:
  - [apps/api/README.md](apps/api/README.md): the lab's API: sign-in, intakes, COAs, batch references, public endpoints, audit log
  - [apps/worker/README.md](apps/worker/README.md): the anchor worker: the outbox, signing, the seal, monitoring, restore
  - [apps/console/README.md](apps/console/README.md): the lab console staff use
  - [apps/verifier/README.md](apps/verifier/README.md): the public verifier and its configuration
  - [apps/gateway/README.md](apps/gateway/README.md): the production web process
  - [tools/infra/README.md](tools/infra/README.md): staging on Azure, and the owner's setup steps
  - [tools/pyverify/README.md](tools/pyverify/README.md): the independent verifier in Python
  - [packages/core/test-vectors/README.md](packages/core/test-vectors/README.md): the protocol's test vectors
  - [packages/contracts/SLITHER.md](packages/contracts/SLITHER.md): the contract's static analysis
  - [deployments/README.md](deployments/README.md): contract deployment records

## Why it exists

A COA is a PDF. Anyone with a PDF editor can change a number on it, and a shopper, a store, or a regulator holding one has no way to tell. Three things go wrong today:

- **Edited COAs.** A failing potency or contaminant result is changed to a passing one after the lab issued it.
- **Borrowed COAs.** A genuine COA for one batch is attached to a different product.
- **Lab shopping.** A batch that fails at one lab is sent to others until one passes, and only the passing COA is shown.

Verified COA records a fingerprint of every COA, and of every sample when it arrives, on a public blockchain the lab cannot rewrite. Checking a COA compares it with that record.

What a check proves, and what it does not ([SPEC.md](SPEC.md) section 3.3; the verifier says this on every result):

| A verified COA proves | It does not prove |
|---|---|
| The lab's authorized key recorded this exact file and data | That the measurements are accurate |
| It existed no later than the recorded block time | That the product in your hand came from the tested batch |
| It has not been altered since | That the sample was representative of the batch |
| It is current, superseded, or revoked, as of now | That the lab tested everything it received (only what it committed) |
| How many intakes and COAs the lab recorded for the batch | Anything about tests at other labs, unless the state runs state mode |

## How it works

A lab's staff use the console to record each sample when it arrives and to publish its COA. The API writes every change, its audit entry, and a row in an outbox in one database transaction. The anchor worker turns the outbox into transactions on Base, signed by a key that never leaves the cloud key service, and once a day seals everything the lab recorded into Ethereum. Only hashes go on-chain: no results, no names, no files.

Anyone holding a COA checks it with the public verifier, which runs every check in their own browser. It takes the record from the lab's server but trusts none of it: it recomputes every hash and compares it with what the blockchain says, read from two independent providers that must agree. The lab owns its identity on-chain through an admin wallet it holds, so the operator of the service can never forge a lab's past.

### The whole system

```mermaid
flowchart TB
  subgraph LAB["The lab"]
    staff["Lab staff<br/>receiver · publisher · approver"]
    wallet["Issuer admin's own wallet<br/>a Safe or hardware wallet the lab holds"]
    agent["coa-agent: drafts from a watched folder<br/>planned, phase 9"]
  end

  subgraph CLOUD["The operator's service on Azure"]
    subgraph GW["Gateway: one web process, a host each"]
      chost["Console host<br/>the console's files · /api"]
      vhost["Verification host, one per lab<br/>the verifier's files · /verifier.json<br/>/public/v1 · /.well-known"]
      api["API<br/>sign-in with 2FA · intakes · COAs<br/>batch references · audit log"]
    end
    db[("PostgreSQL<br/>records · outbox chain_ops<br/>hash-chained audit log · seals")]
    blob[("Blob Storage<br/>PDFs · proof bundles · sealed secrets<br/>locked, immutable versions")]
    worker["Anchor worker<br/>batches · sends · confirms<br/>seals · monitors · alerts"]
    kv["Key Vault HSM<br/>secp256k1 signing key<br/>never leaves the vault"]
  end

  subgraph CHAINS["Public blockchains: hashes only"]
    base["CoaRegistry on Base<br/>issuers · signers · record hashes<br/>status · batch index"]
    eth["CoaRegistry on Ethereum<br/>seals: one Merkle root<br/>per lab per day"]
  end

  subgraph PUBLIC["Anyone checking a COA"]
    shopper["Shopper, store, or regulator<br/>scans the QR code or drops the PDF"]
    verifier["Public verifier<br/>every check runs in the browser"]
    cli["coa-verify CLI<br/>and pyverify in Python"]
    rpc["Two or more RPC providers<br/>from different companies"]
  end

  state["State batch authority<br/>state mode, optional"]

  staff -->|"record samples, upload PDFs,<br/>approve with a fresh code"| chost
  chost --> api
  agent -.->|"API key"| api
  state -.->|"batch reference proofs"| api
  api -->|"one transaction: the change,<br/>its audit entry, an outbox row"| db
  api -->|"files and bundles"| blob
  worker -->|"takes queued operations"| db
  worker -->|"has each transaction signed"| kv
  worker -->|"recordBatch: record hash, file hash,<br/>batch reference"| base
  worker -->|"daily seal of the lab's logs"| eth
  wallet -->|"registers the issuer, authorizes the<br/>service's signer, sets its metadata"| base
  shopper --> verifier
  verifier -->|"page, record, and PDF<br/>from the lab's host"| vhost
  vhost --> api
  verifier -->|"the same reads at one block;<br/>answers must agree"| rpc
  cli --> rpc
  rpc --> base
  rpc --> eth
```

| Part | What it does | Trusted by a reader? |
|---|---|---|
| Registry contract ([packages/contracts](packages/contracts)) | The public record on Base and Ethereum: issuers, their signers, record hashes, status, and the batch index. No owner, no upgrade, no fees. | It is the authority, through the chain's consensus |
| Protocol library ([packages/core](packages/core)) | Canonical JSON, hashing, schemas, batch references, Merkle trees, proof bundles, and the verification algorithm. Runs in browsers and Node. | Open source; anyone can read it or use [tools/pyverify](tools/pyverify) instead |
| API ([apps/api](apps/api)) | Sign-in, intakes, COAs, files, the audit log, and the public read endpoints | No: everything it returns is checked against the chain |
| Anchor worker ([apps/worker](apps/worker)) | The only part that uses the signing key: sends, confirms, seals, watches the registry, raises alerts | No |
| Lab console ([apps/console](apps/console)) | What staff use: intakes, COAs, corrections, withdrawals, settings, the audit log | Private to the lab |
| Public verifier ([apps/verifier](apps/verifier)) | A static page that runs every check in the reader's browser | Open source, with a reproducible build whose hash is published |
| `coa-verify` ([packages/cli](packages/cli)) | The same checks from a terminal, plus `coa-verify seal` | Open source |
| Gateway ([apps/gateway](apps/gateway)) | The production web process: the API, the console, and the verifier, each on its own host | No |

### The life of one COA

```mermaid
sequenceDiagram
  autonumber
  actor Staff as Lab staff
  participant Console
  participant API
  participant DB as PostgreSQL and outbox
  participant Worker as Anchor worker
  participant Base as Registry on Base
  participant Eth as Registry on Ethereum
  actor Reader as Shopper
  participant Verifier as Verifier in the browser

  Staff->>Console: Sample arrives: record the intake with its lot number
  Console->>API: POST /api/v1/intakes
  API->>API: Batch reference from the lot number, with the lab's VRF key
  API->>DB: Intake, audit entry, outbox row, in one transaction
  Worker->>DB: Take queued operations: up to 50, or once the oldest is 5 s old
  Worker->>Base: recordBatch(intake hash, batch reference), signed in Key Vault
  Base-->>Worker: Receipt, then the block becomes final
  Staff->>Console: Upload the COA PDF, fill in the draft, submit
  Console->>API: POST /api/v1/coas (the PDF and its SHA-256)
  Staff->>Console: Approve, with a fresh second-factor code
  API->>DB: Final record, hashed (SHA-256 of canonical JSON), and an outbox row
  Worker->>Base: recordBatch(COA hash, file hash, batch reference)
  Note over Staff,Base: The COA is issued at approval. Recording takes seconds and never holds it up
  Reader->>Verifier: Scan the QR code: /v/{coaId}
  Verifier->>API: Proof bundle from /public/v1 on the lab's host (the PDF when the reader opens it)
  Verifier->>Base: Read the record at one block, from two providers
  Verifier->>Verifier: Recompute every hash and compare it with the chain
  Verifier-->>Reader: Authentic and current, with the batch's history
  Note over Worker,Eth: Once a day
  Worker->>Base: Read the lab's logs since the last seal
  Worker->>Eth: Record the seal: the Merkle root of those logs
  Verifier-->>Reader: Later checks also show "Sealed into Ethereum"
```

The sample is recorded when it arrives, before any result exists. A COA names its intake, and the verifier checks the intake was on-chain first, so a result cannot be matched to a sample after the fact. The worker ends a batch of transactions before a COA whose intake is in it, so the intake always lands in an earlier block.

### What goes on the blockchain, and what never does

```mermaid
flowchart LR
  subgraph OFF["Kept by the lab's service: private"]
    rec["The COA record, JSON<br/>sample, results, lab, report<br/>+ a 128-bit random nonce"]
    pdf["The PDF, exact bytes"]
    track["Tracking key<br/>e.g. a Metrc tag or a lot number"]
  end
  rec -->|"canonical JSON, then SHA-256"| rh["recordHash"]
  pdf -->|"SHA-256"| fh["fileHash"]
  track -->|"VRF: the lab's BLS key, then SHA-256"| br["batchRef"]
  subgraph ON["On the registry: public, permanent"]
    entry["Record under the lab's issuerId<br/>recordHash → kind · purpose · batchRef<br/>fileHash · supersedes · recordedAt<br/>signer · status"]
  end
  rh --> entry
  fh --> entry
  br --> entry
```

The nonce makes every `recordHash` unguessable, so nobody can confirm a guess about a COA's contents from the chain. The batch reference cannot be computed from a tag number without the lab's key, so nobody can look up a producer's batches. What anyone can see on the chain is how many records each lab makes and when, and how many records share each unnamed batch reference ([SPEC.md](SPEC.md) section 10.3).

| On-chain, for anyone to read | Off-chain, kept by the lab's service |
|---|---|
| Hashes of records and files | The records and PDFs themselves: results, product names, clients. Served only to someone with the COA's link, which carries 128 random bits. |
| Kind (intake, COA, seal), purpose code, time | Which real batch a reference belongs to: known to the lab, and checkable by whoever holds a COA for the batch |
| Status: active, superseded (with the successor's hash), revoked (with a reason code and the hash of the notice) | The withdrawal notice's text, served with the COA |
| The lab's issuer, its signers, the hash of its public details | Staff, users, API keys, the audit log |

### What a record looks like on the chain

Five kinds of record share one registry. Each stores only fingerprints and bookkeeping, never readable data.

```mermaid
erDiagram
    ISSUER ||--o{ SIGNER : authorizes
    ISSUER ||--o{ RECORD : owns
    RECORD ||--o| RECORD : supersedes
    RECORD }o--o| BATCH_REF : "groups under"
    RECORD {
        bytes32 recordHash "key: SHA-256 of canonical JSON"
        bytes32 batchRef "optional, from the lab's VRF key"
        bytes32 fileHash "COA only: the PDF's hash"
        bytes32 supersedes "optional"
        uint recordedAt
        address signer
        enum kind "Intake, Coa, EvidenceRoot, Statement, Seal"
        enum status "current, superseded, revoked, void"
        uint8 purpose
    }
    BATCH_REF {
        bytes32 value "computed only by the lab, deterministic"
    }
```

### Checking a COA

```mermaid
flowchart TB
  how{"How the reader came"}
  how -->|"QR code or link /v/{coaId}"| link["Fetch the proof bundle<br/>from /public/v1 on the lab's host"]
  how -->|"drops the PDF"| file["Hash it on the device<br/>it is never uploaded"]
  how -->|"drops a saved proof bundle"| saved["Use the saved bundle<br/>the lab's server is not needed"]
  file --> lookup["Find the record by the file's hash<br/>under the pinned issuer"]
  lookup -->|"no record that is not void"| nf["NOT_FOUND: no record of this file"]
  lookup --> fetch["Its bundle from the lab,<br/>when the lab's server answers"]
  link --> core
  fetch --> core
  saved --> core
  rpc["Every chain read: one block, from two<br/>RPC providers whose answers must agree"] -.-> core
  core["Core checks<br/>bundle and record schemas · record hash · coaId · issuer<br/>file hash · on-chain record and fields · effective status<br/>issuer binding when resolved from a domain"]
  core -->|"chain unreadable, providers disagree"| err["ERROR: could not check"]
  core -->|"from the lab's API, issued in the last 24 hours,<br/>not on-chain yet"| pend["PENDING: recording in progress"]
  core -->|"a core check fails"| inv["INVALID: does not match the lab's record"]
  core -->|"every core check passes"| status{"Effective status<br/>on-chain"}
  status -->|active| valid["VALID: authentic and current"]
  status -->|superseded| sup["VALID_SUPERSEDED: replaced, with a link"]
  status -->|revoked| rev["REVOKED: withdrawn, with the reason"]
  valid & sup & rev & pend --> ext["Extended checks, shown beside the verdict as warnings, never hidden:<br/>finality · time of issue · the intake and its timing · batch proof<br/>batch history · results consistency · the Ethereum seal"]
```

| Verdict | Shown as |
|---|---|
| `VALID` | Authentic and current |
| `VALID_SUPERSEDED` | Authentic, but replaced by a newer COA, with a link to it |
| `REVOKED` | Withdrawn by the lab, with the reason |
| `PENDING` | Recording in progress: not verified yet. Only for a bundle fresh from the lab's own server, so a forged bundle cannot sit at "pending" forever. |
| `INVALID` | Does not match the lab's record |
| `NOT_FOUND` | A dropped file that is not on record. Byte-for-byte copies only: a re-saved or printed copy will not match. |
| `ERROR` | Could not check: the chain could not be read, or its providers disagree. Never a judgment of the COA. |

The verifier is a static page that anyone can host: no cookies, no analytics, no requests to anyone but the lab's host and the chain's providers, under a strict Content Security Policy, in English and Spanish, and fast on a mid-range phone (a verdict in about 2.2 seconds on slow 4G). Its build is reproducible, and its hash is published so a mirror can prove it serves the same code. The same checks run from a terminal (`coa-verify`) and, independently written, in Python ([tools/pyverify](tools/pyverify)); all three reach the same verdict on every test vector.

### Batch history: one batch, every sample

```mermaid
flowchart LR
  tag["Tracking key<br/>scheme · jurisdiction · id<br/>e.g. lot HEMP-9|LOT-42"] --> norm["Normalized<br/>NFKC, uppercase,<br/>only A-Z 0-9 |"]
  norm --> sign["BLS signature with the<br/>lab's VRF key: sigma"]
  sign --> ref["batchRef =<br/>SHA-256 of sigma"]
  ref --> idx["Registry batch index<br/>batchRef → every record"]
  sign -->|"sigma travels in the bundle<br/>as the batch proof"| verify["A reader's verifier checks sigma<br/>against the lab's published key"]
  verify --> idx
  idx --> hist["Batch history: every intake and COA<br/>for this batch, with purpose, date, status"]
```

- **The lab cannot hide a retest.** The reference is deterministic: every sample of the batch gets the same one, and the reference is fixed the first time a batch is seen, even if the key changes later.
- **A reader can check it.** The bundle carries the proof, and the verifier checks it against the key in the lab's published details, whose hash is on-chain. A missing or wrong proof is shown as a warning: the lab controls the server that supplies it.
- **Outsiders learn nothing.** Track-and-trace tags are sequential, so a plain hash would let anyone count a producer's tests. Without the lab's key the reference cannot be computed.

The reader sees, for example: "This lab recorded 2 samples and 3 COAs for this batch. Of these: 1 replaced." with a timeline of each record's kind, purpose (compliance, retest, R&D, and so on), date, and what became of it. Never the contents of other records. A saved proof bundle shows the same history from the chain alone if the lab's server is down.

### Corrections, withdrawals, and a COA's states

```mermaid
stateDiagram-v2
  [*] --> reserved: reserve a link first, for a QR code printed on the PDF
  [*] --> draft: upload the PDF
  reserved --> draft: upload the PDF
  draft --> submitted: submit, once the profile's rules pass
  submitted --> draft: edit
  submitted --> approved: approve, with a fresh second-factor code
  approved --> recorded: the worker sees it on-chain
  recorded --> approved: a reorganization dropped its block, sent again
  approved --> failed: the registry refuses it
  approved --> superseded: a correction is approved
  recorded --> superseded: a correction is approved
  approved --> revoked: withdrawn
  recorded --> revoked: withdrawn
```

A correction is a new COA that names the one it replaces; the registry marks the old one superseded and the verifier links to the new one. A withdrawal records a reason code and the hash of a notice that explains it. Nothing is ever edited or deleted: the old record stays on the chain and in the batch's history, marked for what became of it. A retest is not a correction: it is a new sample with its own intake and COA, and both stay current in the batch's history.

### Who holds which key

```mermaid
flowchart TB
  subgraph LABKEYS["Held by the lab"]
    admin["Issuer admin<br/>a 2-of-3 Safe on hardware keys<br/>used a few times a year"]
  end
  subgraph SERVICEKEYS["Held by the service, never shown to staff"]
    signer["Signing key, secp256k1<br/>in Key Vault, one per lab<br/>pays gas from a small balance"]
    vrf["VRF key, BLS12-381<br/>in the encrypted secret store<br/>with an offline backup"]
  end
  admin -->|"authorizes, ends, or invalidates"| signer
  admin -->|"sets the hash of the lab's public details,<br/>which list the VRF public keys"| reg["The registry, Base and Ethereum"]
  vrf -->|"makes the batch references<br/>the signing key records"| signer
  signer -->|"records and seals"| reg
```

| Key | Held by | If lost | If stolen |
|---|---|---|---|
| Issuer admin | The lab: a 2-of-3 multi-signature wallet on hardware keys, one kept offline | One lost key changes nothing; losing two freezes signer management, while every record already made stays valid | Any signer the thief authorizes is a public event and the worker alerts on it; recovery is a new issuer, announced by the lab |
| Signing key | Azure Key Vault (HSM), usable only by the worker's identity | Authorize a new one | Invalidate it from the time of compromise and re-attest the genuine records (below) |
| VRF key | The secret store, encrypted, with an offline backup | Restore from the backup, or declare it lost and use a new one | Outsiders could count records per batch; nothing can be forged. Rotate. |

**The lab owns its identity; the operator only borrows a signing key.** The lab's admin can remove the operator's signer at any time. A lab that leaves keeps its issuer, its history, and every COA it ever issued remains verifiable. Staff never handle cryptocurrency.

### When a key is stolen

```mermaid
sequenceDiagram
  participant Thief
  participant Admin as Lab's admin wallet
  participant Reg as Registry
  participant Worker
  Thief->>Reg: Records false COAs with the stolen signing key
  Admin->>Reg: invalidateSigner(stolen key, from the time of compromise)
  Note over Reg: Every action by that key from then on is void.<br/>Void records stay on the chain, marked void.
  Admin->>Reg: setSigner(a new key)
  Worker->>Reg: Re-attest the genuine records from the void window, with the new key
  Note over Reg: Re-attested records keep their original time.<br/>The thief's records stay void for every reader.
```

Nothing is overwritten. A lab cannot stage a "compromise" to make one unwelcome result disappear: the voided record stays in the batch history marked void, the invalidation is a public event, and the original entry is already sealed into Ethereum ([SPEC.md](SPEC.md) section 7.3, threat T23).

### The Ethereum seal

```mermaid
flowchart LR
  subgraph BASE["Base: the records chain"]
    d1["Day 1: the lab's logs<br/>blocks 100 to 900"]
    d2["Day 2: the lab's logs<br/>blocks 901 to 1700"]
  end
  subgraph ETH["Ethereum: the seal chain"]
    s1["Seal 1<br/>root of day 1's logs"]
    s2["Seal 2<br/>root of day 2's logs<br/>prev = hash of seal 1"]
  end
  d1 -->|"Merkle root"| s1
  d2 -->|"Merkle root"| s2
  s1 --> s2
  s2 --> proof["A COA's bundle gets a seal proof:<br/>its log, its position, the path to the root"]
  proof --> shown["The verifier shows<br/>Sealed into Ethereum"]
```

Base is fast and cheap but younger; Ethereum is slower, costlier, and the most secure. Once a day the worker seals everything the registry logged for the lab into Ethereum: one transaction, the Merkle root of the day's logs, chained to the previous seal. A COA can then be proven from Ethereum alone, and if Base were ever lost or rewritten, the lab's whole history could be replayed from the seals and their published leaf lists. Anyone can rebuild a seal's root from Base and compare (`coa-verify seal`), and a regulator or auditor can seal a lab's logs independently under its own issuer. A record waiting 48 hours for a seal raises a critical alert.

### State mode: every lab, one batch

```mermaid
flowchart LR
  auth["The state's batch authority<br/>one VRF key for the jurisdiction"]
  labA["Lab A<br/>tests lot 77 first: fails"]
  labB["Lab B<br/>tests the same lot: passes"]
  labA -->|"asks for the reference"| auth
  labB -->|"asks for the reference"| auth
  auth -->|"the same reference to both,<br/>however the lot is typed"| refs["One batch reference"]
  labA -->|"records the sample and COA"| reg["Registry<br/>batchIssuers: Lab A, Lab B"]
  labB -->|"records the sample and COA"| reg
  refs --> reg
  reg --> page["Lab B's COA, checked by the state's verifier:<br/>Labs recorded 2 samples and 2 COAs<br/>for this batch, at 2 labs"]
```

Today each lab's batch history covers only that lab. If a state runs one batch-reference key for all its licensed labs ([SPEC.md](SPEC.md) section 14.1), every lab gets the same reference for the same batch, and a COA's batch history shows every lab that tested it: lab shopping made visible as it happens. Only counts and dates are shown, never another lab's results, and the results never leave the labs. The state's verifier takes the state's key only from a document whose hash is on-chain, so no website can substitute one. `pnpm present --policy` runs it with two fictional labs; [docs/policy-explainer.md](docs/policy-explainer.md) explains it in plain language.

### Beyond cannabis: a cotton lot

Nothing in the protocol is specific to cannabis. As a prototype, `pnpm demo:cotton` follows one fictional lot of upland cotton from gin to mill on a local chain. The gin, the classing office, the warehouse and the mill each sign their own step with their own key, all under one lot reference, and `coa-verify` checks the HVI classing certificate. It uses the protocol as it is: HVI values are analytes in an `other` panel, and cotton fields ride in `ext`. A second prototype, `pnpm demo:cotton-network`, makes every party an issuer of its own, joined by a lot authority that hands out the one lot reference, and reads the lot's history across all four. The classing office also commits to each bale in one Merkle root, so a single bale's file and proof can be checked against the certificate, in code and on the verifier's `/bale` page. See [docs/cotton-traceability.md](docs/cotton-traceability.md).

```mermaid
flowchart LR
    GIN["Gin<br/>lot receipt<br/>(intake)"] --> CL["Classing office<br/>HVI certificate<br/>(COA)"]
    CL --> WH["Warehouse<br/>custody receipt<br/>(intake)"]
    WH --> MILL["Mill<br/>receipt<br/>(intake)"]
    GIN & CL & WH & MILL -->|"one lot reference"| REG[("Registry on Base")]
    REG --> V["coa-verify:<br/>certificate plus the lot's<br/>whole history"]
```

```mermaid
sequenceDiagram
    autonumber
    participant Gin
    participant Cls as Classing office
    participant Wh as Warehouse
    participant Mill
    participant Reg as Registry
    participant Ver as coa-verify
    Gin->>Reg: record(intake, lot ref)
    Cls->>Reg: record(COA with HVI values, lot ref)
    Wh->>Reg: record(intake, lot ref)
    Mill->>Reg: record(intake, lot ref)
    Ver->>Reg: read lot history and the COA
    Reg-->>Ver: four records, signers authorized, COA current
    Ver-->>Ver: recompute hashes from the PDF and record
    Ver-->>Gin: VALID, with all four steps listed
```

What the prototype checks, every verdict from the real verifier:

```mermaid
flowchart TB
    S["Classing certificate"] --> V1["From its link: VALID<br/>lot history lists 4 steps"]
    S --> V2["PDF checked by file: VALID"]
    S --> V3["PDF with one HVI value changed:<br/>NOT_FOUND"]
    S --> V4["Re-class supersedes it:<br/>first is VALID_SUPERSEDED,<br/>both stay listed"]
    S --> V5["Issued against the wrong lot,<br/>withdrawn: REVOKED"]
```

In `pnpm demo:cotton` all four parties are signers under one issuer and records are per lot. `pnpm demo:cotton-network` goes further: each party is its own issuer under a shared lot-ID authority, every party commits to its bales under a Merkle root of its own, the authority vouches for who belongs to the lot, and the public verifier can check one bale. The schema has a cotton vocabulary (matrix, HVI panel, party roles, bale ID, bale record), a protocol change made before launch.

```mermaid
flowchart LR
    NOW["First prototype:<br/>one issuer, four signers,<br/>lot-level records"] --> N1["Each party its own issuer<br/>shared lot-ID authority<br/>cross-party lot view (done)"]
    N1 --> N2["Bale-level proofs<br/>a Merkle root per party,<br/>verify this bale (done)"]
    N2 --> N3["Cotton vocabulary in the schema<br/>(done: spec, vectors,<br/>both verifiers)"]
    N3 --> N4["Hosted onboarding for small<br/>gins and warehouses"]
```

## The code

A pnpm monorepo in TypeScript 7, plus the contract in Solidity and an independent verifier in Python. Everything is proprietary, all rights reserved ([LICENSE](LICENSE)). The protocol, the contract, the chain client, the CLI, the verifier, and the Python verifier are built so they can be published later, which would let anyone check a certificate without the vendor; they never import the service's packages ([CLAUDE.md](CLAUDE.md), ground rule 9). Whether and when to publish them is the owner's decision (spec O2).

```mermaid
flowchart BT
  subgraph OPEN["Publishable later: kept free of the service code"]
    core["packages/core<br/>the protocol"]
    contracts["packages/contracts<br/>CoaRegistry.sol"]
    chain["packages/chain<br/>registry client"]
    cli["packages/cli<br/>coa-verify"]
    verifier["apps/verifier<br/>public verifier"]
    py["tools/pyverify<br/>Python, standard library only"]
  end
  subgraph PROP["Proprietary"]
    db["packages/db<br/>schema, migrations"]
    api["apps/api"]
    worker["apps/worker"]
    console["apps/console"]
    gateway["apps/gateway"]
    agent["apps/agent<br/>planned"]
  end
  chain --> core
  cli --> chain
  verifier --> chain
  db --> core
  api --> chain
  api --> db
  worker --> chain
  worker --> db
  console --> api
  console --> verifier
  gateway --> api
  gateway --> console
  gateway --> verifier
  agent --> core
```

| Directory | What is there |
|---|---|
| [packages/core](packages/core) | The protocol: canonical JSON, SHA-256, record and bundle schemas (zod, with generated JSON Schema), batch references (BLS12-381), Merkle trees, seals, and the verification algorithm. No Node built-ins: it runs in the browser. |
| [packages/contracts](packages/contracts) | [CoaRegistry.sol](packages/contracts/contracts/CoaRegistry.sol) with Hardhat 3 tests in Solidity and TypeScript, gas snapshots, and Slither |
| [packages/chain](packages/chain) | The registry client: reads from several RPC endpoints at one block that must agree, and the writer behind a `Signer` interface |
| [packages/cli](packages/cli) | `coa-verify`: verify a link, file, or bundle; `coa-verify seal` |
| [packages/db](packages/db) | PostgreSQL schema and migrations with row-level security, PGlite for development, storage drivers (filesystem, S3, Azure Blob), the secret store |
| [apps/api](apps/api) | The API (Hono) |
| [apps/worker](apps/worker) | The anchor worker, its key-service signers, monitoring, and `chain:reconcile` |
| [apps/console](apps/console) | The lab console (React and Vite) |
| [apps/verifier](apps/verifier) | The public verifier (React API on Preact, Vite) |
| [apps/gateway](apps/gateway) | The production web process |
| [apps/agent](apps/agent) | The lab agent (phase 9) |
| [tests/e2e](tests/e2e) | Browser tests against the whole local stack, and `pnpm present` |
| [tools/pyverify](tools/pyverify) | The Python verifier |
| [tools/infra](tools/infra) | Staging on Azure: the Bicep template, the container images, the runbook |
| [scripts](scripts) | The demo, the licence check, the protocol document generator |

## Where it runs

Production and staging run on Azure (owner decision O4): one Container App for the web process (the API, the console, and every lab's verifier, each on its own host), exactly one for the worker, PostgreSQL Flexible Server, Blob Storage with immutable versions, and Key Vault with an HSM-backed signing key per lab that only the worker can use. Deployment is from GitHub Actions with OpenID Connect, so no cloud password is stored. Staging costs roughly $30 to $55 a month. Every resource is in a tested Bicep template; [tools/infra/README.md](tools/infra/README.md) has a diagram and the owner's setup steps. AWS (KMS and S3) is also supported by the code.

## Requirements

- Node.js 24
- Python 3.13 (for [tools/pyverify](tools/pyverify))
- git

No Docker and no WSL are needed. Development uses Hardhat's built-in network, PGlite, filesystem storage, and a local signer. Everything works on Windows 11.

## Getting started

```sh
corepack enable        # on Windows without admin rights, see CLAUDE.md
pnpm install
pnpm test              # every package's tests
pnpm demo:cotton       # one fictional cotton lot, gin to mill, each party signing its own step (docs/cotton-traceability.md)
pnpm demo:cotton-network  # the same lot with every party its own issuer, joined by a lot authority
pnpm demo              # a local chain, a fictional lab, and coa-verify through every change of state
pnpm present           # the whole system in a browser, for showing people (below)
```

[CLAUDE.md](CLAUDE.md) lists every command: lint, typecheck, build, the licence check, and the dev servers.

## Showing it to someone

`pnpm present` runs everything on this computer: a local blockchain with the registry, a fictional lab with its API and anchor worker, and the public verifier. It opens a presenter page at http://localhost:8800/present with:

- an example COA for each outcome, each with its QR code and link: genuine and current, corrected by a later COA, the correction itself, withdrawn by the lab, and altered on the lab's server after recording;
- a button that issues a new COA live: the verifier shows "Recording in progress", then "Authentic and current" about 10 seconds later, once the worker has recorded it;
- two PDFs to drop into the verifier: the genuine COA (found on the blockchain) and the same file with one number changed (not on record);
- the lab console at http://localhost:8801, with a demo login printed in the terminal.

On the laptop, open a link and use the browser's device toolbar (F12, then Ctrl+Shift+M) for the phone view. `pnpm present --phone` makes the demo reachable from real phones through a temporary public HTTPS address (a Cloudflare quick tunnel; install `cloudflared` first, e.g. `winget install --id Cloudflare.cloudflared`). Anyone with that address can open the verifier while it runs; the data is fictional, and the presenter page and its button answer only on the laptop itself. Phones need HTTPS because the verifier accepts plain HTTP only for `localhost` (spec 6.5). Press Ctrl+C to stop; nothing is kept.

`pnpm present --policy` adds state mode in miniature: a fictional regulator makes every lab's batch references, a second fictional lab tests one lot first and fails it, and the demo lab then tests the same lot. That COA's batch history shows both labs, with counts and dates and never the other lab's results. A second local chain stands in for Ethereum, and the lab seals into it every minute, so a minute or two after a COA is recorded its page says "Sealed into Ethereum".

## Tests

`pnpm test` runs everything, and CI runs it on Windows and Linux on every push:

- **Protocol:** unit tests and committed test vectors ([packages/core/test-vectors](packages/core/test-vectors)) that every implementation must match; a change to a vector is a protocol change.
- **Contract:** Hardhat tests in Solidity and TypeScript, invariants, gas snapshots with targets, and Slither.
- **Service:** the API and the worker against a real local chain, through every scenario with failures injected (the chain unreachable, a duplicate submission, a bad operation in a batch, the worker killed mid-batch, a reorganization, a stolen key), with `coa-verify` giving the verdict a reader would get. On Linux, the same against real PostgreSQL, including two workers on one database.
- **Browser:** Playwright against the whole local stack (three labs, four local chains): every verdict on a phone-sized screen, the console from an empty organization to a verified COA, state mode, accessibility (axe, WCAG 2.2 AA), the Content Security Policy, and the phone-speed budget.
- **Independent:** the Python verifier reaches the same verdict as the TypeScript one on every vector.
- **Infrastructure:** the Bicep template compiled with a pinned release and its security properties checked; CI also builds and starts both container images.

```mermaid
flowchart LR
    PUSH["push or pull request"] --> L["lint and typecheck"]
    L --> T["pnpm test<br/>protocol, contract, service,<br/>browser, Python verifier"]
    T --> D["pnpm demo<br/>and pnpm demo:cotton"]
    D --> B["build verifier,<br/>agent, container images"]
    PUSH --> SEC["Security workflow:<br/>secret scan, dependency audit,<br/>contract static analysis"]
    B --> OK["green: can merge"]
    SEC --> OK
```

## Status

As of 2026-12-16 (release v0.10.1; the repository is public, with all rights reserved; nothing is deployed and there are no customers yet):

```mermaid
flowchart LR
    P0["Phases 0 to 3<br/>protocol, contract,<br/>CLI, walking skeleton"]:::done --> P4["4 to 7<br/>service, verifier,<br/>console, batch history"]:::done
    P4 --> P9["9<br/>evidence, agent,<br/>audit packages"]:::done
    P9 --> P8["8<br/>public test networks<br/>waits on owner accounts"]:::wip
    P8 --> P10["10<br/>hardening"]:::wip
    P10 --> P11["11<br/>launch"]:::todo
    P11 --> P12["12<br/>state mode in full"]:::todo
    classDef done fill:#dcfce7,stroke:#15803d,color:#14532d
    classDef wip fill:#fef3c7,stroke:#b45309,color:#451a03
    classDef todo fill:#e5e7eb,stroke:#6b7280,color:#1f2937
```

The list below is as of 2026-12-16; PLAN.md is the full record.

- **Done:** the protocol library, the registry contract, the `coa-verify` CLI and a Python verifier, and a walking skeleton that runs the whole flow on a local chain (phases 0 to 3).
- **Done:** phase 4, the service: the database, sign-in with a second factor, the hash-chained audit log, intakes, COAs (upload, approve, supersede, revoke, QR artwork, proof bundles), the public endpoints, and the anchor worker that records approved records on-chain. End-to-end tests run the API, the worker, a local chain, and `coa-verify` through every scenario, with failures injected.
- **Done:** phase 5, the public verifier: a page that checks a COA in the visitor's own browser against the blockchain, by link or by dropping in the PDF (never uploaded), in English and Spanish, with batch history, a PDF viewer, strict security headers, a phone-speed budget, and a reproducible build whose hash is published. It also has a page to check one bale of a lot, from its proof file.
- **Done:** phase 6, the lab console: sign-in with an authenticator app; intakes and COAs following the lab's state rules, with a preview drawn by the verifier itself; corrections and withdrawals; QR codes, print sheets, and stamped PDFs; a dashboard with alerts; settings for staff, API keys, and the lab's details, with the changes only the lab's own wallet can make prepared for it and confirmed from the chain; and the audit log with export. A browser test takes an empty organization to a verified COA using only the console and the verifier.
- **Done:** phase 7, batch history: the lab's batch reference keys are kept encrypted, backed up offline, replaced, or declared lost without splitting a batch's history; readers see every sample and COA recorded for a batch with its purpose and what became of it, from the chain alone if the lab's server is down; tests show a lab cannot hide a retest and the chain gives nothing away about which batch is which.
- **In progress:** phase 8, public test networks. Done: the production signer (Azure Key Vault, or AWS KMS), the daily Ethereum seal with `coa-verify seal`, monitoring and alerts that reach the operator, the backup and restore rehearsal with the tool that rebuilds chain state, and the two-lab policy demo. Staging on Azure is prepared up to the owner's part (the Bicep template, the container images, the deploy workflow). Waiting on the owner: the Azure subscription and a domain, the RPC providers, the licence decision, deployment to the test networks, and the three-day soak test. The owner's review of the console (checkpoint 2) is deferred and still open, and the policy explainer awaits the owner's review.
- **Done:** phase 9, evidence of raw data, the lab agent, and audit packages (2026-11-17): the end-to-end scenario passes, and a COA verifies by replay with the records chain never read.
- **In progress:** phase 10, hardening. Done: a test for every threat with a defence (P10.1), the independent Python verifier (P10.2), the security checklist with dependency and secret scanning in CI (P10.3), the validation pack (P10.6), and the re-read of every cited rule (P10.10). Done up to the owner's part: P10.4 (the contract's independent review), P10.5 (the Spanish review), P10.7 (the forced-inclusion rehearsal on the test networks), and P10.8 (the legal review of the client terms). The owner's: ASTM D8558-25 (P10.9). CI is green again on Windows and Linux.
- **Also built, outside the numbered phases:** a cotton traceability prototype (`pnpm demo:cotton`, `pnpm demo:cotton-network`, and the verifier's `/bale` page): every party its own issuer, joined by a lot authority, down to one bale. Released in v0.10.0 and v0.10.1; see [docs/cotton-traceability.md](docs/cotton-traceability.md).
- **Done:** phase 12, state mode and transparency (2026-12-17, releases 0.12.0 to 0.12.4): the regulator's list of licensed labs and the check that reads it, the batch-reference authority as a service, the regulator's report from the chain (`coa-verify report`), monthly transparency reports with a commitment nothing can be left out of, and brand acknowledgments. Each is a `Statement` the issuer records and serves, and each is believed only if the chain says so. The regulator's report is also a live console behind a password (`coa-verify console`), and the authority's keys can be sealed under a master key (0.12.5, 0.12.6). What it does not do is in [TODO.md](TODO.md).
- **Then:** phase 11 (launch on mainnet).

See [PLAN.md](PLAN.md) for every task.

## Licence

Proprietary. Copyright (c) 2026 William Brooks Parker. All rights reserved; see [LICENSE](LICENSE). No part is licensed for use, copying, or distribution without a written agreement. The publishable parts may later be released under an open-source licence; that is the owner's decision (spec O2), and the legal plan is in [docs/legal/legal-plan.md](docs/legal/legal-plan.md).
