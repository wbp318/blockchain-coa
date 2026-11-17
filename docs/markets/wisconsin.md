# Wisconsin: the plan for 2027

As of 16 November 2026. Built on the research note [Wisconsin 2027](../research/wisconsin-2027.md); read that for the sources. Not legal advice.

## Where things stand

- **The announcement is a pledge, not a law.** After the 3 November election, Democrats hold the governorship, the Senate (18-15), the Assembly (53-46), and the Joint Finance Committee (12-4), all from 4 January 2027. The incoming Senate leader said they will legalize in the first year ("Definitely. Without even hesitation, yes"), and named the money going to Illinois, Michigan, and Minnesota. No bill exists yet, the vehicle (budget or separate bill) is undecided, affordability comes first, and Democrats can lose only one senator.
- **The bill text already asks for what we built.** Every hemp bill of 2025-26, from both parties, required a COA for each batch from "an independent, accredited laboratory". The Democrats' bill, AB 680, which the incoming Speaker co-authored, required a label carrying "A quick response code that links to the certificate of analysis". None of them checks that the COA behind the code is the one the lab issued, or that it has not been withdrawn. That gap is exactly what Verified COA closes.
- **Nothing is required today.** Wisconsin has no testing, COA, or QR rule for hemp, and no cannabis program.
- **Dates (estimates):** a hemp COA rule late in 2027 at the earliest; licensed cannabis labs in 2028; retail cannabis sales more likely in 2029.

## The goal

Two things, in order:

1. **Shape the 2027 law and the rules after it.** Get two sentences into whatever passes: the label's QR code must lead to a COA a buyer can confirm is genuine, unchanged, and current; and testing labs must hold ISO/IEC 17025 accreditation. Written so that any vendor can meet them, never naming us or a blockchain.
2. **Be the obvious choice when labs are licensed.** Two or three Wisconsin labs that know the product before the rules land, so the first licensed labs start with it.

Wisconsin is a rules play in 2027, not revenue. Its money comes from 2028 on; Missouri's is there today (see "The decision for you" below).

## The calendar

```mermaid
gantt
    title Wisconsin 2027: what we do and when
    dateFormat YYYY-MM-DD
    axisFormat %b %Y
    section The state
    Results certified                  :milestone, 2026-12-01, 0d
    Federal hemp change                :milestone, 2026-12-11, 0d
    Legislature and governor sworn in  :milestone, 2027-01-04, 0d
    Budget address (can be extended)   :milestone, 2027-01-26, 0d
    Bills introduced and heard         :2027-01-04, 2027-06-30
    Joint Finance rewrites the budget  :2027-03-01, 2027-06-30
    DATCP writes the rules             :2027-09-01, 2028-06-30
    section Us
    One-pager and contacts             :2026-11-20, 2027-01-04
    Meet sponsors' offices             :2026-12-01, 2027-02-28
    Testimony at hearings              :2027-02-01, 2027-06-30
    Comments on DATCP's rules          :2027-09-01, 2028-06-30
    Lab conversations                  :2027-01-01, 2028-06-30
```

### Now to 4 January 2027: before the bills are written

Bills are being drafted now, in confidence, by the Legislative Reference Bureau. This is the cheapest moment to be heard.

- **A Wisconsin one-pager.** Start from [docs/policy-explainer.md](../policy-explainer.md) (still a draft awaiting your approval). Lead with AB 680's own QR clause and what it leaves open: a QR code can point to a COA someone edited, or to one the lab has since withdrawn, and nobody can tell. Then the fix in two sentences (below), and the lab-shopping problem: the Republican medical bill already asked the tracking system to spot "test results that may have been altered".
- **Contacts, in this order:**
  - the authors of the texts the 2027 bills will start from: Rep. Christine Sinicki and Sen. LaTonya Johnson (AB 680 and SB 644, the hemp bill; SB 1045, the 2026 adult-use bill), Rep. Darrin Madison (AB 1061);
  - the new leaders' offices: Sen. Dianne Hesselbein, Sen. Mark Spreitzer, Rep. Greta Neubauer;
  - the Republicans' hemp bill, for a bipartisan line: Sen. Patrick Testin and Rep. Kurtz (SB 682 and AB 747);
  - the Joint Finance members, once they are named.
- **The ask, every time:** 15 minutes to show the policy demo (`pnpm present --policy`): one batch tested at two labs, the shopped COA, and the regulator's view. And to be told when a hemp or cannabis bill is drafted and heard.
- **Watch:** certification of the results (by 1 December), and whether Congress delays the federal hemp change of 11 December.

### January to June 2027: the session

- Read every hemp and cannabis bill as it is introduced, for its regulator, its lab standard, its COA and QR wording, its tracking, and its effective dates. Bill texts appear on docs.legis.wisconsin.gov when introduced.
- Testify at each hearing on a hemp or cannabis bill: in person in Madison, or in writing if the committee accepts it (check each committee's practice).
- If legalization rides in the budget: the budget address (26 January unless extended; in 2025 it was extended to 20 February), then Joint Finance's public hearings in the spring.
- Propose the two sentences as amendments wherever the text has a QR or lab clause.

### Late 2027 to 2028: the rules

- DATCP is the likeliest author of the lab rules: it licenses labs in both parties' cannabis bills. Wisconsin agencies start with a scope statement, then hold a hearing and take comments. Comment at each step on lab accreditation, COA contents, amendments and withdrawals, and retention.
- Offer DATCP the state mode (spec 14.1): batch history across labs without seeing results, which answers "test results that may have been altered" directly.
- Build a `us-wi-hemp` or `us-wi-cannabis` profile from the final rule text (spec 9.9). `generic` covers Wisconsin until then; no other code is needed before a rule exists.

### Labs: from now, slowly

Both parties' cannabis bills require labs owned or run by Wisconsin residents, which favours the labs already there. To meet first, from the research note (none of their accreditations is confirmed yet): Eurofins Food Chemistry Testing in Madison; Assurance Laboratories and VerdaSure in West Milwaukee; Accelerated Analytical Labs in Milwaukee; and UW-Parkside's Natural Products Lab in Kenosha. Conversations now; pilots only after launch (Phase 11). Until a rule exists, the pitch to a hemp lab is its customers: Wisconsin already fines inaccurate THC claims and lets buyers sue (s. 94.55(3m)), and a COA the buyer can check shows good faith.

## The two sentences

A starting point for counsel, written for AB 680's label clause and any bill's lab clause. It names no technology and no vendor, so any provider can meet it, which also makes it easier for a legislator to adopt.

> The quick response code shall link to the certificate of analysis as issued by the laboratory, in a way that allows a consumer to confirm that the certificate is the one the laboratory issued, that it has not been altered, and whether the laboratory has since amended or withdrawn it.

> A laboratory that tests a product under this section shall be accredited to ISO/IEC 17025 by an accreditation body that is a signatory to the International Laboratory Accreditation Cooperation Mutual Recognition Arrangement.

The second follows the wording several states already use. Have counsel check both before they go to anyone.

## Risks

- **It slips.** Affordability and Act 10 come first; with 18 senators, one defection stops a bill. A first-year pledge can become a 2028 bill, and the last general-business floor period is expected around March 2028.
- **Hemp gets folded into cannabis.** The 2026 Democratic bill moved hemp THC into the cannabis program once the federal ban took effect. That would put the QR rule behind the cannabis timeline.
- **The federal change shrinks the hemp market** from 11 December, unless Congress delays it.
- **Lobbying rules.** Wisconsin registers lobbyists and the organizations that pay them. Before repeated meetings with legislators, check with counsel or the Wisconsin Ethics Commission whether your outreach needs registration. **[OWNER]**, a legal question.

## Your to-do list

| When | What |
|---|---|
| This month | Decide the market order (below). Approve, or mark up, [the policy explainer](../policy-explainer.md) so a Wisconsin one-pager can be built from it |
| Before meeting anyone | The lobbying-registration question with counsel, and counsel's read of the two sentences |
| December 2026 | Emails to the sponsors' offices, asking for 15 minutes and for hearing notices. I can draft them once the one-pager is approved |
| January to June 2027 | Testimony at hearings; written comments where the trip is not worth it |
| From late 2027 | Comments on DATCP's rules |

## The decision for you

Today's order (spec D8) is Texas first, then Kansas and Missouri. The research suggests:

- **Wisconsin ahead of Kansas on policy.** Kansas still has a Republican Senate supermajority and no bill filed. Wisconsin has a governing party pledged to legalize, and QR-to-COA text from both parties.
- **Not ahead of Missouri on revenue.** Missouri is a $1.5 billion market with accredited labs that could buy today. Wisconsin's own revenue department projects about $1.1 billion of adult-use sales only by the fourth year, around 2030.

Suggested order: Texas first; then Missouri for sales and Wisconsin for shaping the 2027 rules, side by side; then Kansas. Your call; D8 changes only when you decide.
