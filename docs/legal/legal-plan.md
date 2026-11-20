# Legal plan

> **Not legal advice.** This is a plan and a list of questions for the owner's counsel, Ellender & Ellender of Mer Rouge, Louisiana, and for a certified public accountant. Laws and cases are named so counsel can check them, not as conclusions. Nothing here should be acted on without counsel's review.

| | |
|---|---|
| Owner | William Brooks Parker, domiciled in East Carroll Parish, Louisiana |
| Counsel | Ellender & Ellender, Mer Rouge, Louisiana |
| What is owned | The Verified COA system: code, smart contract, protocol, specification, test vectors, documentation, designs, and business materials ([LICENSE](../../LICENSE)) |
| The goal | Sell or license the finished system to whoever will pay what it is worth, in any industry and any country ([docs/financials/exit-plan.md](../financials/exit-plan.md)) |
| Status, 12 November 2026 | Built through phase 8 of 12; the repository is private; nothing has been published; a proprietary LICENSE, all rights reserved, is in place, and every package is marked `UNLICENSED` |

## The plan at a glance

```mermaid
flowchart TB
  subgraph NOW["Now, before anything is published"]
    n1["1. Confirm sole ownership<br/>including any spouse or employer claims"]
    n2["2. The patent question<br/>a provisional application before any disclosure"]
    n3["3. Form the company<br/>assign everything to it"]
  end
  subgraph SOON["Before the first customer or demo outside an NDA"]
    s1["4. Trademark clearance and filing"]
    s2["5. Copyright registration<br/>with the AI disclosure"]
    s3["6. NDA, pilot agreement,<br/>terms of service, privacy policy"]
    s4["7. Regulatory and crypto review<br/>cannabis, hemp, payments, export"]
  end
  subgraph SALE["Before selling or licensing"]
    x1["8. Tax structure for a sale<br/>with a CPA"]
    x2["9. Sale and licence documents<br/>LOI, purchase or licence agreement"]
    x3["10. Diligence answers ready<br/>IP, licences, no secrets, contracts"]
  end
  NOW --> SOON --> SALE
```

The first three steps are the time-sensitive ones: a public disclosure can end patent rights, and ownership has to be clean before anything can be assigned or sold.

## 1. Confirm who owns it

| Question | Why it matters | For counsel |
|---|---|---|
| Is the owner the sole author and owner of everything in the repository? | A buyer's first diligence question; every sale or licence warrants it | Confirm; collect the evidence (the git history, 87 commits under the owner's account, the specification written by the owner) |
| Was the owner married at any time while it was built? | Louisiana is a community property state. Property acquired during the community through the effort, skill, or industry of either spouse is generally community property (Louisiana Civil Code art. 2338). For copyrights, the Fifth Circuit held in *Rodrigue v. Rodrigue*, 218 F.3d 432 (5th Cir. 2000), that the author-spouse keeps the copyright and its management while the economic benefits may belong to the community | Whether a spouse's consent, acknowledgment, or waiver is needed for an assignment or sale; how a patent would be treated |
| Does the owner have an employer, client, or school with an invention-assignment or moonlighting clause? | Such clauses can claim work done on one's own time, especially with related subject matter or employer equipment | Review any such agreement |
| Did anyone else contribute code, designs, or text? | Each contributor needs a written assignment | None known: the code was written by the owner directing an AI model; confirm |
| Who owns the AI model's output? | The model's provider terms generally assign output to the user. US copyright protects only human authorship: the Copyright Office's guidance (2023, and its 2025 report on copyrightability) and *Thaler v. Perlmutter* (D.C. Cir. 2025) | What can be registered; how to describe the human contribution (the specification, the design, the selection and arrangement, the decisions); how much protection rests on trade secret and contract instead |

## 2. Protect the inventions: the patent question

```mermaid
flowchart LR
  a["Now: repository private,<br/>nothing published"] --> b{"Patentable inventions?<br/>patent attorney's view"}
  b -->|yes| c["File a provisional application<br/>before any public disclosure"]
  b -->|no| d["Rely on trade secret,<br/>copyright, and contracts"]
  c --> e["12 months to file the<br/>full application"]
  c --> f["Now safe to disclose:<br/>P8.4 source verification,<br/>publishing, public demos"]
  d --> f
```

- **Why now.** US law gives an inventor one year from their own public disclosure to file (35 U.S.C. 102(b)(1)); most other countries give none. The disclosures on the plan are close: verifying the contract's source on a block explorer (PLAN task P8.4), publishing any part of the code (spec O2), and any public demonstration, including the phone demonstration through a public tunnel.
- **Candidates to discuss with a patent attorney** (whether any is new and non-obvious is the attorney's judgment, after a search): recording a sample's commitment before its result exists and checking the order; batch references that link every test of a batch without revealing the batch (a verifiable random function over the tracking number); a shared batch-reference authority that shows a batch tested at several labs without collecting results (state mode); signer invalidation with void windows that keeps voided records visible; daily sealing of one chain's logs into another with proofs carried in certificate bundles.
- **A provisional application** costs a modest attorney fee plus a filing fee, holds the filing date for twelve months, and can be listed in a sale ("patent pending"). Even an option to file adds to what a buyer pays.
- Until this is settled, demonstrate only under a non-disclosure agreement.

## 3. The company

```mermaid
flowchart TB
  q{"First money in:<br/>a buyer, or investors?"}
  q -->|"a buyer or licensees"| llc["Louisiana LLC<br/>simple, pass-through tax,<br/>registered office in East Carroll Parish"]
  q -->|"venture investors"| corp["Delaware C corporation<br/>what investors expect;<br/>registered to do business in Louisiana"]
  llc --> assign["IP assignment from the owner<br/>to the company"]
  corp --> assign
  assign --> ops["Operating agreement or bylaws, EIN,<br/>bank account, registered agent, annual filings"]
```

| Step | Notes for counsel |
|---|---|
| Choose the form | A Louisiana LLC is the natural default for a Louisiana-domiciled owner selling or licensing the product; a Delaware C corporation if venture investors come first. Consider whether a later sale is easier as a sale of the company's interests or of its assets (see section 8) |
| Name | Clear the name with the Louisiana Secretary of State and in a trademark search (section 4) before filing. "Verified COA" is a working name |
| Formation | Articles of organization (or incorporation) and the initial report with the Louisiana Secretary of State; a registered agent; an operating agreement that allows a sale or licence of the IP; an EIN; a business bank account |
| IP assignment | A written assignment from the owner to the company of everything in section 1's list, including copyrights, any patent rights and applications, trade secrets, the domain and accounts, and the right to sue for past infringement. Then update the [LICENSE](../../LICENSE) to name the company |
| Local requirements | Any parish or municipal occupational licence; Louisiana tax registration if the company will sell services in Louisiana |

## 4. Trademarks

- Pick a product name that can be protected; descriptive names such as "Verified COA" are hard to register.
- A clearance search before use, then a federal application at the USPTO (an intent-to-use application can be filed before launch), in the classes for software and online services.
- Register the matching domain names; record them as company assets.

## 5. Copyright and trade secrets

| Measure | Why |
|---|---|
| Register the copyright in the specification, the documentation, and the code, disclosing the AI-generated material as the Copyright Office requires | Registration is needed before suing for infringement of a US work, and early registration preserves statutory damages and fees |
| Keep the repository private, with access logged and limited | Trade secret protection (the federal Defend Trade Secrets Act; the Louisiana Uniform Trade Secrets Act, La. R.S. 51:1431 and following) requires reasonable secrecy measures |
| A mutual NDA before every demo, pilot, or sale conversation | Keeps disclosures confidential and protects the patent option |
| The [LICENSE](../../LICENSE): proprietary, all rights reserved, confidentiality clause | Done 12 November 2026; counsel to review its wording |
| Third-party licences | Every dependency is checked against an allow-list (`pnpm check:licenses`); the record goes in the data room. Counsel to confirm the allow-list suits a sale |
| The open-source decision (spec O2) | Decided for now: nothing is published. If parts are published later (which lets anyone verify a certificate without the vendor), choose the licence with counsel, after the patent question, and with any buyer's view |

## 6. Contracts the business needs

```mermaid
flowchart LR
  owner(("The company"))
  owner --- nda["Mutual NDA<br/>every demo and pilot"]
  owner --- pilot["Pilot or design-partner<br/>agreement"]
  owner --- tos["Terms of service, SLA,<br/>privacy policy, DPA"]
  owner --- oem["OEM, white-label, reseller<br/>agreements"]
  owner --- foul["Exclusive field-of-use<br/>licence, by industry"]
  owner --- src["Source-code or<br/>enterprise licence"]
  owner --- gov["Government contract<br/>state mode"]
  owner --- apa["Letter of intent, asset or<br/>interest purchase agreement"]
  owner --- cons["Contractor agreements<br/>with IP assignment"]
```

| Contract | When | Key terms for counsel |
|---|---|---|
| Mutual NDA | Before any demo or sale talk | Covers the code, the specification, and inventions; survives termination |
| Pilot agreement | The first issuer (a lab or manufacturer) | Free or discounted term; feedback rights; the company keeps all IP, including improvements; disclaimers; the issuer's own on-chain identity stays the issuer's (spec 5.1) |
| Terms of service, service level agreement | The first paying customer | The disclosures in spec 10.3 (what the public blockchain shows); uptime; limits of liability; what a verification does and does not prove (spec 3.3) |
| Client terms template, for each lab's own customers | Before the first lab issues COAs | What the lab must tell the producers it tests for before any sample is recorded (ISO/IEC 17025 4.2, spec 10.3): the template is [client-terms-template.md](client-terms-template.md), with its questions for counsel |
| Privacy policy, data processing addendum | The first customer; any EU customer (GDPR) | Little personal data (staff accounts, contact details); nothing personal goes on-chain |
| OEM, white-label, reseller | A LIMS or quality-software partner | Revenue share, minimums, support, brand use, who owns the customer |
| Exclusive field-of-use licence | Licensing by industry ([exit-plan.md](../financials/exit-plan.md)) | Precise field definitions (by industry and region); exclusivity conditions and minimums; royalties and audit rights; improvements and who owns them; what happens to the protocol if it is later published |
| Source-code or enterprise licence | A large testing group running it itself | Scope, confidentiality, support fees, no sublicensing |
| Government contract | State mode for a regulator | Procurement rules; insurance; data ownership; termination; who holds the batch-reference key |
| Letter of intent; purchase agreement | A sale | Price, structure, exclusivity window, conditions; in the agreement, warranties on IP ownership, third-party licences, and no infringement; indemnities; escrow or holdback; any consulting term |
| Contractor agreements | Anyone hired to help | Work made for hire where possible, plus a present assignment of all IP, and confidentiality |

**Non-competition in a sale.** Louisiana generally voids agreements not to compete, with exceptions; one allows the seller of a business's goodwill to agree not to compete within specified parishes or municipalities for up to two years (La. R.S. 23:921). A buyer will ask for one; counsel should draft it within the statute.

## 7. Regulatory review

| Area | Question for counsel |
|---|---|
| Cannabis | The company sells software to state-licensed labs; adult-use marijuana remains federally controlled (state-licensed medical marijuana moved to Schedule III in April 2026). Exposure for a software vendor; banking and payment-processor restrictions (some processors exclude cannabis-related businesses); federal grants exclude cannabis work |
| Hemp | Federal hemp redefinition effective 11 December 2026; any state hemp rules where the company's customers operate, including Louisiana's and Texas's; whether the service makes any regulatory claim |
| Other industries | Selling into pharmaceuticals, supplements, food, aerospace, or metals: contract terms that state the system proves a certificate's origin and integrity, not the truth of its results (spec 3.3), so customers do not rely on it as a substitute for testing required by FDA rules (21 CFR 211.84, 111.75) |
| Cryptocurrency used for fees | The service holds a small balance of ETH to pay blockchain fees. Tax treatment (the IRS treats virtual currency as property); accounting; confirmation that paying its own fees is not money transmission; which exchange or wallet terms allow it (spec rule R5); no token is issued, so no securities question arises from the product itself |
| Export controls | The software uses standard cryptography (SHA-256, ECDSA, AES); classification under the Export Administration Regulations before shipping it or selling it abroad, and whether publication would change that |
| Government sales | Registration and procurement rules for state contracts (state mode); any lobbying or contact rules when meeting regulators about rules |
| Privacy | US state privacy laws for staff and customer contacts; GDPR for EU customers |

## 8. Tax: for a CPA with counsel

| Question | Why it matters |
|---|---|
| Sale of assets, or of the company's interests or stock? | The tax result and the buyer's preference often differ; decide the entity with this in mind (section 3) |
| How is a sale of self-created software taxed? | Copyrights and similar property created by the seller's own efforts are generally not capital assets in the creator's hands (Internal Revenue Code §1221(a)(3)), while transfers of patents by their inventor can qualify for capital-gain treatment (§1235). Whether a patent filing changes the outcome |
| Qualified small business stock (§1202) | If a C corporation is chosen, whether the exclusion could apply and what holding period and limits are current |
| Installment sales, earn-outs, royalties | Timing of income; Louisiana income tax on each |
| Costs to date | The AI subscription, cloud, domain, and legal costs: what is deductible or capitalised |

## 9. Insurance

Technology errors and omissions, and cyber liability, before the first paying customer; general liability; directors and officers insurance if outside investors join. Government contracts and larger customers will set minimums.

## 10. What a buyer's lawyers will ask for

| Item | Status |
|---|---|
| Proof of ownership and the IP assignment to the company | To prepare (sections 1 and 3) |
| Any patent filings | To decide (section 2) |
| Trademark search and filings | To prepare (section 4) |
| Copyright registrations | To prepare (section 5) |
| Third-party licence report | Exists: `pnpm check:licenses` |
| No secrets in the code | Exists: the ground rules in [CLAUDE.md](../../CLAUDE.md); one GitGuardian alert, a false positive |
| Customer, pilot, and partner contracts | None yet |
| Security review of the contract (spec O9), penetration test | Planned for phase 10 |
| The LICENSE and the open-source decision | Done; counsel to review |

## Questions to bring to Ellender & Ellender

1. Ownership: does anything (marriage, employment, other contributors, the AI provider's terms) affect sole ownership, and what documents fix it?
2. Which entity, formed when, and how should the IP be assigned to it?
3. Can we involve a patent attorney now, before task P8.4 or any public demonstration, and file a provisional application if warranted?
4. Please review the [LICENSE](../../LICENSE) notice and the confidentiality approach.
5. Which contracts first: the NDA and the pilot agreement?
6. The regulatory questions in section 7, especially the cannabis exposure for a software vendor, and the cryptocurrency used for fees.
7. With a CPA: the tax structure for a sale or licence (section 8).
8. For a sale: a non-competition clause within La. R.S. 23:921, and the warranties and indemnities to expect.
9. For licensing by industry: how to define fields and protect improvements.
10. Insurance needed before the first customer.
11. Review the client terms template ([client-terms-template.md](client-terms-template.md)) and the questions in its Part D, before any lab offers it to its customers (plan P10.8).
12. The reading of the Texas rule (spec O6). 25 TAC §300.301 sets no procedure for amending a COA, and since March 2026 §300.301(e) makes it a violation to alter "the results of a laboratory test", without the words "with the intent to deceive". The Texas profile lets a lab correct a COA's results openly, by issuing a new COA that names the one it replaces and why. Is that safe, or should the profile stop offering result corrections in Texas? And §300.101(10) defines a COA as stating whether the sample passed or failed content analysis limits: the profile requires pass or fail on a compliance, retest, or regulatory report, but lets a research or quality-control report give no overall result. Is a report of that kind outside the rule's meaning of a COA? ([SPEC.md 2.3](../../SPEC.md#23-texas), the `us-tx-hemp` profile in [profiles.ts](../../packages/core/src/profiles.ts))

## Timeline against the build

```mermaid
gantt
  title Legal steps against the build plan
  dateFormat YYYY-MM-DD
  axisFormat %b %Y
  section Legal
  Ownership review and patent question      :crit, l1, 2026-11-16, 30d
  Company formed, IP assigned                :l2, after l1, 21d
  Trademark search and filing                :l3, after l2, 30d
  NDA and pilot agreement                    :l4, after l2, 21d
  Copyright registration                     :l5, after l2, 45d
  Terms, privacy, insurance                  :l6, after l4, 45d
  Regulatory and tax review                  :l7, after l2, 60d
  section Build
  Phase 8 remainder (staging, test networks)  :b8, 2026-11-16, 45d
  Phases 9 and 10                            :b9, after b8, 90d
  Phase 11, launch                           :b11, after b9, 45d
  section Sale
  Sale or licence process                    :s1, after b11, 120d
```

The order matters more than the dates: ownership and the patent question come before anything is published, the company comes before any contract, and contracts come before the first customer.
