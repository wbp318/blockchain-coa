# Deskcotn explainer

Two silent, captioned explainers of how a cotton co-op could use the system to trace a lot from gin to mill. **Deskcotn is a fictional co-op**; every party, lot and number in them is made up, and nothing in them says or implies that any real organization uses or endorses the system.

| Page | Length | For |
|---|---|---|
| [walkthrough.html](walkthrough.html) | about 5 minutes 50 seconds | The one to show first. Plain words, no jargon. It opens with a today-versus-seals comparison, then the problem, how a digital seal works (with a real before-and-after example), who does what, one lot's trip with what each party seals, how one seal covers all 25 bales and a single bale is checked, all four results a check can give, what it does not prove, the decisions a co-op would make, and where the prototype stands. |
| [technical.html](technical.html) | about 5 minutes 20 seconds | The follow-up for a technical audience: SHA-256 fingerprints, the registry, the five issuers, the Merkle tree down to one bale, the verifier's verdict names, and the decisions and status in more detail. |

Both are single self-contained pages. Open one in a browser, click to start, and use Space to pause, the arrow keys to skip ten seconds, and F for full screen.

To make a video file (Playwright's Chromium records the page; there is no sound):

```
pnpm --filter @vcoa/e2e browsers
node docs/explainers/deskcotn/record.mjs walkthrough deskcotn-walkthrough.webm
```

The facts come from [docs/cotton-traceability.md](../../cotton-traceability.md) and the spec ([SPEC.md](../../../SPEC.md)): the lot reference joining every party's records, the bale proofs, the four results a check can give (the verifier's VALID, INVALID, VALID_SUPERSEDED and REVOKED, in plain words in the walkthrough), and what the system does not prove (SPEC.md section 3.3). The two seals in the walkthrough, and the two fingerprints in the technical page, are real SHA-256 values of the two example texts. The cost figure is the spec's November 2026 estimate (section 8.6), not a measured one. The "today" side of the comparison is a general picture, labelled as such in the video, for the people who do this work to correct. The QR code drawn on the bale-tag slide is a placeholder, not a scannable code.

To use another name for the co-op, change `NAME` near the top of each page's script.
