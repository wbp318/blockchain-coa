# One batch, every lab: making lab shopping visible

> **Draft for the owner's review (plan P8.10).** Do not show this to anyone outside the company until the owner has approved the wording.

## The problem

A producer whose product fails at one lab can send a fresh sample of the same batch to another lab, and then publish only the passing certificate of analysis (COA). A shopper or a store holding the passing COA has no way to know that an earlier test failed. This is called lab shopping.

## What Verified COA does for one lab

When a lab issues a COA, Verified COA records a fingerprint of it on a public blockchain. Scanning the QR code on the product shows whether the COA is authentic and still current, or has been replaced or withdrawn by the lab. It also shows the batch's history at that lab: how many samples the lab received for the batch and how many COAs it issued.

## What state mode adds

The state, or a contractor working for it, holds one key that turns a batch number into a batch reference. Every licensed lab asks for the reference instead of making its own. The same batch gets the same reference at every lab, even when two labs type the batch number differently.

```mermaid
flowchart LR
  lot["One lot of hemp flower"] --> labB["Lab B tests a sample<br/>it fails"]
  lot --> labA["The client takes the lot to the demo lab<br/>it passes"]
  labB -->|"asks for the batch reference"| state["The state's key"]
  labA -->|"asks for the batch reference"| state
  state -->|"the same reference to both labs"| chain["The public record:<br/>2 samples, 2 COAs, at 2 labs,<br/>under one batch reference"]
  chain --> shopper["A shopper scans the passing COA<br/>and sees the batch was tested at 2 labs,<br/>but not what the other lab found"]
```

So when someone checks a COA, the batch history covers every licensed lab, not just the one that issued it:

> Labs recorded 2 samples and 2 COAs for this batch, at 2 labs.
>
> - Example Lab B (fictional): 1 sample, 1 COA
> - Demo Testing Laboratory (fictional) (the lab that issued this COA): 1 sample, 1 COA

A second lab in the history does not prove anything went wrong. Retests happen for good reasons. It tells the reader to ask the question, and it tells the state where to look.

## What stays private

- **Results never leave the lab.** The blockchain holds fingerprints and batch references, not results. The history shows counts and dates, never what another lab found.
- **A batch reference cannot be traced back to a batch number** without the state's key. To see a batch's history, you need a COA for that batch, or you need to be the regulator.
- **No central database of results.** Each lab keeps its own COAs, as it does today.

## Why it can be trusted

- **The key belongs to the state.** The verifier accepts batch references only from the state's key. It reads that key from the state's own record on the blockchain, so a website cannot substitute a different key.
- **Samples count, not just COAs.** A lab records each sample when it arrives, so a sample appears in the history even if its COA is never published.
- **Nothing can be quietly removed.** Every record is on a public blockchain, and each day the lab's records are sealed into Ethereum as well. A lab cannot delete a failed test later without that showing.

## Limits

- It covers only labs that use the state's key. A state would make that a condition of the lab's licence.
- It shows that a batch was tested more than once, not why.
- It does not judge results against the state's limits. That is a separate, optional feature.

## Try it

Run `pnpm present --policy`, then open the presenter page. The "State mode: one batch, two labs" card has a COA for a lot that a second lab tested first and failed. Scan its QR code or open its link. The batch history shows both labs, and Lab B's result appears nowhere. About a minute after any COA is recorded, its page also shows "Sealed into Ethereum".

Every lab, regulator, and product in the demo is fictional.
