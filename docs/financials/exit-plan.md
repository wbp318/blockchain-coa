# Selling it: the routes, the process, and what raises the price

> Part of [the financials](README.md). Not legal, tax, or investment advice. The legal points below are questions for a lawyer (spec owner input O6), not answers.

The spec already decided the business model ([SPEC.md](../../SPEC.md), decision D7): a product to operate, license, or sell, clean to hand over, that never locks a lab in. This page is how to turn that into money: the routes, the order to take them in, what to prepare, and how a sale runs.

## The routes

```mermaid
flowchart TB
  now["Today: built through phase 8,<br/>no customers, no revenue"]
  now --> a["Sell the asset now<br/>code, spec, protocol, brand, domain"]
  now --> b["License it<br/>to a LIMS vendor or lab group"]
  now --> c["Operate it<br/>sign a design-partner lab, then more"]
  now --> d["Partner<br/>white label with a testing or<br/>authentication company"]
  c --> e["Sell with traction<br/>priced on recurring revenue"]
  c --> f["State mode<br/>a regulator contract"]
  f --> g["Sell to a government-technology<br/>or track-and-trace company"]
  c --> h["Raise a seed round<br/>and keep building"]
```

| Route | What the buyer pays for | Price driver | Speed | What you give up |
|---|---|---|---|---|
| Sell the asset now | Working code, the spec and protocol, time saved | Replacement cost, discounted for no customers ([valuation.md](valuation.md)) | 2 to 4 months | Almost all of the upside |
| License it | The right to run or resell it | An upfront fee plus a royalty per lab or per COA | 1 to 3 months per licensee | Exclusivity, if granted |
| Partner, white label | The product under their brand, to their labs | A revenue share | 3 to 6 months | Brand and the customer relationship |
| Operate, then sell with traction | Recurring revenue, customers, a regulatory position | Annual recurring revenue times a multiple | 12 to 36 months | Time; you run a business meanwhile |
| State contract, then sell | A government contract and the incumbency it brings | Contract value and renewal odds | Tied to the Texas timetable (the 2027 session; rules by July 2028) | Time, and a public procurement |
| Raise money | A share of the company | A seed valuation | 2 to 4 months | Equity and some control |

**Recommendation: operate first, at small scale, and sell with traction.** The single biggest jump in value comes from the first paying labs. With no customers a buyer prices the code alone, and code like this keeps getting cheaper to rebuild. With customers, recurring revenue sets the price. The cheapest proof is one design-partner lab (owner input O5) running real COAs, then five to ten more. Keep the asset sale as the fallback if no lab signs within about six months.

## What raises the price, in order

```mermaid
flowchart LR
  m1["A design-partner lab<br/>signs, even unpaid"] --> m2["Real COAs on the<br/>test networks, then mainnet"]
  m2 --> m3["Contract reviewed by an<br/>independent auditor, O9"]
  m3 --> m4["First paying labs<br/>5 to 10"]
  m4 --> m5["Named in a state rule,<br/>or a regulator pilot"]
  m5 --> m6["A lab group or LIMS<br/>vendor reselling it"]
  m6 --> m7["State mode live<br/>in one state"]
```

Each step removes a reason for a buyer to discount:

| Milestone | The doubt it removes |
|---|---|
| A design partner | "No lab wants this" |
| Real COAs on mainnet | "It only works in a demo" |
| An independent contract review | "The contract could be wrong, and it is immutable" |
| Paying labs | "Nobody will pay" |
| A state rule or a regulator pilot | "It is optional, so labs will drop it" |
| A reseller | "Sales will be slow and expensive" |
| State mode live | "Lab shopping is a story, not a product" |

## Before talking to any buyer

**Ownership of what was built.** The code was written with an AI model, from a spec the owner directed. In the United States, copyright protects only human authorship: the Copyright Office's guidance says so, and the federal appeals court in Washington upheld that rule in 2025 (Thaler v. Perlmutter). How much of this codebase a court would treat as protected by copyright is a question for a lawyer. Value that does not depend on copyright: the proprietary service kept private (a trade secret, as long as it stays private), the protocol and the spec as the owner's work, the brand and domain, customer contracts, any state relationship, and the owner's knowledge. A buyer's lawyer will ask, so have the answer ready.

**The open-source decision (owner input O2).** The spec's default publishes the protocol, contract, chain client, CLI, verifier, and Python verifier under Apache-2.0. Publishing them builds trust, since anyone can check a COA without the vendor, which is the product's main claim, but it also means a buyer cannot buy exclusivity over those parts. What a buyer then buys is the hosted service, the brand, the customers, and the head start. Decide O2 before the first sale conversation, because it changes what is for sale.

**A company to sell from.** Form an entity (a Texas LLC or a Delaware C corporation; a lawyer and an accountant should choose), assign everything built to it in writing, and register the domain and accounts in its name. Search the name first: "Verified COA" is a working name and is probably too descriptive to protect as a trademark.

**The data room.** Most of it already exists, because the repository was built to be handed over (spec 5.1):

| Item | Where it is |
|---|---|
| What it does and why | [SPEC.md](../../SPEC.md), [README.md](../../README.md) |
| How it was built, task by task | [PLAN.md](../../PLAN.md), the git history (one commit per task) |
| Proof it works | `pnpm test`; CI green on Windows and Linux; the browser tests; `pnpm present` |
| The protocol, for anyone to implement | [docs/protocol.md](../protocol.md), [packages/core/test-vectors](../../packages/core/test-vectors), [tools/pyverify](../../tools/pyverify) |
| Third-party licences | `pnpm check:licenses` against [license-policy.json](../../license-policy.json) |
| No secrets in the repository | The ground rules in [CLAUDE.md](../../CLAUDE.md); GitGuardian's alert on the Azure role ID was a false positive |
| How to run it | [tools/infra/README.md](../../tools/infra/README.md), [apps/worker/README.md](../../apps/worker/README.md) |
| Costs to date | To prepare: AI subscription, Azure, domain |
| Customers, pipeline, letters of intent | To get: the most valuable page in the room |
| Corporate documents, IP assignment | To prepare with a lawyer |

## How a sale runs

```mermaid
flowchart LR
  prep["Prepare<br/>entity, IP assignment,<br/>data room, demo"] --> list["Shortlist buyers<br/>from buyers.md"]
  list --> reach["Approach<br/>warm introductions first"]
  reach --> nda["NDA, then a demo<br/>pnpm present --policy"]
  nda --> loi["Letter of intent<br/>price, structure, exclusivity"]
  loi --> dd["Diligence<br/>code, IP, contracts, finances"]
  dd --> close["Purchase agreement<br/>and closing"]
  close --> trans["Transition<br/>handover, perhaps a consulting term"]
```

Typical length for a small software company: three to six months from the first approach to closing. Run several buyers at once where possible, since competition is what lifts the price, and give exclusivity only at a signed letter of intent with a short window.

**Who to talk to.** Corporate development at the companies in [buyers.md](buyers.md), directly or through a warm introduction (a lab, an accreditation body, an industry association). For deals under a few million dollars, brokers and marketplaces for small software companies exist; they charge a success fee and widen the pool, but they mostly reach financial buyers, who pay on revenue, not strategic buyers, who pay for fit.

**Deal structures to expect.**

| Structure | When | Watch for |
|---|---|---|
| Asset purchase, cash at closing | No customers; a strategic buyer wants the technology | A low price, but a clean exit |
| Cash plus an earn-out | Some customers; the buyer doubts growth | Earn-out targets you cannot control after the sale |
| Cash plus a consulting term | The buyer needs the owner's knowledge | The length and the hours |
| Licence plus royalty | A LIMS vendor or lab group that resells | Exclusivity, minimum royalties, audit rights |
| Stock in the buyer | The buyer is a startup | That stock may be hard to sell |

## Sell or compete

| Question | If yes, lean toward |
|---|---|
| Can you get a design-partner lab within six months? | Operating |
| Will Texas, or another state, write verifiable COAs into a rule? | Operating, then a state contract |
| Is a well-funded company about to ship the same thing? | Selling or partnering, soon |
| Do you want to run a company with customers and on-call duties? | Operating |
| Is a strategic buyer offering a price you would take today? | Selling |

The spec's own warning applies to both paths ([SPEC.md](../../SPEC.md) section 2.2): earlier blockchain COA products did not fail on cryptography. They failed because labs did not adopt them and regulators did not care. Value follows adoption.
