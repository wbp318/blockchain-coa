# What it is worth

> Part of [the financials](README.md). Estimates as of 12 November 2026, built from public deal data ([buyers.md](buyers.md)), the markets in [market.md](market.md), and the revenue cases in [business-model.md](business-model.md). A valuation of a system with no customers is a range with a reason, not a number. Not investment advice; a formal valuation for a sale, a tax filing, or a raise needs a professional. Every model here is interactive, with a spinning tornado of what moves it, in [financials.html](financials.html).

## The short answer

The goal is to sell the finished system to whoever will pay what it is worth, in any industry ([exit-plan.md](exit-plan.md)). What it could bring depends on how it is sold:

| Avenue | What it could bring | Basis |
|---|---|---|
| **Today**, as is (built through phase 8, no customers) | **$150,000 to $600,000** to a strategic buyer; $50,000 to $200,000 in a quick or financial sale | Cost to rebuild, discounted because AI makes rebuilding cheaper (method 1) |
| **Finished**, the asset alone (all 12 phases, on mainnet, contract reviewed) | **$250,000 to $1 million** | The same, with less technical risk |
| **Finished, to a buyer with customers** (a testing major, a quality-software, LIMS, trust-services, or cannabis compliance company) | **$0.5 million to $3 million**; about **$1.2 million** for a typical buyer, $1.8 million for a quality-software company | The revenue it adds to the buyer, of which you negotiate a share (method 2) |
| **Finished, with one real issuer in production** | **$1 million to $4 million** | The same buyers, with the doubt about adoption removed |
| **Exclusive licences by industry** (one buyer each for, say, cannabis, supplements, and pharmaceutical ingredients) | About **$1.6 million** in today's money for three industries; about $4.4 million for six | Fees at signing plus royalties, discounted (method 3) |
| **Operate, then sell**, year 5, base case (70 issuers, 180 brands, 2 contracts) | **$6.4 million to $10.6 million**, about $8.5 million; up to about $13 million to a strategic buyer | Recurring revenue of $2.13 million at 3 to 5 times (methods 4 and 5) |
| **Operate, then sell**, year 5, strong case | **$22 million to $34 million** | $5.6 million of recurring revenue at 4 to 6 times |
| **Operate, then sell**, year 5, conservative case | **$0.6 million to $1.2 million** | $294,000 of recurring revenue at 2 to 4 times |

**The numbers to remember.** Sold finished to a company that already sells to certificate issuers: about **$1.2 million**, in a range of $0.5 million to $3 million. Licensed industry by industry: about **$1.6 million**. Run for five years first: about **$8.5 million**. Today, as it stands: a few hundred thousand dollars. One real customer in production raises every one of these, and so does a patent filing.

```mermaid
flowchart LR
  today["Today<br/>$150k to $600k"] --> built["Finished,<br/>the asset alone<br/>$250k to $1M"]
  built --> buyer["Finished, to a buyer<br/>with customers<br/>$0.5M to $3M"]
  buyer --> issuer["With one real issuer<br/>$1M to $4M"]
  built --> lic["Licences by industry<br/>about $1.6M for three"]
  issuer --> y3["Operating, year 3<br/>$642k ARR<br/>$1.9M to $3.2M"]
  y3 --> base["Year 5, base<br/>$2.13M ARR<br/>$6.4M to $10.6M"]
  base --> strong["Year 5, strong<br/>$5.6M ARR<br/>$22M to $34M"]
```

## Method 1: what it would cost to rebuild

**What exists** (counted from the repository on 12 November 2026):

| | |
|---|---|
| Code | About 49,500 lines: TypeScript 37,500, TSX 7,000, Solidity 1,900, CSS 1,200, Python 570, Bicep 550, SQL 500, workflow YAML 260 |
| Tests | 80 test files, about 15,600 lines; 596 protocol tests, 88 contract tests, 140 API tests, 43 browser tests, and more |
| Design | A specification of 1,524 lines with sourced research and decisions; a protocol with test vectors and a second implementation in Python |
| History | 87 commits from 9 November 2026, one per task |
| Operations | CI on Windows and Linux, container images, an Azure template, runbooks, monitoring, a restore rehearsal |

**The conventional way.** A team of four senior engineers (back end, front end, smart contract and cryptography, infrastructure and security), with a product lead writing the specification, would take about 9 to 12 months: 42 to 54 person-months, or $0.85 million to $1.1 million at a loaded $20,000 a person-month. The COCOMO II model, applied to about 37,000 source lines as a "semi-detached" project, gives about 170 person-months, or $3.4 million. Call the conventional replacement cost **$0.8 million to $3.4 million**.

**The AI-era discount.** This was built in days by one person directing an AI model, from a specification written the same way. A buyer with the same tools and this specification could rebuild it in one to three months with one or two engineers: $50,000 to $250,000. A sophisticated buyer will know this, and it caps what anyone pays for code alone.

**What survives the discount:** the specification and research (the part that took judgment); the protocol as a standard, with test vectors and a second implementation; time to market and a running demonstration; readiness to transfer (licences checked, no secrets, runbooks); and, if filed, a patent.

**Result:** $150,000 to $600,000 to a strategic buyer today; $250,000 to $1 million for the finished asset. A financial buyer, who pays only for revenue, would pay little or nothing for a product with no customers.

## Method 2: what it is worth to a buyer with customers

A buyer that already sells to many certificate issuers can sell this to them. Its value to that buyer is the revenue it adds, times the multiple its own business is valued at. You will not get all of that, but you can negotiate a share of it, and never less than what the finished asset fetches anyway:

> **Price** ≈ the greater of the floor, and (issuers the buyer serves × share who adopt × revenue per issuer × the buyer's multiple × the share you negotiate)

| Kind of buyer | Issuers it serves | Adopt in 3 years | Revenue each a year | Its multiple | Value to the buyer | **Your price at 20%** |
|---|---|---|---|---|---|---|
| A typical buyer | 2,000 | 10% | $6,000 | 5x | $6.0M | **$1.2M** |
| A LIMS vendor (its labs) | 1,500 | 12% | $6,000 | 5x | $5.4M | **$1.08M** |
| A testing major (its labs' clients) | 8,000 | 6% | $4,000 | 4x | $7.7M | **$1.54M** |
| Quality software (manufacturers checking supplier certificates) | 3,000 | 10% | $5,000 | 6x | $9.0M | **$1.8M** |
| Trust services (a PKI company's enterprise clients) | 2,000 | 5% | $10,000 | 6x | $6.0M | **$1.2M** |
| Cannabis compliance (licensees on its platform) | 20,000 | 5% | $1,200 | 4x | $4.8M | **$0.96M** |

The floor is $600,000, the finished asset's value. In the tornado for this model, the biggest levers are how many issuers the buyer serves, how many adopt, and the price each pays: each swings the price between about $600,000 and $2.4 million. The share you negotiate swings it between $600,000 and $2.1 million, which is why running several buyers at once matters ([exit-plan.md](exit-plan.md)).

Why the multiples are plausible: quality and compliance software trades high (Avetta about 24x EBITDA, MasterControl up to about 13x recurring revenue), as do verification and traceability businesses (Parchment about 7.3x revenue, rfXcel about 7x, Venafi about 10x recurring revenue) ([buyers.md](buyers.md)). Testing majors themselves trade at about 2x to 3x revenue, so they put a lower multiple on what they add.

## Method 3: licences by industry

Exclusive licences, one industry each, can bring more than one sale, because each buyer pays for its own market:

> **Value today** = industries × (fee at signing + royalty × what each licensee earns from it a year × the discount factor for the years counted)

| Case | Industries | Fee at signing | Royalty | Licensee earnings a year | Years, discount | **Value today** |
|---|---|---|---|---|---|---|
| One industry | 1 | $250k | 15% | $800k | 5 years at 30% | **$0.54M** |
| Three industries | 3 | $250k | 15% | $800k | 5 years at 30% | **$1.63M** |
| Six industries | 6 | $300k | 15% | $1.2M | 5 years at 30% | **$4.43M** |

Cash at signing in the middle case is $750,000, with royalties of $360,000 a year. The biggest levers are the number of industries and what each licensee earns from it. Field definitions, minimum royalties, and who owns improvements need careful drafting ([docs/legal/legal-plan.md](../legal/legal-plan.md)).

## Method 4: what similar companies sold for

| Transaction | Multiple of revenue | What it says |
|---|---|---|
| Leafly, 2025 | About 0.07x | A distressed cannabis platform |
| Akerna's cannabis compliance software, 2023, $5M | About 0.39x of $12.9M | Shrinking cannabis software sells at a deep discount |
| Eurofins' 40 lab acquisitions, 2025 | About 0.9x revenue, 13.7x EBITDA | What labs, the customers, are worth |
| Crane NXT buys OpSec, 2024, $270M | About 1.2x (estimate) | Authentication |
| Private testing-lab deals since 2015 | 1.8x revenue, 9.9x EBITDA | The testing industry's deal multiple ([Aventis](https://aventis-advisors.com/tic-company-valuations/)) |
| Crane NXT buys Antares Vision, 2025, €445M | About 2.2x | Track and trace |
| Listed testing majors, late 2025 | 2.2x to 3.0x revenue (SGS 3.0x, Intertek 2.4x, Bureau Veritas and Eurofins 2.2x) | How the likeliest buyers are valued |
| Applus buys APEM, 2025, about £335M | 3.5x revenue, 14.7x EBITDA | Inspection |
| Antares Vision buys rfXcel, 2021, $120M | About 7x of $17M | Pharma traceability software |
| Instructure buys Parchment, 2023, $835M | About 7.3x | Credential verification, the nearest analogue to certificate verification |
| CyberArk buys Venafi, 2024, $1.54B | About 10x recurring revenue | Machine identity (PKI) |
| Siemens buys Dotmatics, 2025, $5.1B | About 17x | A ceiling for lab software, not a comparable |
| Veralto buys TraceGains, 2024, $350M cash | Revenue not disclosed | Supplier-certificate software is worth hundreds of millions at scale |
| Honeywell buys Sparta Systems, 2020, $1.3B | Revenue not disclosed | Pharma quality software |

| Benchmark, 2025 to 2026 | Multiple of recurring revenue |
|---|---|
| Private software deals under $5 million (Aventis) | Median 3.3x; middle half 1.8x to 5.7x |
| Private vertical software (Aventis, 591 deals) | Median 3.29x |
| Legal, compliance, and governance software (Aventis) | Median 5.0x |
| Private SaaS (SaaS Capital, modelled) | 4.8x bootstrapped, 5.3x equity-backed |
| Public governance, risk, and compliance software | Median 6.0x |
| Small software businesses under about $2M revenue (FE International) | 2x to 4x seller's discretionary earnings |

Sources and dates for every figure are in [buyers.md](buyers.md).

**Ranges applied to revenue:** 2x to 4x under about $1 million or flat; 3x to 5x growing; 4x to 6x with a rule or standard that names verifiable certificates and contracts behind it; a premium for a strategic buyer; 0.4x to 1.5x for a seller in decline.

## Method 5: what its future revenue is worth today

If it is operated first, the base case reaches $2.13 million of recurring revenue in year five ([business-model.md](business-model.md)). At 3x to 5x, that is $6.4 million to $10.6 million in year five. Brought back to today at the 40% to 60% a year early-stage investors use, it is worth **$0.6 million to $2.0 million today**, before the money needed to get there (the base case spends about $500,000 more than it earns over its first three years).

```mermaid
pie showData
  title "Chance of each operating case by year 5 (percent)"
  "Conservative, about $0.9M" : 50
  "Base, about $8.5M" : 35
  "Strong, about $28M" : 15
```

Expected value in year five: 0.50 × $0.9M + 0.35 × $8.5M + 0.15 × $28M ≈ **$7.6 million**; brought back to today at 50% a year, about **$1.0 million**. That is close to what a buyer with customers would pay for the finished system now (method 2), which is the case for selling once complete rather than operating for years, unless operating is what the owner wants.

## What moves the number

```mermaid
flowchart TB
  subgraph UP["Raises it"]
    u1["One real issuer in production"]
    u2["A patent filed, or the option kept"]
    u3["Buyers in several industries at once"]
    u4["A rule or standard that names verifiable certificates:<br/>EU product passports, FDA supplier rules, state cannabis rules"]
    u5["Independent contract review, a penetration test"]
    u6["A clean ownership record and a company that owns the IP"]
  end
  subgraph DOWN["Cuts it"]
    d1["No issuer within six months"]
    d2["Patent rights lost to an early public disclosure"]
    d3["Unclear ownership: community property,<br/>an employer, AI-written code"]
    d4["A buyer builds its own,<br/>or a regulator builds one (USDA organic)"]
    d5["A contract bug: the contract cannot be changed"]
    d6["Depending on US cannabis alone:<br/>few labs, federal hemp limits"]
  end
  UP --> v(("Value"))
  DOWN --> v
```

| Factor | Effect | What to do |
|---|---|---|
| One real issuer | The largest single lever on every avenue | A pilot with a lab, a supplement maker, or a pharmaceutical supplier |
| A patent | "Patent pending" is a line in the price; losing the option cannot be undone | Patent attorney's view before task P8.4 or any public demonstration ([legal plan](../legal/legal-plan.md)) |
| Several industries | Turns one sale into several licences | Approach buyers from two or three groups at once |
| Ownership | A buyer's lawyer will discount what cannot be shown to be owned | The steps in the legal plan with Ellender & Ellender |
| US cannabis alone | Labs are few and falling; hemp faces federal limits from 11 December 2026 | Lead with the industries in [market.md](market.md) |
| The contract is immutable | A bug would need a new deployment and migration | Independent review before mainnet (O9) |
| One founder | Buyers discount key-person risk | Strong documentation (in place); a consulting term in the sale |

## What each kind of buyer would pay for the finished system

| Buyer | Pays for | Likely range |
|---|---|---|
| Quality software (Veralto, Honeywell, Veeva) | A verification layer for supplier certificates its customers already manage | $1M to $3M; the top of the range with a pilot |
| Testing majors (SGS, Eurofins, Bureau Veritas, Intertek) | A trust feature for every certificate they issue, and a new service | $0.8M to $2.5M |
| Authentication (Crane NXT, SICPA) | Document authentication for regulated industries | $0.8M to $2.5M |
| Trust services (DigiCert, Sectigo) | Signing extended to lab certificates | $0.6M to $2M |
| Cannabis compliance (Metrc, Alleaves) or a lab group (Smithers) | State mode, and a feature for their labs | $0.4M to $1.2M |
| LIMS vendors | A differentiator for their labs | A licence and royalty more likely than a purchase |
| Financial buyers and marketplaces | Revenue only | Little until there is revenue |

These are judgments from the methods above, not offers. The way to find the real number is to run a process with more than one buyer ([exit-plan.md](exit-plan.md)).
