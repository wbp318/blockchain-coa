# How to pitch it

> Part of [the financials](README.md). Every claim here is one the product can back up today, or is marked as a plan. Re-check the competitor claims before using them in sales material ([SPEC.md](../../SPEC.md) section 2.4 says why).

## In one sentence

| For | Say |
|---|---|
| Anyone | Scan the code on any certificate of analysis or test certificate (for a hemp product, a drug ingredient, a steel plate, an aircraft part) and know in two seconds whether it is the issuer's real, current document, and how many times that batch was tested. |
| A lab | Every COA you issue becomes provably yours: anyone can check it against a public record, without trusting a website, ours included. |
| A regulator | See lab shopping as it happens, without collecting a single result. |
| A buyer | The verification layer for certificates of analysis and test certificates in any industry: a protocol, a hosted service, and a regulator mode, built and tested, ready to sell to the issuers you already serve. |
| An investor | Texas already requires a QR code that verifies a COA's authenticity. This is the product that makes that requirement mean something, and it scales to every state's lab rules. |

## By industry

| Industry | The problem, in their words | The pitch |
|---|---|---|
| Aerospace parts | AOG Technics doctored genuine release certificates for more than 60,000 engine parts | "Every release certificate checkable against the issuer's own public record, in seconds, by anyone in the chain." |
| Metals | Falsified mill and material test results (Sapa, Bradken, Kobe Steel); EU product passports for iron and steel are coming | "Record each EN 10204 certificate when it is issued; any later edit, and every retest, shows." |
| Pharmaceutical ingredients | Diethylene glycol sold as glycerin on false certificates has killed hundreds of children; FDA cites manufacturers who rely on suppliers' certificates | "Prove the certificate came from the original maker and no trader re-papered it, as ICH Q7 already asks brokers to." |
| Food and supplements | Peanut Corporation of America's invented certificates; 21 CFR 111.75 supplier qualification | "Supplier certificates you can verify on arrival, and re-confirm without a phone call." |
| Testing majors | Their certificates are their product, and their brand is what gets forged | "Make every certificate you issue provable, worldwide, without anyone trusting a website." |
| Cannabis and hemp | Inflated potency and lab shopping | The story below |

## The story, in order

```mermaid
flowchart LR
  p["1. The problem<br/>a COA is a PDF anyone can edit;<br/>batches are lab-shopped"] --> w["2. Why now<br/>Texas requires a QR code that<br/>verifies authenticity; 2027 adult-use bills;<br/>federal hemp rules changing"]
  w --> s["3. What it does<br/>a fingerprint of every sample and COA<br/>on a public blockchain"]
  s --> d["4. The demo<br/>a genuine COA, an edited one,<br/>a batch tested at two labs"]
  d --> diff["5. Why it is different<br/>open, verifiable without us,<br/>sample committed before results"]
  diff --> m["6. The business<br/>per-lab subscription,<br/>then state contracts"]
  m --> ask["7. The ask<br/>a pilot, an introduction,<br/>a licence, or a price"]
```

**1. The problem.** A certificate of analysis is a PDF. Anyone with a PDF editor can change a number on it, and a shopper, a store, or an inspector holding one cannot tell. Batches that fail at one lab can be taken to another until one passes. The studies are public: retail flower in Colorado averaged 23% below the THC on its label; reported THC in Nevada and Washington bunches just above 20%; a Massachusetts shelf audit in 2026 found 13 of 63 flower products outside their labelled range ([SPEC.md](../../SPEC.md) section 2.1, with sources). Be precise: the enforcement record shows inaccurate results. It does not yet show many cases of doctored documents. The pitch is that a COA should be provable, not that forgery is rampant.

**2. Why now.** Texas's consumable hemp rules, amended effective 31 March 2026, require a COA to carry a "QR code on the COA verifying the authenticity of testing conducted at an accredited laboratory" (25 TAC §300.301(d)(10)). They do not say how. A QR code that opens a lab's web page satisfies the letter; one that anyone can check against a public record satisfies the purpose. The 2027 session opens 12 January with three adult-use bills that put a new regulator, TDLR, in charge of licensing testing labs ([docs/research/texas-2027-bills.md](../research/texas-2027-bills.md)). Rules written in 2027 and 2028 are the opening. Most of the federal hemp redefinition takes effect on 11 December 2026, and hemp testing must move to DEA-registered labs on 1 January 2027: the products that remain will need more demanding COAs ([market.md](market.md)).

**3. What it does.** The lab records each sample when it arrives, before any result exists, and each COA when it is approved. Only fingerprints go on the public record: no results, no names. Scanning the QR code checks the COA against that record in the shopper's own browser and shows whether it is current, replaced, or withdrawn, and how many samples and COAs the lab recorded for the batch.

**4. The demo.** Below.

**5. Why it is different.** Blockchain COAs exist (Blockticity with ACS Laboratory, CannaTrack, SICPA CERTUS, HealthLOQ). What they publish does not show the things this one does:

| | Others, as publicly described | This |
|---|---|---|
| Check a COA without the vendor's website | Not shown | Yes: anyone can read the contract on the public chain, and the verifier and protocol are built to be published, with a Python verifier written separately |
| Sample committed before the result exists | Not described | Yes |
| How often a batch was tested | Not described | Yes, and across every lab in state mode |
| A lab can leave the vendor and keep its history | Not described | Yes: the lab holds its own identity |
| What goes on-chain | Screenshots and metadata (Blockticity) | Fingerprints only |
| Tokens or NFTs | An NFT per COA (Blockticity) | None |

**6. The business.** A subscription per lab, priced well under what a lab pays for its LIMS, plus a per-state contract for state mode later ([business-model.md](business-model.md)).

**7. The ask.** Always end with one specific next step: a pilot, an introduction, a licence term sheet, or a price.

## The demo: seven minutes

Run `pnpm present --policy` before the meeting. With `--phone` (and `cloudflared` installed) the audience can scan the codes with their own phones.

```mermaid
sequenceDiagram
  actor P as Presenter
  participant Page as Presenter page
  participant V as Verifier on a phone
  P->>Page: Open http://localhost:8800/present
  P->>V: Scan "A genuine, current COA"
  V-->>P: Authentic and current, the lab, the batch history
  P->>Page: Click "Issue a new COA"
  P->>V: Scan it at once: Recording in progress
  V-->>P: Ten seconds later: Authentic and current
  P->>V: Drop the edited PDF (one number changed)
  V-->>P: Not on record
  P->>V: Scan "A COA changed on the lab's server"
  V-->>P: Does not match the lab's record
  P->>V: Scan "A lot taken to a second lab"
  V-->>P: Tested at 2 labs, never the other lab's result
  P->>V: Open a COA a minute or more old
  V-->>P: Sealed into Ethereum
```

| Minute | Show | Say |
|---|---|---|
| 0 to 1 | A genuine COA on a phone | "This is what a shopper sees after scanning the label. It is checked on the phone, against a public record." |
| 1 to 2 | Issue a COA live | "The lab approves; the record is on the blockchain in seconds. Issuing never waits for it." |
| 2 to 3 | The edited PDF | "One number changed, 0.21 to 0.11. The record does not know this file." |
| 3 to 4 | Altered on the lab's server | "Even the lab's own server cannot change a COA after it is recorded." |
| 4 to 5 | The corrected and withdrawn COAs | "Corrections link to the new COA. Withdrawals say why. Nothing is deleted." |
| 5 to 6 | The lot taken to a second lab | "Lab B failed this lot; the client took it to another lab. The page shows two labs tested it, and never says what Lab B found." |
| 6 to 7 | "Sealed into Ethereum" and the independent page | "Every day the lab's records are sealed into Ethereum. Anyone can re-check all of this without us." |

## By audience

### A lab (the first customer)

What they get: COAs that prove themselves, a QR code that meets the Texas rule's purpose and not just its letter, a defence when a client or competitor claims a report was altered, and a selling point to clients ("our reports are verifiable").

What it asks of them: record each sample at intake, and publish each COA through the console or the API. No cryptocurrency, no wallet for staff; the lab's admin uses a hardware wallet a few times a year.

The offer: a free pilot of three months, then a price fixed for the first year. A design partner shapes the product and gets the lowest price.

Their likely worries: "It's more work" (intake is one form; the agent and LIMS integrations come in phase 9). "Batch history will show our clients' retests" (only to people holding a COA for that batch, and only counts; every lab using it is in the same position, which is the point). "What if you go out of business?" (the lab owns its identity, and its records stay on a public blockchain; once the verifier and protocol are published, every COA stays verifiable without us).

### A regulator (Texas DSHS today, TDLR for adult use)

What they get: authentic COAs they can check without a database of their own; in state mode, a view of which batches were tested at more than one lab, as it happens; an audit trail no lab can rewrite; and no central store of results to secure.

The ask: a meeting to show state mode, and language in the rules that names verifiable COAs (a QR code checkable against a public record, with the sample committed before results). Not an endorsement of this product: rules should name the property, so any vendor can meet it.

### A buyer

Lead with the fit from [buyers.md](buyers.md):

| Buyer type | The value story |
|---|---|
| Quality software (Veralto's TraceGains, Honeywell's TrackWise, Veeva) | "Your customers already collect supplier certificates in your product. This makes each one provable, which FDA keeps citing them for not doing." |
| Testing majors (SGS, Eurofins, Bureau Veritas, Intertek) | "Every certificate you issue, verifiable by anyone, anywhere: a trust service you can sell to every client." |
| Authentication (Crane NXT) | "Document authentication for regulated industries, with traceability you already own (Antares, rfXcel)." |
| Trust services (DigiCert, Sectigo) | "You sign documents; this proves lab certificates, with batch history no signature can show." |
| Track and trace (Metrc) | "Retail ID shows a COA; this proves it, and adds a regulator product your contracts can carry." |
| A lab group (Smithers) | "Own the verification feature across all your labs instead of renting one on someone else's chain." |
| Authentication (Crane NXT, SICPA) | "Document authentication for a regulated vertical, with a regulator product and an open protocol." |
| A LIMS (Confident LIMS, StarLIMS) | "Your LIMS makes the COA; this proves it. A differentiator your competitors lack." |
| Government software (Accela, Tyler) | "State mode is a regulator product that needs labs on a shared protocol first. This is that protocol." |

### An investor

Lead with why now (the Texas rule and the 2027 session), the built product (the demo, the test suite, CI), the market in [market.md](market.md), and the path from one lab to a state contract. Be plain that there are no customers yet and that the next money buys the first labs.

## The deck: twelve slides

| # | Slide | Content |
|---|---|---|
| 1 | Title | The one-sentence pitch; a phone showing "Authentic and current" |
| 2 | The problem | A COA is a PDF; the potency studies; lab shopping |
| 3 | Why now | The Texas rule text; the 2027 bills; TDLR |
| 4 | How it works | The system diagram from the [README](../../README.md), simplified |
| 5 | The demo | Screenshots, or run it live |
| 6 | What a check proves | And what it does not ([SPEC.md](../../SPEC.md) section 3.3) |
| 7 | Why it is different | The table above |
| 8 | State mode | The two-lab diagram ([policy-explainer.md](../policy-explainer.md)) |
| 9 | The market | From [market.md](market.md) |
| 10 | The business | Pricing and unit costs from [business-model.md](business-model.md) |
| 11 | Status | Built and tested: phases done, CI, what is next |
| 12 | The ask | One specific next step |

## Objections and answers

| They say | Answer |
|---|---|
| "Why a blockchain? A signed PDF would do." | A signature proves who signed, not what else they signed or later withdrew, and it cannot show a batch's other tests. A public append-only record does all three, and nobody, including us, can quietly change it. |
| "Our LIMS already gives us free QR codes and links." | A link opens a page; it proves nothing about the PDF someone holds, and anyone can host a page. This checks the document against a public record, shows the batch's other tests, and works without anyone's website. Keep the LIMS: this proves what it produces. |
| "Metrc Retail ID already does this." | Retail ID shows the COA its system holds. It does not let anyone prove a PDF from any other source is the lab's, or show tests at other labs. The two work together. |
| "Coinbase prohibits cannabis businesses." | Its policy covers Coinbase's accounts and services. The system uses none; it records on Base, a public network anyone can use, and seals into Ethereum ([SPEC.md](../../SPEC.md) section 8.4). |
| "What if Base goes down or changes history?" | Issuing never waits on the chain, and every day's records are sealed into Ethereum, so they stay provable without Base. |
| "Labs won't want batch history public." | It is shown only to someone holding a COA for that batch, as counts and dates. Honest labs gain from it: lab shopping takes their customers. |
| "Can you see our results?" | Only fingerprints go on-chain; results stay on the lab's service and are served only to someone with the COA's link. |
| "Who runs this in seven years?" | The lab owns its identity, the records are on a public blockchain, and the verifier and protocol, with test vectors and a second implementation, are built to be published. Once they are, any COA stays verifiable even if the operator disappears. |
| "Was it built by AI?" | Yes, from a detailed specification, with 80 test files, a Python verifier written separately that agrees on every vector, and CI on two operating systems. The contract gets an independent review before mainnet. |
| "It's one person." | True today. The ask funds the first labs; the code was built to be handed over. |

## What never to claim

- That a verified COA proves the results are accurate. It proves the lab recorded exactly this document, and when.
- That COA forgery is widespread. The public record shows inaccurate results; say so.
- That a competitor lacks a feature, unless their own published material shows it. Their internals are undisclosed.
- That the product is endorsed by a regulator, an accreditation body, or a lab, before it is, in writing.
- Specific savings, revenue, or valuation figures to a lab or regulator. Those are for buyers and investors, and from [valuation.md](valuation.md), with its ranges.

## Templates

**To a lab (first email).**

> Subject: Verifiable COAs for [lab name], free pilot
>
> Texas now asks for a QR code on each COA "verifying the authenticity of testing". We have built a way to make that QR code mean something: anyone who scans it checks the COA against a public record, so nobody can pass off an edited copy as yours, and your clients can show their customers proof rather than a PDF.
>
> We are looking for one accredited lab to pilot it free for three months and help shape it. Fifteen minutes on a call and I can show it working on your phone. Would [two times] work?

**To a buyer (corporate development).**

> Subject: COA verification layer, built and tested, open to partnership or acquisition
>
> We have built a verification layer for lab certificates of analysis: an open protocol on public blockchains, a hosted service for labs, and a state mode that lets a regulator see a batch tested at several labs without collecting results. It fits [their product] because [one line from the table above]. It is fully tested and runs end to end; we are [piloting with a lab / talking to a regulator]. Could I show you a seven-minute demo?

**To a regulator.**

> Subject: Verifiable COAs and lab shopping, a demonstration
>
> Your rules ask for a QR code on each COA that verifies the authenticity of testing. We would like to show you, in fifteen minutes, how that can be checked against a public record, and how a state could see a batch tested at more than one lab without holding any results. We are not asking for an endorsement, only for your view of what a rule should require.
