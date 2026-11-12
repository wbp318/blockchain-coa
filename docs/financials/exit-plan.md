# Every way to sell it

> Part of [the financials](README.md). Not legal, tax, or investment advice. The legal points below are questions for a lawyer (spec owner input O6), not answers. Price ranges are judgments from [valuation.md](valuation.md), not offers.

The goal is to sell the finished system to whoever will pay what it is worth, in any industry and any country. It was designed first for cannabis and hemp labs, but nothing in it is specific to cannabis: it proves that a certificate of analysis or test certificate is the issuer's genuine, current document, and how many times a batch or lot was tested. That fits pharmaceutical ingredients, dietary supplements, food, steel and metals, aerospace and other industrial parts, chemicals, environmental testing, and agriculture as well as cannabis and hemp ([market.md](market.md)). So it can be sold whole, in parts, by industry, by country, or as a licence, and to very different buyers.

## What "complete" means

The plan's twelve phases end with the system live on Base and Ethereum mainnet ([PLAN.md](../../PLAN.md)). For a sale, "complete" is:

| Phase | What it adds | Why a buyer cares |
|---|---|---|
| 1 to 8 (built) | The protocol, the contract, the service, the console, the verifier, batch history, the Ethereum seal, monitoring, restore, the policy demo | The product works end to end and is tested |
| 9 | Raw-data evidence, the lab agent, audit packages, replay without the records chain | Auditors and regulators can check everything; the system survives the loss of Base |
| 10 | A test for every threat, a second implementation that agrees on everything, a security checklist, an independent contract review, a validation pack | Diligence: a buyer's engineers and lawyers find what they need |
| 11 | Mainnet deployment, a first issuer live, the go-live checklist | It is running for real, not a demo |
| 12 | State mode, transparency reports, brand acknowledgments | The regulator and brand products that make it more than a lab tool |

A buyer pays most once phase 11 is done and at least one issuer uses it in production. Every phase after 8 raises the floor price; the first real user raises it most ([valuation.md](valuation.md)).

## First: protect what is for sale

```mermaid
flowchart LR
  a["Form a company<br/>assign all IP to it"] --> b["Patent question<br/>before any public disclosure"]
  b --> c["Proprietary for now, O2<br/>publish only after the patent question"]
  c --> d["Trademark search<br/>for the product name"]
  d --> e["Data room<br/>ready before the first call"]
```

1. **A company that owns everything.** Form an entity, likely a Louisiana LLC since the owner is domiciled in East Carroll Parish, or a Delaware corporation if venture money comes first, as counsel (Ellender & Ellender, Mer Rouge) and an accountant advise. Then assign everything built to it in writing: code, specification, protocol, domain, accounts. Buyers buy from companies. The full legal plan is [docs/legal/legal-plan.md](../legal/legal-plan.md).
2. **The patent question, now.** The repository is private, so nothing has been published yet. Patents protect inventions only if filed before, or within a short grace period after, public disclosure (in the United States, one year after the inventor's own disclosure; most other countries allow none). The first public disclosures on the plan are near: verifying the contract's source on a block explorer (P8.4), publishing the open-source parts (O2), and any public demonstration. Ask a patent attorney whether anything here is patentable (for example the intake commitment before results, batch references that hide the batch, or the cross-lab state mode) **before** any of those. A provisional application is a modest cost and keeps the option open for a year. Even a pending application adds to a sale price.
3. **The open-source decision (O2), decided for now.** Everything is proprietary, all rights reserved ([LICENSE](../../LICENSE)), and every package says so. Publishing the protocol and verifier later builds trust, since anyone can check a certificate without the vendor, but a buyer cannot then buy exclusivity over those parts. Keep it private until a buyer is found and let the buyer choose, or publish the protocol as a standard to attract buyers while keeping the service private, after the patent question is settled.
4. **Ownership of AI-written code.** The code was written with an AI model from a specification the owner directed. US copyright protects only human authorship (the Copyright Office's guidance; the federal appeals court in Washington, Thaler v. Perlmutter, 2025). Value that does not depend on copyright: the private service as a trade secret, the specification and protocol as the owner's work, any patent, the brand and domain, customer contracts, and the owner's knowledge. A buyer's lawyer will ask; have the answer ready.
5. **A trademark.** "Verified COA" is a working name and probably too descriptive to register. Choose a name that can be protected before the buyer's lawyers look.
6. **The data room** (below).

## All the ways to sell it

```mermaid
flowchart TB
  sys(("The finished system"))
  subgraph WHOLE["Sell it whole"]
    w1["Strategic buyer<br/>testing major, LIMS, quality software,<br/>trust services, traceability, cannabis tech"]
    w2["Financial buyer<br/>private equity add-on, search fund"]
    w3["Marketplace or broker<br/>small software sales"]
    w4["Auction<br/>an M&A adviser runs a process"]
  end
  subgraph PARTS["Sell it in parts"]
    p1["Exclusive licence by industry<br/>cannabis to one buyer, pharma to another"]
    p2["Exclusive licence by country or region"]
    p3["The protocol to a standards body or consortium,<br/>the service to a company"]
    p4["Brand, domain, and customers separately"]
  end
  subgraph LICENSE["License it, keep it"]
    l1["White label or OEM<br/>inside a LIMS or quality platform"]
    l2["Royalty per certificate"]
    l3["Self-hosted enterprise licence<br/>plus support"]
    l4["Source-code licence"]
  end
  subgraph PARTNER["Partner"]
    pa1["Joint venture with a testing major"]
    pa2["Reseller deals: accreditation bodies,<br/>lab groups, industry associations"]
    pa3["Government: state mode,<br/>directly or under a prime contractor"]
  end
  subgraph GROW["Grow, then sell"]
    g1["Operate it: issuers, brands, contracts<br/>sell on recurring revenue"]
    g2["Raise money, or a strategic minority stake<br/>with a right of first refusal"]
    g3["Grants for non-cannabis uses"]
  end
  sys --> WHOLE
  sys --> PARTS
  sys --> LICENSE
  sys --> PARTNER
  sys --> GROW
```

### Sell it whole

| Avenue | Who | What they pay for | Typical structure | Range (judgment) | Time | First step |
|---|---|---|---|---|---|---|
| **Strategic sale to a company with customers** | A testing major, a LIMS vendor, a quality or supplier-compliance software company, a trust-services (PKI) company, a traceability platform, a cannabis compliance vendor ([buyers.md](buyers.md)) | Revenue it can add by selling this to customers it already has, and time saved | Cash at closing, often with an earn-out and a consulting term | **$0.5M to $3M** for the finished system with no customers; more with a pilot or with a buyer whose customer base is large | 3 to 6 months | A warm introduction to corporate development; the seven-minute demo |
| **Financial buyer** | Private equity firms building a compliance or lab software group; search funds | Revenue and profit only | Cash, earn-out | Little before revenue; 2x to 5x revenue after | 2 to 4 months | Only once there is recurring revenue |
| **Marketplace or broker** | Buyers on small-software marketplaces and broker lists | Revenue and profit | Asset purchase; holdbacks and seller financing are common | Low before revenue; 2x to 4x profit after | 1 to 3 months | List once there is revenue; the fallback |
| **Auction run by an adviser** | Several strategic buyers at once | Competition sets the price | Letter of intent, exclusivity, diligence | The top of each buyer's range | 4 to 8 months | Worth it once the system is live; an adviser takes a success fee |

### Sell it in parts

The same system can be sold more than once if each buyer gets a different field. This is often worth more than a single sale, because each buyer pays for its own market.

| Avenue | How | Range (judgment) | Watch for |
|---|---|---|---|
| **Exclusive licence by industry (field of use)** | One buyer gets cannabis and hemp; another pharmaceutical ingredients; another metals; another supplements and food. Each pays an upfront fee and a royalty | $100k to $750k upfront per field, plus 8% to 25% of what each licensee earns from it; about **$1.6M** of present value for three fields in the middle case ([valuation.md](valuation.md)) | Defining fields precisely; who improves the core and who owns the improvements |
| **Exclusive licence by region** | North America, Europe, Asia to different partners | Similar per region | Certificates cross borders; overlapping customers |
| **The protocol as a standard, the service as a product** | Give or sell the protocol to a standards body or industry consortium (ASTM, an accreditation body, a pharma or steel industry group); sell the hosted service to a company | The service sells for more once the protocol is a standard | Keep the service's advantages (operations, state mode, brand) |
| **Brand, domain, customers** | Separately from the code, to whoever has the most use for them | Small alone; adds to any deal | |

### License it and keep it

| Avenue | How | Range (judgment) | Watch for |
|---|---|---|---|
| **White label or OEM inside another product** | A LIMS or quality platform offers "verifiable certificates" to its customers under its own name | $50k to $250k upfront, plus 15% to 30% of what its customers pay | Minimum annual payments; who supports the end customer |
| **Royalty per certificate** | A fee for every certificate recorded through a partner | A few cents to a dollar a certificate, by industry | Audit rights; volumes are what the partner reports |
| **Self-hosted enterprise licence** | A large testing group or manufacturer runs it on its own cloud | $50k to $300k a licence, plus about 20% a year for support | Support load; versions in the field |
| **Source-code licence** | A buyer gets the code to build on, without exclusivity | $50k to $250k | Competing with yourself |

### Partner

| Avenue | How | Range (judgment) | Watch for |
|---|---|---|---|
| **Joint venture with a testing major** | The partner brings labs and customers; you bring the system and run it | A share of a larger business | Control, exit rights, valuation of what each brings |
| **Reseller and referral deals** | Accreditation bodies, lab groups, LIMS vendors, industry associations refer or resell for 15% to 30% | Revenue, not a lump sum | Reseller conflict; who owns the customer |
| **Government** | State mode for a cannabis regulator, sold directly or as a subcontractor to a government software company; or industry-funded through a per-certificate fee set by rule | $150k to $500k a year a contract ([business-model.md](business-model.md)) | Procurement takes months; incumbents such as Metrc; protests |

### Grow, then sell

| Avenue | How | Range (judgment) | Watch for |
|---|---|---|---|
| **Operate it** | Sign issuers in several industries, brands, and contracts; sell on recurring revenue | **$6.4M to $10.6M** in the base case in year five, $22M to $34M in the strong case ([valuation.md](valuation.md)) | Years of running a company; the money to get there |
| **Raise a seed round** | Sell a share of the company to investors | Pre-seed and seed valuations of about $10M to $15M are typical for software teams with traction ([buyers.md](buyers.md)); far less without | Dilution; investors expect growth, not an early sale |
| **Strategic minority investment** | A likely buyer invests for a stake and a right of first refusal or first look at a sale | $250k to $2M | A right of first refusal can scare other buyers away; prefer a right of first look |
| **Grants** | Base builder grants (small, retroactive); SBIR and STTR for uses outside cannabis, such as pharmaceutical ingredient or steel certificate verification (federal programs exclude cannabis-related work) | Thousands to low hundreds of thousands of dollars | Federal grants come with reporting; cannabis is excluded federally |

## Which first

```mermaid
flowchart TB
  q1{"Is a strategic buyer<br/>ready to talk now?"}
  q1 -->|yes| s1["Run a sale process with<br/>two or three buyers at once"]
  q1 -->|no| q2{"Can one issuer pilot it<br/>within three months?"}
  q2 -->|yes| s2["Pilot, then sell<br/>the price goes up most here"]
  q2 -->|no| q3{"Do different industries<br/>have different likely buyers?"}
  q3 -->|yes| s3["License by industry:<br/>several smaller deals"]
  q3 -->|no| s4["Sell the asset, or OEM it<br/>inside a LIMS or quality platform"]
```

**The recommendation:** finish phases 9 to 11 (live on mainnet, contract reviewed), get one real issuer using it (a cannabis or hemp lab, a supplement maker, or a pharmaceutical supplier), and then run a sale process with two or three buyers from different groups in [buyers.md](buyers.md) at once. If the best offers come from buyers in different industries, sell exclusive field-of-use licences instead of the whole. Use a marketplace only as the fallback.

## What raises the price, in order

```mermaid
flowchart LR
  m1["Patent filed<br/>or option kept"] --> m2["Phases 9 to 11 complete<br/>live on mainnet"]
  m2 --> m3["Contract reviewed<br/>by an independent auditor"]
  m3 --> m4["One real issuer<br/>in production"]
  m4 --> m5["Letters of intent<br/>from more issuers"]
  m5 --> m6["A rule, standard, or<br/>regulator that names it"]
  m6 --> m7["Paying customers<br/>in two industries"]
```

| Milestone | The doubt it removes |
|---|---|
| A patent filed, or the option kept | "Anyone can copy it" |
| Phases 9 to 11 complete | "It is a demo, not a product" |
| An independent contract review | "The contract could be wrong, and it is immutable" |
| One real issuer | "Nobody wants this" |
| Letters of intent | "Sales will be slow" |
| A rule or standard that names verifiable certificates | "It is optional, so customers will drop it" |
| Customers in two industries | "It only works for cannabis" |

## The data room

Most of it exists already, because the repository was built to be handed over ([SPEC.md](../../SPEC.md) section 5.1):

| Item | Where it is |
|---|---|
| What it does and why | [SPEC.md](../../SPEC.md), [README.md](../../README.md) |
| How it was built, task by task | [PLAN.md](../../PLAN.md), the git history (one commit per task) |
| Proof it works | `pnpm test`; CI green on Windows and Linux; the browser tests; `pnpm present` |
| The protocol, for anyone to implement | [docs/protocol.md](../protocol.md), [packages/core/test-vectors](../../packages/core/test-vectors), [tools/pyverify](../../tools/pyverify) |
| Third-party licences | `pnpm check:licenses` against [license-policy.json](../../license-policy.json) |
| No secrets in the repository | The ground rules in [CLAUDE.md](../../CLAUDE.md); one GitGuardian alert, a false positive (Azure's public role ID) |
| How to run it | [tools/infra/README.md](../../tools/infra/README.md), [apps/worker/README.md](../../apps/worker/README.md) |
| What it fits beyond cannabis | [market.md](market.md) |
| Costs to date | To prepare: AI subscription, Azure, domain |
| Customers, pilots, letters of intent | To get: the most valuable page in the room |
| Company documents, IP assignment, any patent filing | To prepare with a lawyer |

## How a sale runs

```mermaid
flowchart LR
  prep["Prepare<br/>company, IP, patent question,<br/>data room, demo"] --> list["Shortlist buyers<br/>two or three groups"]
  list --> reach["Approach<br/>warm introductions first"]
  reach --> nda["NDA, then a demo<br/>pnpm present --policy"]
  nda --> loi["Letter of intent<br/>price, structure, exclusivity"]
  loi --> dd["Diligence<br/>code, IP, contracts, finances"]
  dd --> close["Purchase or licence agreement<br/>and closing"]
  close --> trans["Transition<br/>handover, perhaps a consulting term"]
```

Three to six months from the first approach to closing is typical for a small software sale. Run several buyers at once, since competition is what lifts the price, and give exclusivity only at a signed letter of intent with a short window. Demonstrate under a non-disclosure agreement until the patent question is settled.

**Deal structures to expect:**

| Structure | When | Watch for |
|---|---|---|
| Asset purchase, cash at closing | A strategic buyer wants the technology | A clean exit; usually the lowest headline price |
| Cash plus an earn-out | The buyer doubts adoption | Targets you cannot control after the sale |
| Cash plus a consulting term | The buyer needs the owner's knowledge | The length and the hours |
| Licence plus royalty | A LIMS vendor, a testing major, or several industries | Exclusivity, minimum royalties, audit rights |
| Stock in the buyer | The buyer is a startup | That stock may be hard to sell |

## Sell or keep

| Question | If yes, lean toward |
|---|---|
| Is a strategic buyer offering a price you would take today? | Selling |
| Do buyers in different industries each want it? | Licensing by field of use |
| Is a well-funded company about to ship the same thing? | Selling or licensing, soon |
| Can you get a real issuer within three months? | Pilot first, then sell |
| Do you want to run a company with customers and on-call duties? | Operating, then selling |

The spec's warning applies to every route ([SPEC.md](../../SPEC.md) section 2.2): earlier blockchain certificate products did not fail on their cryptography. They failed because issuers did not adopt them and regulators did not care. A buyer pays for evidence that this one will be used.
