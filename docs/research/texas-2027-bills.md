# Texas 2027 session: cannabis bills and what they mean for lab testing

As of 10 November 2026, the second day of pre-filing for the 90th Legislature, which convenes on
12 January 2027 (bills may be filed until 12 March; the session ends 31 May). Read from the bill
texts on Texas Legislature Online where they were posted, and from news coverage otherwise. Not
legal advice. Re-check before relying on it: introduced bills change, and more will be filed.

## The bills

| Bill | Author | What it does | Text read |
|---|---|---|---|
| [HB 369](https://capitol.texas.gov/tlodocs/90R/billtext/html/HB00369I.htm) | Rep. Joe Moody (D-El Paso) | "Texas Regulation of Cannabis Act": adult use (21+), 2 oz, 12 plants at home, licensed growers, stores, transporters, and testing labs under TDLR; taxes | Yes, introduced version |
| [HB 362](https://capitol.texas.gov/tlodocs/90R/billtext/html/HB00362I.htm) | Rep. John Bucy III (D-Austin) | Same act, nearly identical text; listed as a companion of HB 369 | Yes, introduced version |
| [SB 237](https://capitol.texas.gov/tlodocs/90R/billtext/html/SB00237I.htm) | Sen. Carol Alvarado (D-Houston) | Senate version, adding the same chapter without the short title: 2.5 oz, 12 plants, and a **county local-option election** before any licensed business may operate | Yes, introduced version |
| HB 330 | Rep. Mihaela Plesa | Adds menstrual conditions to the low-THC medical program (Compassionate Use); no testing changes reported | No, from coverage |
| Hemp | — | **No hemp bill filed yet.** Lawmakers of both parties have said they want to regulate hemp THC rather than ban it; the Lieutenant Governor may try a ban again | — |

Re-checked 19 November 2026 (plan P10.10): all three were filed 9 November 2026 and have not moved past filing. Only the two House bills carry the short title "Texas Regulation of Cannabis Act". Each takes effect 1 September 2027, and has the commission adopt rules by 1 July 2028; none contains "certificate of analysis", "QR", "17025", or "accredit".

One outlet reported SB 237 as a medical bill; the bill text shows it is Sen. Alvarado's adult-use
bill. The Governor-elect has reportedly said she would prefer a voter referendum, which in Texas
would need a constitutional amendment (two-thirds of each chamber).

## What the adult-use bills say about lab testing

All three bills add Chapter 491 to the Health and Safety Code, and their testing provisions are
the same:

- **Regulator: the Texas Department of Licensing and Regulation (TDLR)**, with rules adopted by
  the Texas Commission of Licensing and Regulation. Not DSHS, which regulates consumable hemp, and
  not DPS, which runs the medical program.
- **A licensed "cannabis testing facility"** is "an entity licensed by the department ... to
  analyze the safety and potency of cannabis and cannabis products" (§491.0001(9)).
- **Everything about testing is left to rules.** "The commission by rule shall establish standards
  for: (1) the operation of cannabis testing facilities; (2) the testing of cannabis and cannabis
  products; and (3) packaging and labeling requirements" (§491.0103(a)).
- **Lab independence is in statute.** A person with a pecuniary interest in a testing facility
  "may not hold a pecuniary interest in any entity that holds a cannabis establishment or cannabis
  grower license" (§491.0105(b)).
- **Stores must check compliance.** Before dispensing, a store must make "reasonable efforts to
  verify that ... the cannabis or cannabis product complies with department testing and labeling
  rules" (§491.0201(2)).
- **Tracking is left to rules too.** The commission must "require recordkeeping and monitoring to
  track the transfer of cannabis and cannabis products between license holders" (§491.0102(d)(5));
  no seed-to-sale system is named.
- **Labels** must disclose "the amount of cannabis contained in that product" (§491.0103(b)(3)).
- **Not in any of the bills:** certificates of analysis, QR codes or links to results, public
  disclosure of results, ISO/IEC 17025 accreditation, required test panels, sampling, retesting or
  remediation of failed batches, record retention periods.
- **Timeline:** effective 1 September 2027; rules due by **1 July 2028**; licensing to begin by
  **1 November 2028**. A legal market would open in late 2028 or 2029.

## What this means for this product

1. **The rules, not the statute, will decide COA requirements.** If one of these bills passes,
   TDLR writes the testing, labelling, and tracking rules between September 2027 and July 2028.
   That rulemaking, with its public comment periods, is the opening, more than the bill: verifiable
   COAs, accreditation, retest rules that batch history makes visible, and the state mode in spec
   14.1 can all be proposed there. Plan P8.10's policy demo is the material for it.
2. **Independence is already law in the bills.** The statute separates labs from growers and
   stores, which is the premise of a lab-issued, independently verifiable COA.
3. **Tracking is open.** TDLR could adopt Metrc, another system, or lot numbers. The profile's
   tracking scheme stays undecided until the rules exist; the protocol already supports `metrc`,
   `lot`, and `other` (spec 6.3).
4. **A separate profile, under a different regulator.** Adult use would be TDLR's, alongside the
   existing `us-tx-hemp` profile under DSHS and TABC. A draft `us-tx-adult-use` profile can be
   written once rules are proposed; until then its settings would be guesses.
5. **Local option matters for where labs can operate.** Under SB 237, a county must vote to allow
   licensed businesses, testing facilities included. The House bills allow local regulation but
   not this opt-in. San Angelo is in Tom Green County.
6. **Hemp stays the market now.** Nothing filed changes the consumable hemp rules (25 TAC
   Chapter 300, amended 31 March 2026, with TABC's age and ID rules), and the federal narrowing of
   the hemp definition this winter makes a state hemp framework a live question. The `us-tx-hemp`
   profile and the M4 demo for the January session stand as planned.

## What to watch

- A hemp bill, and any companion or committee substitute to these bills that adds testing detail.
- Whether any bill names TDLR rule deadlines, accreditation, or a COA format; a committee
  substitute is where that would appear.
- TDLR's rulemaking calendar and stakeholder meetings, if a bill passes.

## Sources

- Bill texts: [HB 369](https://capitol.texas.gov/tlodocs/90R/billtext/html/HB00369I.htm), [HB 362 (PDF)](https://capitol.texas.gov/tlodocs/90R/billtext/pdf/HB00362I.pdf), [SB 237](https://capitol.texas.gov/tlodocs/90R/billtext/html/SB00237I.htm)
- [KRLD/Audacy, "Texas Democrats file bills to legalize adult-use cannabis and home growing"](https://www.audacy.com/krld/news/local/texas-democrats-file-bills-to-legalize-adult-use-cannabis-and-home-growing)
- [Texas Tribune, "Democrats chart ambitious course as bill filing begins"](https://www.texastribune.org/2026/11/09/texas-legislature-90th-session-bill-filing-begins/)
- [Marijuana Moment, bills filed for the 2027 session](https://www.marijuanamoment.net/marijuana-would-be-legalized-statewide-in-texas-under-new-bills-filed-for-2027-session/)
- [High Times, HB 369 and HB 362 explained](https://hightimes.com/news/texas-democrats-recreational-cannabis-legalization-bills/)
- [Cannawize, first cannabis bills of 2027 including HB 330](https://www.cannawize.co/texas-2027-cannabis-bills-filed-hb-330)
- [MJBizDaily, Texas lawmakers signal regulation rather than a hemp ban](https://mjbizdaily.com/news/texas-lawmakers-signal-shift-from-hemp-thc-ban-to-regulation-in-2027/614277)
- [Texas Tribune, TABC finalizes consumable hemp rules](https://www.texastribune.org/2026/01/20/texas-tabc-hemp-rules-finalized/)
