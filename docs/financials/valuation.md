# What it is worth

> Part of [the financials](README.md). Estimates as of 12 November 2026, built from public deal data ([buyers.md](buyers.md)), the revenue cases in [business-model.md](business-model.md), and the market in [market.md](market.md). A valuation of a company with no customers is a range with a reason, not a number. Not investment advice; a formal valuation for a sale, a tax filing, or a raise needs a professional.

## The short answer

| Stage | What it is worth | Why |
|---|---|---|
| **Today:** built through phase 8, no customers | **$150,000 to $600,000** to a strategic buyer; $50,000 to $200,000 in a quick or financial sale | What it would cost a buyer to rebuild, discounted because AI makes rebuilding cheaper, plus the specification and the head start |
| **Fully built** (all 12 phases, on mainnet, contract independently reviewed), no customers yet | **$250,000 to $1 million** | The same, with less technical risk and a launch-ready product |
| **Fully built and adopted, conservative case** (Texas and a few states: 15 labs, 40 brands by year 5) | **$0.6 million to $1.2 million** | $294,000 of recurring revenue at 2 to 4 times |
| **Fully built and adopted, base case** (70 labs, 180 brands, 2 states by year 5) | **$6.4 million to $10.6 million**, up to about $13 million to a strategic buyer | $2.13 million of recurring revenue at 3 to 5 times, 6 for a strategic premium |
| **Fully built and adopted, strong case** (150 labs, 650 brands, 4 states by year 5) | **$22 million to $34 million** | $5.6 million of recurring revenue at 4 to 6 times, for growth and a regulatory moat |

**The one number:** fully built out and running in Texas plus a few states, the base case puts the system at **about $8.5 million** in year five. Today, with no customers, it is worth a few hundred thousand dollars. Almost all the difference comes from labs and brands that pay and a state that writes verifiable COAs into its rules.

**The ceiling to keep in mind.** There are only about 170 to 220 cannabis labs in the country, and their number is falling ([market.md](market.md)). Labs alone top out at $1 million to $2 million a year of revenue. Outcomes above the base case need brands, states, and adjacent markets such as supplements and kratom, or a buyer who already sells to all of them.

```mermaid
flowchart LR
  today["Today<br/>$150k to $600k"] --> built["Fully built,<br/>no customers<br/>$250k to $1M"]
  built --> ten["10 paying labs<br/>about $120k ARR<br/>$0.3M to $1M: the asset<br/>plus proof that labs pay"]
  ten --> sixty["Year 3, base case<br/>35 labs, 60 brands<br/>$642k ARR<br/>$1.9M to $3.2M"]
  sixty --> base["Base case, year 5<br/>70 labs, 180 brands, 2 states<br/>$2.13M ARR<br/>$6.4M to $10.6M"]
  base --> strong["Strong case, year 5<br/>150 labs, 650 brands, 4 states<br/>$5.6M ARR<br/>$22M to $34M"]
```

## Method 1: what it would cost to rebuild

**What exists** (counted from the repository on 12 November 2026):

| | |
|---|---|
| Code | About 49,500 lines: TypeScript 37,500, TSX 7,000, Solidity 1,900, CSS 1,200, Python 570, Bicep 550, SQL 500, workflow YAML 260 |
| Tests | 80 test files, about 15,600 lines; 596 protocol tests, 88 contract tests, 140 API tests, 43 browser tests, and more |
| Design | A specification of 1,524 lines with sourced research and decisions; a published protocol with test vectors and a second implementation in Python |
| History | 84 commits between 9 and 12 November 2026, one per task |
| Operations | CI on Windows and Linux, container images, an Azure template, runbooks, monitoring, a restore rehearsal |

**The conventional way.** A team of four senior engineers (back end, front end, smart contract and cryptography, infrastructure and security), with a product lead writing the specification, would take about 9 to 12 months: 42 to 54 person-months, or $0.85 million to $1.1 million at a loaded $20,000 a person-month. The COCOMO II model, applied to about 37,000 source lines (three-quarters of the physical lines) as a "semi-detached" project, gives about 170 person-months, or $3.4 million. Call the conventional replacement cost **$0.8 million to $3.4 million**.

**The AI-era discount.** This was built in about four days by one person directing an AI model, from a specification written the same way. A buyer with the same tools and this specification could rebuild it in one to three months with one or two engineers: $50,000 to $250,000. A sophisticated buyer will know this, and it caps what anyone pays for code alone.

**What survives the discount:**

- **The specification and the research**: the decisions, the threat model, the Texas rules, the chain comparison. This is the part an AI cannot produce without the owner's direction, and the part that took judgment.
- **The protocol as a standard**: test vectors and a second implementation that agree. A protocol other parties can implement is worth more than code.
- **Time to market**: a year of conventional work ahead of a competitor starting today, and a running demonstration.
- **Readiness to transfer**: licences checked, no secrets, runbooks, one commit per task.

**Result: $150,000 to $600,000 to a strategic buyer today**, the low end from the AI-era rebuild cost and the high end from a buyer who values the time saved and the protocol. A financial buyer, who pays only for revenue, would pay little or nothing for a product with no customers.

## Method 2: what similar companies sold for

| Transaction | Multiple of revenue | What it says |
|---|---|---|
| Akerna's cannabis compliance software, sold 2023 for $5M | About 0.39x of $12.9M | Shrinking cannabis software sells at a deep discount ([MJBizDaily](https://mjbizdaily.com/akerna-sells-cannabis-software-businesses-for-5-million/)) |
| Leafly, 2025 | About 0.07x | A distressed cannabis platform |
| Eurofins' 40 lab acquisitions, 2025 | About 0.9x revenue, 13.7x EBITDA | What the labs themselves, the customers, are worth |
| Crane NXT buys OpSec Security, 2024, $270M | About 1.2x (estimate) | Authentication businesses |
| Crane NXT buys Antares Vision, 2025, €445M | About 2.2x of €204M, 42% recurring | Track and trace for regulated products |
| Forian take-private, 2026, $68M | About 2.2x of $30.3M | Healthcare analytics, after selling its cannabis business |
| Siemens buys Dotmatics, 2025, $5.1B | Up to about 17x | A ceiling for lab software with margins above 40%, not a comparable |

| Benchmark, 2025 to 2026 | Multiple of recurring revenue |
|---|---|
| Private software deals under $5 million (Aventis) | Median 3.3x; middle half 1.8x to 5.7x |
| Private vertical software, 2015 to 2025 (Aventis, 591 deals) | Median 3.29x |
| Legal, compliance, and governance software (Aventis, 40 deals) | Median 5.0x |
| Private SaaS (SaaS Capital, modelled) | 4.8x bootstrapped, 5.3x equity-backed |
| Public governance, risk, and compliance software (Vistapoint) | Median 6.0x |
| Small software businesses under about $2M revenue (FE International) | 2x to 4x seller's discretionary earnings, not revenue |

Sources and dates for every figure are in [buyers.md](buyers.md).

**Ranges applied here:**

| Situation | Multiple of recurring revenue |
|---|---|
| Under about $1 million, or flat | 2x to 4x, or 2x to 4x of profit |
| Growing, with labs renewing | 3x to 5x |
| A rule that requires verifiable COAs, and state contracts | 4x to 6x |
| A strategic buyer for whom it is a defence or a door to state contracts | A premium on top, to 6x or more |
| Customers in decline, or a buyer with little cash | 0.4x to 1.5x, as Akerna and Leafly sold |

## Method 3: what its future revenue is worth today

The base case reaches $2.13 million of recurring revenue in year five ([business-model.md](business-model.md)). At 3x to 5x, that is $6.4 million to $10.6 million in year five. Brought back to today at the 40% to 60% a year that early-stage investors use for a company at this stage, it is worth **$0.6 million to $2.0 million today**, before counting the money needed to get there (the base case spends about $500,000 more than it earns over its first three years).

Weighting the three cases by how likely they look today:

```mermaid
pie showData
  title "Chance of each case by year 5 (percent)"
  "Conservative, about $0.9M" : 50
  "Base, about $8.5M" : 35
  "Strong, about $28M" : 15
```

Expected value in year five: 0.50 × $0.9M + 0.35 × $8.5M + 0.15 × $28M ≈ **$7.6 million**. Brought back to today at 50% a year, about **$1.0 million**. That is the value of the plan, not of the code. It is what an investor would be weighing, and it is why the next dollar of value comes from the first labs.

Seed investors price differently, on the chance of a large outcome: median seed valuations for software were about $12.7 million before the money outside the Bay Area and New York in early 2026, and pre-seed SAFE caps about $10 million to $15 million, but for teams with traction ([buyers.md](buyers.md), section 5). Without customers, expect far less.

## What moves the number

```mermaid
flowchart TB
  subgraph UP["Raises it"]
    u1["A design-partner lab, then paying labs"]
    u2["Texas or another state names verifiable COAs in a rule"]
    u3["A state pays for state mode"]
    u4["A LIMS vendor or lab group resells it"]
    u5["Independent contract review, SOC 2"]
    u6["Supplement and kratom labs: a second market"]
  end
  subgraph DOWN["Cuts it"]
    d1["No lab signs within six months"]
    d7["Fewer labs every year:<br/>California has 18 active of 76 licensed"]
    d2["Federal hemp limits shrink the Texas hemp market"]
    d3["Metrc or a LIMS ships its own verification"]
    d4["A contract bug: the contract cannot be changed"]
    d5["Unclear ownership of AI-written code"]
    d6["One founder: key-person risk"]
  end
  UP --> v(("Value"))
  DOWN --> v
```

| Factor | Effect | What to do |
|---|---|---|
| Paying labs | The largest single lever: turns a code sale into a revenue multiple | A design partner first (owner input O5) |
| A small, shrinking lab market | Caps lab revenue at about $1 million to $2 million a year | Sell to brands and states as well; add supplement and kratom labs ([market.md](market.md)) |
| A rule requiring verifiable COAs | Moves the multiple from about 3x to 5x or more, and speeds every sale | Meet DSHS and TDLR; propose rule language that names the property, not the vendor |
| State contracts | Large, sticky revenue; the strongest moat | Show state mode ([policy-explainer.md](../policy-explainer.md)) once a lab uses it |
| Competition from Metrc, a LIMS, or Blockticity | Could cap price and growth, or make them buyers | Talk to them as partners early ([buyers.md](buyers.md)) |
| Federal hemp rules | Could shrink the intoxicating-hemp market Texas labs test | Diversify early: cannabis states, supplements, kratom ([market.md](market.md)) |
| Ownership of AI-written code | A buyer's lawyer will discount what cannot be shown to be owned | Legal advice before any sale ([exit-plan.md](exit-plan.md)) |
| The contract is immutable | A bug would need a new deployment and migration | The independent review (O9) before mainnet |
| One founder | Buyers discount for key-person risk | Documentation (already strong); a second person with the first revenue |

## What each kind of buyer would pay today

| Buyer | Pays for | Likely range today |
|---|---|---|
| Track and trace (Metrc) | State mode for its contracts; a defence | $250,000 to $750,000, more with a lab using it |
| Lab group (Smithers, Kaycha) | A feature for all its labs | $150,000 to $500,000, or a licence |
| Authentication company (Crane NXT, SICPA) | A vertical product | $200,000 to $600,000 |
| LIMS vendor (Confident LIMS, StarLIMS) | A differentiator | A licence and royalty more likely than a purchase |
| Financial buyer or marketplace | Revenue only | Little until there is revenue |

These are judgments from the methods above, not offers. The way to find the real number is to run a process with more than one buyer ([exit-plan.md](exit-plan.md)).
