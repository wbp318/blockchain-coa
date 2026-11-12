# Financials: what Verified COA is worth, who would buy it, and every way to sell it

> As of 12 November 2026. Estimates and judgments from public sources, each linked where it is used; not financial, legal, tax, or investment advice. The system itself is described in the [root README](../../README.md) and [SPEC.md](../../SPEC.md). Owned by William Brooks Parker, all rights reserved ([LICENSE](../../LICENSE)).

## The answer in brief

- **Not only cannabis.** The system proves that any certificate of analysis or test certificate is the issuer's genuine, current document, and shows how many times a batch was tested. That fits aerospace parts, metals, pharmaceutical ingredients, food, supplements, medical devices, kratom, and cannabis and hemp in the US and abroad. More than 114,600 labs worldwide are accredited, and false certificates have killed people and grounded aircraft ([market.md](market.md)).
- **The goal is to sell the finished system** to whoever will pay what it is worth, in any industry and any country.
- **Finished and sold to a buyer with customers** (a testing major, a quality-software, trust-services, LIMS, or cannabis compliance company): about **$1.2 million**, in a range of **$0.5 million to $3 million**; about **$1 million to $4 million** with one real customer in production ([valuation.md](valuation.md)).
- **Licensed industry by industry** instead (an exclusive licence for each industry, one buyer each): about **$1.6 million** in today's money for three industries, about $4.4 million for six.
- **Today, as it stands** (built through phase 8, no customers): about **$150,000 to $600,000** to a strategic buyer; the finished asset alone, $250,000 to $1 million.
- **Operated for five years first**: about **$8.5 million** in the base case ($6.4 million to $10.6 million), $22 million to $34 million in the strong case. Its value today, discounted for the risk, is about $1 million, close to what a buyer with customers would pay for the finished system now.
- **The buyers likely to pay the most:** Veralto (TraceGains), Crane NXT, SGS, Eurofins, Honeywell (TrackWise), Bureau Veritas, Intertek, DigiCert, Veeva, and FoodChain ID or Mérieux; in cannabis, Metrc, Alleaves, Smithers, and Confident LIMS ([buyers.md](buyers.md)).
- **Every way to sell it** (whole, in parts by industry or region, licensed inside another product, partnered, or grown first) is in [exit-plan.md](exit-plan.md).
- **What raises the price most:** one real customer in production; a patent filed before any public disclosure; buyers from several industries at once; a clean ownership record. The legal steps are in the [legal plan](../legal/legal-plan.md), for Ellender & Ellender.
- **The interactive version**, with a spinning tornado for each of the three main ways to sell, is [financials.html](financials.html): open it in Chrome.

```mermaid
flowchart LR
  subgraph NOW["Now"]
    a["Built through phase 8<br/>no customers<br/>$150k to $600k"]
  end
  subgraph PROTECT["First"]
    p["Company formed, IP assigned,<br/>patent question settled"]
  end
  subgraph FINISH["Finish"]
    f["Phases 9 to 11: live on mainnet,<br/>contract reviewed<br/>one real issuer if possible"]
  end
  subgraph SELL["Sell"]
    s1["To a buyer with customers<br/>$0.5M to $3M"]
    s2["Or licences by industry<br/>about $1.6M for three"]
  end
  a --> p --> f --> s1
  f --> s2
  f -.->|"or operate first"| op["Year 5, base case<br/>about $8.5M"]
  a -.->|"fallback: sell as is"| sale["$50k to $600k"]
```

## The pages

| Page | What it answers |
|---|---|
| [market.md](market.md) | Every industry that relies on certificates, worldwide; the harm false ones have done; the rules; then US cannabis and hemp in detail |
| [valuation.md](valuation.md) | What it is worth by avenue: today, finished, to a buyer with customers, licensed by industry, operated first; five methods; what moves the number |
| [buyers.md](buyers.md) | The ten buyers likely to pay the most in any industry, then cannabis and hemp buyers in four tiers, with the deals that show their appetite |
| [exit-plan.md](exit-plan.md) | Every way to sell it: whole, in parts, licensed, partnered, or grown first; what to protect first; the data room; how a sale runs |
| [pitch.md](pitch.md) | One-liners for every audience, the pitch by industry, the story, a seven-minute demo, the deck, objections and answers, email templates |
| [business-model.md](business-model.md) | If it is operated: who pays and how much, what it costs to run, five years in three cases, the sales motion |
| [financials.html](financials.html) | All of it as an interactive page, with three spinning tornadoes (sell to a buyer, license by industry, operate then sell): open it in Chrome |
| [../legal/legal-plan.md](../legal/legal-plan.md) | The legal plan and the questions for Ellender & Ellender |

## The numbers that matter

| | Figure | Where |
|---|---|---|
| Finished, to a buyer with customers | $0.5 million to $3 million; about $1.2 million typical, $1.8 million for quality software | [valuation.md](valuation.md) |
| Finished, with one real issuer in production | $1 million to $4 million | [valuation.md](valuation.md) |
| Exclusive licences, three industries | About $1.6 million today; $750,000 at signing, $360,000 a year of royalties | [valuation.md](valuation.md) |
| Value today, strategic buyer | $150,000 to $600,000 | [valuation.md](valuation.md) |
| Finished, the asset alone | $250,000 to $1 million | [valuation.md](valuation.md) |
| Operate, then sell: year 5, base case | About $8.5 million ($6.4 million to $10.6 million) on $2.13 million of recurring revenue | [valuation.md](valuation.md), [business-model.md](business-model.md) |
| Accredited labs worldwide | More than 114,600; 16,674 accredited testing labs in Europe | [market.md](market.md) |
| US cannabis labs | About 170 to 220, fewer each year | [market.md](market.md) |
| Supplier-certificate software, a recent price | Veralto paid $350 million cash for TraceGains (2024) | [buyers.md](buyers.md) |
| Verification businesses, revenue multiples | Parchment about 7.3x, rfXcel about 7x, Venafi about 10x recurring revenue | [valuation.md](valuation.md) |
| Testing majors, revenue multiples | About 2x to 3x | [valuation.md](valuation.md) |
| Conventional cost to build what exists | $0.8 million to $3.4 million | [valuation.md](valuation.md) |

## What to do next, in order

```mermaid
flowchart TB
  s1["1. Ellender & Ellender: ownership review,<br/>company formed, IP assigned"] --> s2["2. Patent attorney's view before task P8.4<br/>or any public demo; provisional if warranted"]
  s2 --> s3["3. One pilot issuer under an NDA:<br/>a lab, a supplement maker, or a pharma supplier"]
  s3 --> s4["4. Staging and test networks<br/>P8.2 to P8.5"]
  s4 --> s5["5. Phases 9 and 10, contract review (O9)"]
  s5 --> s6["6. Phase 11: live on mainnet"]
  s6 --> s7["7. A sale or licence process<br/>with buyers from two or three groups"]
```

The owner's open items (O5, O6, O9) are in [SPEC.md](../../SPEC.md) section 15; the build tasks are in [PLAN.md](../../PLAN.md); the legal steps are in the [legal plan](../legal/legal-plan.md).
