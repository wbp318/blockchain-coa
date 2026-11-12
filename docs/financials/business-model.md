# The business model: pricing, costs, and five years of numbers

> Part of [the financials](README.md). Prices here are hypotheses to test with the first labs, not quotes. Cloud figures are estimates from Azure's list prices and should be checked in the Azure pricing calculator; chain costs come from [SPEC.md](../../SPEC.md) section 8.6. Market figures and their sources are in [market.md](market.md).

## Who pays, and for what

```mermaid
flowchart LR
  subgraph PAY["Who pays"]
    lab["Issuers: testing labs and manufacturers<br/>in any industry, a subscription each"]
    brand["Brands and manufacturers<br/>their COAs in one place, supplier checks"]
    state["States<br/>a contract, or a fee the<br/>rule puts on each COA"]
    partner["LIMS vendors and lab groups<br/>a licence or revenue share"]
  end
  subgraph FREE["Who never pays"]
    shopper["Shoppers, stores, inspectors<br/>verifying is free and open"]
  end
  lab --> rev(("Revenue"))
  brand --> rev
  state --> rev
  partner --> rev
  shopper -.->|"their scans are what<br/>make it worth paying for"| lab
```

Verification is free for everyone, forever, and does not depend on the operator: that is the product's promise and its moat. Revenue comes from the parties who issue certificates, who rely on them, and who oversee them.

It is not only for cannabis ([market.md](market.md)): any issuer of certificates of analysis or test certificates can use it, in pharmaceutical ingredients, supplements, food, metals, aerospace, and more, among more than 114,600 accredited labs worldwide. The prices below were first set against US cannabis labs, which are few (about 170 to 220) but each a $1.5 million to $4 million business already paying $600 to $8,200 a month for its LIMS; a QR code that opens a page is already free from the leading cannabis LIMS. So the product is sold on proof, batch history, and state mode, never on QR codes. Most of this page models running it; if it is sold or licensed once finished instead, these are the numbers a buyer will use to value it ([valuation.md](valuation.md)).

## Pricing to test

**For labs.** A subscription per accredited lab site. A typical lab issues 400 to 1,000 COAs a month.

| Plan | Per month | Includes | For |
|---|---|---|---|
| Design partner | Free for 3 months, then half price for the first year | Everything | The first one to three labs (owner input O5) |
| Essentials | $499 | Up to 400 COAs a month; console, QR codes, verifier, batch history, proof bundles | A small lab |
| Professional | $1,199 | Up to 1,200 COAs a month; API keys, the lab agent and evidence batches (phase 9), audit packages, priority support | A typical single-site lab |
| Network | $2,999 | Up to 5,000 COAs a month across sites; single sign-on, a white-label verifier, a service level agreement | A multi-state lab group |
| Overage | $0.40 a COA | Above the plan | |

Annual prepayment at 15% off. Professional is about 60% of what an average lab pays for Confident LIMS (about $2,000 a month) and 0.4% to 1% of a lab's revenue.

**Let labs pass it through.** A lab can charge its clients a line item for a verifiable COA. At 700 COAs a month and $2 each, that is $1,400 a month to the lab against a $1,199 plan: the product pays for itself and becomes the lab's selling point.

**For brands and manufacturers.** Texas alone has 582 licensed hemp manufacturers; nationally there are thousands of cannabis processors and supplement makers ([market.md](market.md)).

| Plan | Per month | What they get |
|---|---|---|
| Brand | $99 | Every COA for their products from any lab that uses the system, in one place; a public page per product |
| Brand Pro | $399 | A supplier COA desk ([SPEC.md](../../SPEC.md) section 14.2): every COA they receive verified automatically, alerts on supersession and withdrawal, an API for their systems |

Planning assumes about $250 a month on average.

**For retailers (an option, not in the cases below).** Texas has 12,217 hemp retail locations, and DSHS has cited retailers with no COA on site. A shelf check at $29 a location a month, which verifies every product's COA on arrival, would be a large market if Texas hemp retail survives the federal changes of December 2026. It is left out of the numbers until that is clear.

**For states (state mode, [SPEC.md](../../SPEC.md) section 14.1).** Two ways a state can pay, both used by track-and-trace today:

| Model | How | Precedent |
|---|---|---|
| A contract | An annual software fee from the regulator | Metrc's contracts run from $65,000 a year (New Jersey, 2022) to $28.4 million a year (California's whole seed-to-sale system); state mode is far narrower than seed-to-sale |
| Industry-funded | The rule makes each licensee or each COA carry a small fee, collected by the vendor | Metrc: $40 to $50 a licence a month plus $0.45 a plant tag and $0.25 a package tag, at little or no cost to the state ([Oklahoma compilation, 2025](https://oklahoma.gov/content/dam/ok/en/omma/content/eac/2025-7-11/EAC%20Handout%20July%2011%202025%20-%20Metrc%20plant%20tag%20costs.pdf)) |

Planning assumes $250,000 a year per state, in a range of $150,000 to $500,000 depending on size and on whether the regulator's view (14.1, item 3) is included. Industry funding at $1 a COA would bring a state like Nevada (about 95,000 samples a year) about $95,000 a year, so a contract is the likelier model for small states.

**For partners.** A LIMS vendor, quality-software company, or lab group that resells: a licence fee plus 20% to 30% of what its customers pay, or a per-certificate royalty.

**Outside cannabis (hypotheses to test).** In pharmaceutical ingredients, metals, and aerospace a single certificate can carry a lot worth thousands to millions of dollars, and a false one can cost lives or an aircraft: per-certificate pricing of $1 to $5, or enterprise subscriptions priced like supplier-quality software, are plausible there. For manufacturers checking the certificates they receive (21 CFR 111.75, 211.84), the brand plans below become a supplier-certificate desk.

## What it costs to run

### Per lab, per month

| Item | Cost | Source |
|---|---|---|
| Recording on Base | About $5 to $15 at 400 to 1,000 COAs a month with their intakes; $110 to $200 at 1,000 samples a day | [SPEC.md](../../SPEC.md) section 8.6, November 2026 fees |
| The daily Ethereum seal | Under $2 | Section 8.6 |
| Signing key in Key Vault (HSM) | About $1, plus a few cents of signing operations | Azure list price (estimate) |
| File storage, immutable versions | Under $1 at first; a few dollars by year seven, since files are kept seven years | Azure list price (estimate) |
| **Direct cost** | **About $10 to $40** for a typical lab | |
| Support | 1 to 3 hours a month at first, less as the console matures | The real marginal cost |

At $499 to $1,199 a month, gross margin on hosting is above 95%; with support time, about 85% to 90%. A brand account costs almost nothing to serve: it reads records the labs already made.

### The platform, per month

| Item | Staging today | Production at launch (estimate) |
|---|---|---|
| PostgreSQL | About $15 (burstable) | $150 to $300 (general purpose, high availability) |
| Gateway: API, console, verifier | Near $0 when idle | $40 to $120 (always one replica, up to three) |
| Worker | About $10 | $20 to $40 |
| Key Vault, Blob Storage, registry | About $10 | $20 to $60 |
| Logs and alerts | A few dollars | $20 to $60 |
| RPC providers, two per chain | Free tiers | $100 to $500 |
| Domain, DNS, email | A few dollars | $10 to $30 |
| **Total** | **$30 to $55** ([tools/infra/README.md](../../tools/infra/README.md)) | **About $400 to $1,100** |

### One-off and yearly costs (estimates; get quotes)

| Item | When | Estimate |
|---|---|---|
| Company formation, IP assignment, terms of service, privacy policy | Before the first paying lab | $5,000 to $25,000 |
| Independent review of the contract (O9) | Before mainnet | $10,000 to $40,000 for a contract of about 400 lines |
| Penetration test of the service | Before mainnet or the first large lab | $10,000 to $30,000 |
| Insurance: technology errors and omissions, cyber | Yearly, from the first paying lab | $2,000 to $10,000 |
| SOC 2 Type II | When lab groups or states ask for it | $20,000 to $80,000 in the first year, with tooling |
| Responding to a state request for proposals | Per bid | Mostly time; sometimes a partner's |

```mermaid
pie showData
  title "Where the money goes in year 3 (base case, thousands of dollars)"
  "People" : 550
  "Platform and chain" : 25
  "Security, audit, insurance" : 45
  "Sales and travel" : 60
  "Legal and accounting" : 25
```

## Five years, three cases

Assumptions for the **base case**: the first paying lab in year 1 (Texas hemp labs, wherever they are, then cannabis labs in the large states, since the federal hemp change of December 2026 may shrink Texas hemp); brands from year 2; supplement, botanical, and kratom labs from year 3; a first state contract in year 4, after the Texas rules of 2027 and 2028; revenue per lab rising from $12,000 to $15,000 a year as labs move up plans. Seventy labs in year five is about a third of the country's cannabis labs, or a fifth of all the labs that could use it: a leader's share.

| End of year | Labs | Per lab a year | Lab revenue | Brands | State mode | **Recurring revenue, annual run rate** | Team | Spend in the year | Run rate less spend |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 3 | $7,200 (half price) | $22k | | | **$22k** | Founder, contractors | $90k | $-68k |
| 2 | 15 | $12,000 | $180k | 20, $48k | | **$228k** | 2 | $280k | $-52k |
| 3 | 35 | $13,200 | $462k | 60, $180k | | **$642k** | 4 | $705k | $-63k |
| 4 | 55 | $14,400 | $792k | 110, $330k | 1 state, $250k | **$1.37M** | 7 | $1.15M | $+222k |
| 5 | 70 | $15,000 | $1.05M | 180, $576k | 2 states, $500k | **$2.13M** | 10 | $1.65M | $+476k |

"Run rate less spend" compares the year-end run rate with the whole year's spend, so it is kinder than the year's accounts: revenue grows through the year, and a lab signed in December contributes one month. Counting revenue as it arrives, the base case spends about $500,000 more than it earns in its first three years, and breaks even in its accounts during year 4.

```mermaid
pie showData
  title "Base case recurring revenue in year 5, thousands of dollars"
  "Labs, 70" : 1050
  "Brands and manufacturers, 180" : 576
  "States, 2" : 500
```

The **conservative case**: Texas and a few states' labs, no state contract, slow uptake.

| End of year | Labs | Brands | Recurring revenue |
|---|---|---|---|
| 1 | 1 | | $7k |
| 2 | 4 | 5 | $60k |
| 3 | 8 | 20 | $144k |
| 4 | 12 | 30 | $230k |
| 5 | 15 | 40 | $294k |

The **strong case**: two to four states write verifiable COAs into their rules, a LIMS vendor or lab group resells it, and supplement and kratom labs adopt it.

| End of year | Labs | Brands | State mode | Recurring revenue |
|---|---|---|---|---|
| 1 | 5 | 5 | | $50k |
| 2 | 25 | 50 | | $420k |
| 3 | 60 | 150 | 1 state, $300k | $1.59M |
| 4 | 100 | 350 | 2 states, $600k | $3.15M |
| 5 | 150 | 650 | 4 states, $1.2M | $5.6M |

```mermaid
flowchart LR
  y1["Year 1<br/>3 labs<br/>$22k"] --> y2["Year 2<br/>15 labs, 20 brands<br/>$228k"]
  y2 --> y3["Year 3<br/>35 labs, 60 brands<br/>$642k"]
  y3 --> y4["Year 4<br/>55 labs, 110 brands, 1 state<br/>$1.37M"]
  y4 --> y5["Year 5<br/>70 labs, 180 brands, 2 states<br/>$2.13M"]
```

The model's most sensitive assumptions, in order: how fast labs sign up (which depends on whether rules require verifiable COAs), whether brands pay to see and check their COAs, whether a state pays for state mode, and the price a lab accepts. Each case is a range to test against the first ten labs, not a forecast.

**The ceiling.** US cannabis labs alone, at a leader's share, are worth about $1 million to $2 million a year: there are only a few hundred of them. Above that, growth comes from brands, contracts, and the other industries (supplements, food, pharmaceutical ingredients, metals, aerospace), or from a buyer who already sells to their issuers ([buyers.md](buyers.md)). That is the main reason selling or licensing the finished system is the natural exit.

## The sales motion

```mermaid
flowchart TB
  find["Find accredited labs<br/>state lists, DEA hemp registrations,<br/>accreditation body directories"] --> pilot["Free pilot<br/>three months, real COAs"]
  pilot --> paid["Paid plan<br/>half price in year one"]
  paid --> ref["Reference and case study<br/>the lab's own words"]
  ref --> find
  paid --> brands["The lab's clients see verified COAs<br/>and sign up as brands"]
  brands --> find
  paid --> partner["A LIMS vendor or lab group<br/>resells to its labs"]
  ref --> reg["A regulator meeting<br/>state mode"]
  reg --> rule["Verifiable COAs named in a rule"]
  rule --> find
```

The loop that matters most is the first: each lab that uses it makes the next one easier. Brands are the second, and they pull their other labs in. A rule that names the property multiplies both.
