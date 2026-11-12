# Who could buy it, and why

> Part of [the financials](README.md). Research as of 12 November 2026, from public sources linked in each row; deal values are as reported, and "undisclosed" means no price was published. Not investment advice.

The system was designed for cannabis and hemp, but it fits any industry that relies on certificates ([market.md](market.md)), so the buyers range from testing majors and quality-software companies to trust-services and cannabis compliance vendors. A buyer pays for one of four things: **a product to sell to customers it already has**, **a way into a regulator's contract**, **a defence against a competitor**, or **customers and revenue**. Today the system offers the first three; the fourth comes with the first labs ([exit-plan.md](exit-plan.md)). The best buyers are the ones for whom it is all three at once.

## The buyers likely to pay the most, in any industry

Ranked by fit and by ability to pay for a finished system before it has revenue. Research as of 12 November 2026; sizes and deals with sources. None of these companies has disclosed a price for a small pre-revenue purchase, so expect an undisclosed technology deal unless pilots bring revenue first.

```mermaid
flowchart TB
  product(("The finished system"))
  subgraph Q["Quality and supplier-compliance software"]
    q1["1 Veralto: TraceGains"]
    q5["5 Honeywell: TrackWise"]
    q9["9 Veeva"]
  end
  subgraph A["Authentication and traceability"]
    a2["2 Crane NXT"]
  end
  subgraph T["Testing majors"]
    t3["3 SGS"]
    t4["4 Eurofins"]
    t6["6 Bureau Veritas"]
    t7["7 Intertek"]
    t10["10 FoodChain ID, Mérieux"]
  end
  subgraph P["Trust services"]
    p8["8 DigiCert"]
  end
  subgraph C["Cannabis and hemp"]
    c1["Metrc, Alleaves, Smithers,<br/>Confident LIMS, below"]
  end
  product --- Q
  product --- A
  product --- T
  product --- P
  product --- C
```

| Rank | Buyer | Size | Why it fits | Appetite |
|---|---|---|---|---|
| 1 | **Veralto** (TraceGains) | Spun out of Danaher | TraceGains is a supplier-document network for food and supplements, the certificates this verifies; Veralto also owns the coding and marking that prints codes on packs | Paid $350 million cash for TraceGains, closed October 2024 ([Veralto 10-Q](https://www.sec.gov/Archives/edgar/data/1967680/000196768024000137/vlto-20240927.htm)) |
| 2 | **Crane NXT** | FY2025 revenue $1.66 billion | Authentication is its business, and it now owns pharma traceability (Antares Vision, rfXcel) | OpSec $270 million (2024), De La Rue Authentication £300 million (2025), Antares Vision €445 million (announced 2025) |
| 3 | **SGS** | 2025 sales CHF 6.9 billion; trades at about 14x EBITDA | Issues more certificates than anyone; entering hemp and kratom testing | 24 acquisitions in 2025, including the largest in its history ([SGS](https://www.sgs.com/news/2026/02/2025-full-year-results)) |
| 4 | **Eurofins** | 2025 revenue €7.3 billion | The largest network of food, pharma, and environmental labs issuing certificates | 40 acquisitions in 2025; a cannabis lab in 2026 |
| 5 | **Honeywell** (TrackWise) | Industrial group | Relying on suppliers' certificates is a recurring FDA finding against its pharma quality customers | Paid $1.3 billion for Sparta Systems (TrackWise) ([Honeywell](https://www.honeywell.com/us/en/press/2020/12/honeywell-expands-life-sciences-and-software-capabilities-through-acquisition-of-sparta-systems)) |
| 6 | **Bureau Veritas** | 2025 revenue €6.5 billion | Its LEAP 28 strategy is built on digital trust | 9 acquisitions in 2025 adding about €96 million of revenue |
| 7 | **Intertek** | 2025 revenue £3.4 billion | Supply-chain assurance | £156 million on 4 acquisitions in 2025 |
| 8 | **DigiCert** | Private; a sale at about $8 billion was explored in 2021 | Extends document signing to lab certificates | Bought Vercara (2024) |
| 9 | **Veeva** | Life-sciences software leader | Pharma quality documents (Vault QualityDocs); a supplier-certificate module fits | |
| 10 | **FoodChain ID** (Berkshire Partners) or **Mérieux NutriSciences** | FoodChain ID owns certification bodies and software; Mérieux now owns Certified Group (about $300 million revenue) | Food and supplement certificates | Serial acquirers |

**Others worth a call:**

| Group | Who | Signal |
|---|---|---|
| Lab informatics | Siemens (Dotmatics), Thermo Fisher (SampleManager), STARLIMS, LabWare, LabVantage, Agilent, Waters | Siemens paid $5.1 billion for Dotmatics (2025); StarLIMS bought Lonza's MODA (2026) |
| Trust services | Sectigo, Signicat, GlobalSign | Sectigo took Entrust's public certificates (2025); Signicat bought Inverid (2025); CyberArk paid $1.54 billion for Venafi, about 10x recurring revenue (2024) |
| Industrial inspection | Applus, TÜV SÜD, TÜV Rheinland, DNV, DEKRA, LRQA, Element | Metals and parts certificates (EN 10204 3.2); Applus bought APEM at 3.5x revenue (2025) |
| Supplier compliance | Avetta (EQT), Assent, SafetyChain, MasterControl, Ideagen | EQT paid about $3 billion for Avetta (2024); MasterControl bought Qualer (2025) |
| Traceability | TraceLink, Optel, SAP | Antares Vision paid about 7x revenue for rfXcel (2021) |
| Partners, not buyers | ILAC and IAF members (A2LA, ANAB, UKAS), USP, EDQM, ASTM D37 | IAF already runs a certificate-verification database for management systems |

How each would value it is modelled in [valuation.md](valuation.md) and in tornado 1 of [financials.html](financials.html).

## Cannabis and hemp buyers

### The map

```mermaid
flowchart TB
  product(("Verified COA"))

  subgraph T1["Best fit: they sell to labs or regulators already, and they buy"]
    metrc["Metrc / Franwell<br/>29 state contracts, Retail ID"]
    alleaves["Alleaves<br/>bought BioTrack and Akerna's software"]
    smithers["Smithers<br/>lab group, owns ACS Laboratory"]
    crane["Crane NXT<br/>three authentication deals in two years"]
    clims["Confident LIMS<br/>the leading cannabis LIMS"]
  end

  subgraph T2["Good fit: a step from their core"]
    starlims["StarLIMS<br/>active acquirer"]
    accela["Accela, Tyler Technologies<br/>state licensing software"]
    tic["Mérieux, SGS, Eurofins, NSF<br/>testing majors moving into hemp and supplements"]
    auth["SICPA, Authentix, Dover<br/>product authentication"]
  end

  subgraph T3["Partners and endorsers rather than buyers"]
    accred["A2LA, ANAB, PJLA<br/>lab accreditation"]
    hemp["U.S. Hemp Authority, ASTM D37<br/>standards and certification"]
    labs["Lab groups: Kaycha, SC Labs, ACT LAB<br/>customers first"]
  end

  subgraph T4["Weak buyers now"]
    weak["Leafly, Digimarc, Conduent<br/>distressed or divesting"]
    avax["Avalanche<br/>backs the competing approach"]
  end

  product --- T1
  product --- T2
  product --- T3
  product -.- T4
```

### Tier 1: the best fit

| Buyer | What they are | Why this fits | Appetite shown | What they would pay for |
|---|---|---|---|---|
| **Metrc** (majority-owned by Franwell) | Seed-to-sale tracking for regulators: 29 state contracts and 500,000+ users ([Metrc, Aug 2025](https://www.metrc.com/news/metrc-and-biotrack-announce-strategic-partnership/)). Raised $50M in 2018 ([TechCrunch](https://techcrunch.com/2018/10/25/metrc-whose-tracing-system-helps-regulators-track-cannabis-from-seed-to-sale-just-raised-50-million-including-from-tiger-global)). | Retail ID already puts a QR code on every unit that opens the COA (about a million codes a week). It shows a COA but cannot prove the PDF is the lab's. This adds proof, batch history across labs, and state mode, which is a regulator feature. | The BioTrack government business moved under it in 2025 ([MJBizDaily](https://mjbizdaily.com/?p=406743)) | A state-mode product to sell into its existing contracts; a defence against a verifiable alternative |
| **Alleaves** | Cannabis software consolidator | It bought BioTrack from Forian for $30M ([SEC, Feb 2023](https://www.sec.gov/Archives/edgar/data/1829280/000114036123006194/brhc10047564_ex99-1.htm)) and financed the $5M purchase of Akerna's MJ Freeway, MJ Platform, and Leaf Data Systems ([MJBizDaily](https://mjbizdaily.com/akerna-sells-cannabis-software-businesses-for-5-million/)) | Two compliance-software buys in 2023 | A compliance module for its platforms; it buys cheaply (Akerna at about 0.4 times revenue) |
| **Smithers** | Testing and consulting group with cannabis labs in AZ, IL, MA, NJ, NY, and OH | It bought ACS Laboratory in August 2026 ([ACS](https://www.acslab.com/acs-news/smithers-acquisition-of-acs-laboratory)), the lab behind the Blockticity NFT COAs. It now owns a lab that already sells "blockchain COAs" as a feature, on a vendor's chain. | Four cannabis lab acquisitions, 2021 to 2026 | A COA-verification feature it owns across all its labs, instead of renting one |
| **Crane NXT** (Crane Authentication) | Authentication and security printing; FY2025 revenue $1.66B ([results](https://www.barchart.com/story/news/166298/crane-nxt-announces-fourth-quarter-and-full-year-2025-results-raises-annual-dividend-by-6)) | Document and product authentication is its business; this is authentication of lab documents | OpSec for $270M (2024), De La Rue Authentication for £300M (2025), Antares Vision for €445M (announced 2025) | A vertical product and a regulated-market foothold |
| **Confident LIMS** (formerly Confident Cannabis) | The cannabis and hemp LIMS most labs know | Its COA-sharing integration makes anchoring a natural add-on: the LIMS produces the COA, this proves it | No acquisitions found; private | A differentiating feature for its labs; licensing is the likelier first deal. Its free tier already gives clients QR codes and shareable links ([pricing](https://confidentlims.com/pricing)), so it competes with a QR service but not with verification |

### Tier 2: a step from their core

| Buyer | What they are | Why this fits | Signal |
|---|---|---|---|
| **StarLIMS** (Turn/River) | Enterprise LIMS | Regulated-lab software; a verification layer for any LIMS's certificates, not only cannabis | Bought Labstep (2023) and Lonza's MODA platform (March 2026, [Business Wire](https://www.businesswire.com/news/home/20260325176257/en/StarLIMS-to-Acquire-the-MODA-Platform-from-Lonza-Expanding-Deeper-Into-Manufacturing-Operations-Quality-Control)); itself sold in January 2026, reportedly for about $200M |
| **Accela** | Licensing and permitting software for state and local government, including cannabis licensing | State mode is a regulator product; Accela already sells to the agencies that would buy it | Private-equity owned (Berkshire Partners; Francisco Partners invested in 2023) |
| **Tyler Technologies** | Public-sector software; FY2025 revenue $2.3B, 87% recurring ([SEC](https://www.sec.gov/Archives/edgar/data/860731/000086073126000013/a991earningsrelease12312025.htm)) | The same, at larger scale | Four acquisitions in 2025 for about $91.5M in total (secondary source) |
| **Mérieux NutriSciences** | Food and supplement testing; now owns Certified Group (about $300M revenue, 31 labs), which holds a stake in a Kaycha hemp lab ([PR Newswire, Oct 2026](https://www.prnewswire.com/fr/communiques-de-presse/merieux-nutrisciences-finalise-lacquisition-de-certified-group-et-devient-le-leader-danalyses-alimentaires-en-amerique-du-nord-302915608.html)) | Verifiable certificates for food and supplement testing, the adjacent market (see [market.md](market.md)) | Just closed a large deal |
| **SGS** | Testing major; FY2025 revenue CHF 6.9B | Bought Murray-Brown Labs in 2026, adding hemp, kratom, and kava testing ([SGS](https://www.sgs.com/en-us/news/2026/03/sgs-acquires-murray-brown-laboratories-expanding-food-safety-and-nutraceutical-testing-in-nam)) | Entering exactly these categories |
| **Eurofins** | Testing major; FY2025 revenue €7.3B; 40 bolt-on deals in 2025 | Bought High North Laboratories, a Canadian cannabis lab, in May 2026 | Buys constantly, mostly labs |
| **NSF** | Certification and supplement testing | Bought Cambium Analytica (supplement testing) in October 2025 | Supplements are the adjacent market |
| **MilliporeSigma** (Merck KGaA) | Reference standards and materials for cannabis testing; a blockchain COA-sharing service, CertForward, is reported (check before relying on it) | Already sells to every cannabis lab, and is reported to be in COA sharing | Large, acquisitive parent |
| **SICPA** | Security inks and authentication; already offers CERTUS with Ionization Labs for cannabis potency data | It knows the market and has a product; this one is more open and more complete | No deals found 2024 to 2026 |
| **Authentix** (Blue Water) | Authentication | Bought Nanotech Security's assets for $10M (2024) | Small, opportunistic deals |
| **Dover / Markem-Imaje** | Coding, marking, track and trace | Bought Systech (serialization, about 170 staff) in 2020 | Track and trace for regulated products |

### Tier 3: partners first

These are better as partners, endorsers, or customers than as buyers, and each makes the product easier to sell or to sell later:

| Who | Role | What to ask for |
|---|---|---|
| **A2LA, ANAB, PJLA** | The bodies that accredit labs to ISO/IEC 17025, which Texas requires (25 TAC §300.302(b)) | A mention, a webinar, or a pilot: accreditation bodies care about whether a certificate is genuine |
| **U.S. Hemp Authority** | Industry certification; launched an adult-use hemp certification in October 2024, with FoodChain ID as certifying body | Verifiable COAs as part of the certification |
| **ASTM Committee D37** | Wrote D8558, the guide for blockchain COAs | Participation; a protocol that meets or extends the guide |
| **Lab groups:** Kaycha (nine states; the Massachusetts state testing contract), SC Labs (Riverside-backed), ACT LAB (expanding, bought a New Jersey lab in 2026) | Customers first | A paid pilot; later, the buyer of last resort for a lab-owned product |
| **Texas labs** accredited for consumable hemp | The first customers (owner input O5) | A design partnership |

### Tier 4: weak buyers today

| Who | Why not now |
|---|---|
| Leafly | Delisted in January 2025; market value about $2M against $35M revenue |
| Digimarc | Recurring revenue fell from $20.0M to $13.7M in 2025 |
| Conduent | Selling businesses, not buying |
| Avalanche and its funds | Back Blockticity's approach on their own chain |
| WM Technology (Weedmaps) | Profitable and able to pay, but a consumer marketplace; a better partner for the shopper side than a buyer |

## How to approach them

```mermaid
sequenceDiagram
  actor Owner
  participant Lab as Design-partner lab
  participant Partner as Accreditation body or LIMS
  participant Buyer as Tier 1 buyer
  Owner->>Lab: A free pilot: real COAs, real QR codes
  Lab-->>Owner: A reference and a quote
  Owner->>Partner: Show the pilot and ask for an integration or a mention
  Partner-->>Owner: Distribution, or a licence deal
  Owner->>Buyer: Warm introduction, through the lab or the partner
  Buyer->>Owner: NDA, then a demo: pnpm present --policy
  Owner->>Buyer: The data room
  Buyer-->>Owner: Letter of intent
```

- **Lead with the customer.** A buyer's first question is "who uses it?" One lab's quote is worth more than any slide.
- **Approach through someone they trust.** Labs know their LIMS vendor and their accreditation body. Metrc and the testing majors know the regulators.
- **Talk to two at once.** Metrc and Crane NXT, or Smithers and Confident LIMS, value the same product for different reasons. Competition sets the price.
- **Bring the policy demo.** State mode is what a regulator vendor (Metrc, Accela, Tyler) cannot easily build alone, because it needs labs on a shared protocol first.
- **Watch the competitive flags.** Smithers now owns the lab behind Blockticity's COAs, so that relationship may change. Mérieux now has hemp-testing exposure through Certified Group.

What each would pay is in [valuation.md](valuation.md); how to pitch each is in [pitch.md](pitch.md).
