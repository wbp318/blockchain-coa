# Financials: what Verified COA is worth, who would buy it, and how to sell it

> As of 12 November 2026. Estimates and judgments from public sources, each linked where it is used; not financial, legal, tax, or investment advice. The system itself is described in the [root README](../../README.md) and [SPEC.md](../../SPEC.md).

## The answer in brief

- **Today**, built through phase 8 with no customers, the system is worth about **$150,000 to $600,000** to a strategic buyer. That is mostly the cost of rebuilding it, discounted because AI makes rebuilding cheap, plus the specification, the protocol, and a year's head start.
- **Fully built out and adopted**, with all twelve phases on mainnet and 70 labs, 180 brands, and two state contracts paying by year five (the base case), it is worth about **$6.4 million to $10.6 million**, **about $8.5 million** at the midpoint, and up to about $13 million to a strategic buyer.
- **The range is wide.** It runs from **$0.6 million** if it stays a Texas hemp tool to **$22 million to $34 million** if several states write verifiable COAs into their rules.
- **What moves it** is labs and brands that pay and a state rule that names the property. The code is already built; adoption is what is for sale.
- **The market is a niche.** There are about 170 to 220 cannabis labs in the country, and fewer each year, so labs alone top out at $1 million to $2 million a year. Larger outcomes come from brands (Texas alone has 582 hemp manufacturers), state contracts, and adjacent markets (supplements, kratom). That is why a strategic buyer who already sells to all of them is the natural exit.
- **The interactive version** of these numbers, with a tornado chart of what moves the value, is [financials.html](financials.html): open it in Chrome.
- **The best buyers** sell to labs or regulators already, and have shown they buy: Metrc, Alleaves, Smithers (which now owns the lab behind the leading blockchain COA), Crane NXT, and Confident LIMS.
- **The recommendation:** sign one design-partner lab, get five to ten paying, talk to Texas regulators about state mode, and run a sale process with several buyers once there is revenue. Keep an asset sale as the fallback if no lab signs within about six months.

```mermaid
flowchart LR
  subgraph NOW["Now"]
    a["Built through phase 8<br/>no customers<br/>$150k to $600k"]
  end
  subgraph NEXT["Next 12 months"]
    b["Design partner, then<br/>5 to 10 paying labs<br/>contract reviewed, mainnet"]
  end
  subgraph LATER["Years 2 to 5"]
    c["Texas rules 2027 to 2028<br/>more states, state mode<br/>supplements and kratom"]
  end
  subgraph EXIT["Exit"]
    d["Base case, year 5<br/>$2.13M ARR<br/>about $8.5M"]
  end
  a --> b --> c --> d
  a -.->|"fallback: sell the asset"| sale["$50k to $600k"]
  b -.->|"or license to a LIMS<br/>or lab group"| lic["Licence and royalty"]
```

## The pages

| Page | What it answers |
|---|---|
| [market.md](market.md) | How many labs, how many COAs, what labs pay today, the Texas and federal picture, and the adjacent markets |
| [business-model.md](business-model.md) | Who pays and how much, what it costs to run, five years in three cases, the sales motion |
| [valuation.md](valuation.md) | What it is worth now and fully built, by three methods, and what moves the number |
| [buyers.md](buyers.md) | Thirty-seven possible buyers and partners in four tiers, with the deals that show their appetite |
| [pitch.md](pitch.md) | The one-liners, the story, a seven-minute demo, the deck, objections and answers, email templates |
| [exit-plan.md](exit-plan.md) | The routes to money, the milestones that raise the price, the data room, how a sale runs, sell or compete |

## The numbers that matter

| | Figure | Where |
|---|---|---|
| Value today, strategic buyer | $150,000 to $600,000 | [valuation.md](valuation.md) |
| Value fully built, no customers | $250,000 to $1 million | [valuation.md](valuation.md) |
| Value fully built and adopted, base case, year 5 | About $8.5 million ($6.4 million to $10.6 million) | [valuation.md](valuation.md) |
| Recurring revenue, base case, year 5 | $2.13 million: 70 labs, 180 brands, 2 states | [business-model.md](business-model.md) |
| Price to a lab | $499 to $2,999 a month (hypothesis); a typical lab pays about $2,000 a month for its LIMS | [business-model.md](business-model.md), [market.md](market.md) |
| Price to a brand | $99 to $399 a month (hypothesis) | [business-model.md](business-model.md) |
| Cannabis labs in the United States | About 170 to 220, fewer each year | [market.md](market.md) |
| Texas hemp businesses | 582 manufacturers, 12,217 retail locations | [market.md](market.md) |
| Direct cost per lab | About $10 to $40 a month, before support | [business-model.md](business-model.md) |
| Platform cost in production | About $400 to $1,100 a month | [business-model.md](business-model.md) |
| Multiples for small compliance software | 3x to 5x recurring revenue; cannabis-exposed sellers in trouble went for 0.4x | [valuation.md](valuation.md), [buyers.md](buyers.md) |
| Conventional cost to build what exists | $0.8 million to $3.4 million | [valuation.md](valuation.md) |

## What to do next, in order

```mermaid
flowchart TB
  s1["1. Form the company and assign the IP<br/>lawyer and accountant, O6"] --> s2["2. Decide the open-source licence, O2"]
  s2 --> s3["3. Sign a design-partner lab in Texas, O5<br/>free pilot, real COAs"]
  s3 --> s4["4. Staging on Azure, test networks<br/>P8.2 to P8.5"]
  s4 --> s5["5. Meet DSHS and TDLR<br/>show state mode"]
  s5 --> s6["6. Independent contract review, O9<br/>then mainnet, phase 11"]
  s6 --> s7["7. Five to ten paying labs"]
  s7 --> s8["8. Talk to two Tier 1 buyers at once<br/>or raise a seed round"]
```

The owner's decisions on this list (O2, O5, O6, O9) are already open items in [SPEC.md](../../SPEC.md) section 15; the build tasks are in [PLAN.md](../../PLAN.md).
