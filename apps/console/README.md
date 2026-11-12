# Lab console

The web application lab staff use (spec 9.1): record intakes, publish COAs, approve, correct and withdraw them, watch the anchor worker, read the audit log, and manage settings. React and Vite. Proprietary.

The console talks only to the API ([apps/api](../api)), on the same origin: the API's session cookie is `SameSite=Strict`, and every write carries the `x-vcoa-csrf: 1` header the API requires. The API alone decides what is allowed; the console leaves out what a user's roles cannot use, using the API's own role table (`@vcoa/api/roles`).

## Layout

| Path | What it is |
|---|---|
| [src/api.ts](src/api.ts) | The API client: CSRF header on writes, problem details as `ApiError` (title, detail, request id, step-up flag), and a callback when the session has ended |
| [src/session.tsx](src/session.tsx) | Sign-in (password, then a TOTP code, enrolling an authenticator app the first time) and the step-up prompt for actions that need a fresh code |
| [src/roles.ts](src/roles.ts) | Role names and the sections each role sees |
| [src/router.ts](src/router.ts) | The routes, with the History API; no router library |
| [src/App.tsx](src/App.tsx) | The shell: header with the organization and user, navigation by role, the current page |
| [src/ui.tsx](src/ui.tsx) | Shared pieces: in-app links, error notes with the request id, page titles, data loading, state badges |
| [src/labels.ts](src/labels.ts) | Words for the protocol's codes (purposes, product types, panels, reasons, states), and time formats |
| [src/pages/intakes.tsx](src/pages/intakes.tsx) | Intakes: list with search and filters, the new-intake form, the detail page with chain progress, linked COAs, and withdrawal |
| [src/intake-form.ts](src/intake-form.ts) | The new-intake form's values and the record body built from them, kept apart from the page so it is tested without a browser |
| [src/pages/coas.tsx](src/pages/coas.tsx) | COAs: list with search; a new COA from its intake (or none) and its PDF, hashed in the browser; reserving the link and QR code first when the profile expects the COA to carry it |
| [src/pages/coa-editor.tsx](src/pages/coa-editor.tsx) | The draft editor: report, signatories, sample, lab, parties, results (summary values, panels, analytes typed or imported); the API's findings beside each field; preview; submit; approve |
| [src/pages/coa-issued.tsx](src/pages/coa-issued.tsx) | An approved COA: link, QR artwork (PNG and SVG), a print sheet, the PDF, the proof bundle, and the record as readers see it |
| [src/pages/dashboard.tsx](src/pages/dashboard.tsx) | The dashboard: work waiting on the user's roles, records on their way to the chain, the signer's gas, alerts (acknowledged by an administrator), recent activity |
| [src/pages/settings.tsx](src/pages/settings.tsx) | Settings for administrators: users and roles, API keys, organization (profile, retention, automatic publishing, accent colour) |
| [src/pages/lab-settings.tsx](src/pages/lab-settings.tsx) | The lab on the blockchain: its public details (the issuer document), the service's signer, and the VRF keys, with what the chain says |
| [src/pages/audit.tsx](src/pages/audit.tsx) | The audit log for auditors and administrators: the hash chain's state, filters, and export as CSV or JSON lines with every hash |
| [src/pages/admin-tx.tsx](src/pages/admin-tx.tsx) | A call for the issuer admin's own wallet, in plain words with the fields to paste, and whether the chain has it yet |
| [src/coa-draft.ts](src/coa-draft.ts) | Drafts by path, a new draft from its intake and the lab's issuer document, and the analyte import from CSV or JSON |
| [tooling/headers.ts](tooling/headers.ts) | The response headers the console's files are served with (CSP and the rest) |

## Sign-in and step-up

1. Organization ID, email, and password (`POST /api/v1/auth/login`).
2. A user without a second factor enrols one: the console shows a QR code and the key for an authenticator app, then asks for its code.
3. The code completes sign-in (`POST /api/v1/auth/second-factor`).

Approving, superseding, revoking, and changing settings need a code from the last five minutes. When the API answers `401` with `stepUp: true`, the console asks for a code in a dialog and repeats the action (`useStepUp()`).

## Profile-driven forms

The organization's jurisdiction profile (spec 9.9, `@vcoa/core` `PROFILES`, named in `/auth/me`) decides what a form asks for. On the intake form it sets the tracking schemes offered, the default, whether a tracking key is required, and the hint for the ID; `validateIntakeDraft` runs in the browser as the user types, and the API applies the same check when the intake is sent.

## Publishing a COA

```mermaid
flowchart TB
  intake["The sample's intake<br/>recorded when it arrived"] --> qr{"Must the COA itself<br/>carry its QR code?"}
  qr -->|"yes, and the LIMS can print one"| reserve["Reserve the link first<br/>and print its QR code on the PDF"]
  qr -->|"no: the link and QR artwork<br/>go alongside the PDF"| upload
  reserve --> upload["Upload the PDF<br/>hashed in the browser, and again by the API"]
  upload --> stamp{"QR code needed on the COA,<br/>but the LIMS cannot print it?"}
  stamp -->|yes| stamped["Stamped: the service adds the QR code<br/>and keeps the original's hash"]
  stamp -->|no| draft
  stamped --> draft["The draft, from the intake and the lab's details<br/>the API's findings beside each field"]
  draft --> preview["Preview as readers see it"]
  preview --> submit["Submit, with no errors left"]
  submit --> approve["An approver approves with a fresh code<br/>the COA is frozen and queued for the chain"]
  approve --> issued["Link, QR artwork, print sheet,<br/>the PDF, and the proof bundle"]
```

1. A publisher opens the sample's intake and chooses **Publish a COA for this sample** (or **New COA** and picks the intake). Where the profile expects the COA to carry its own QR code (Texas: `reserved-link`), they reserve the link first and put its QR code on the PDF in their LIMS.
2. They upload the PDF. The console hashes it; the API hashes it again and refuses a mismatch. If the COA must carry its QR code and the report tool cannot print it, they choose stamped mode: the service adds a page at the end with the QR code and link, or the QR code in the first page's corner, and records the stamped file, keeping the original's fingerprint as `file.sourceSha256`. A locked or digitally signed PDF is refused, with what to do instead.
3. The draft starts from the intake (sample, tracking, parties, requested panels) and the lab's issuer document (name, licences, accreditations). Saving returns the API's findings: schema problems, what the profile requires and asks for, the link to the intake, and whether the results agree with each other. They appear beside each field and in the checks panel, with the rule cited.
4. Analytes are typed in or imported from what the LIMS exports: CSV with a header row, or JSON. A row that cannot be read is reported by line, never guessed; a number with an unquoted thousands separator is one such row.
5. **Preview as readers see it** draws the draft with the verifier's own components.
6. With no errors, the publisher submits. An approver approves after a fresh code (giving a reason if there is no intake); the COA is frozen and queued for the chain. Its page then offers the link, QR artwork, a print sheet, the PDF, and the proof bundle.

## Correcting and withdrawing

On an approved or recorded COA, an approver can **Correct this COA** (a new draft that supersedes it, pre-filled from it, needing the corrected PDF; the kind of correction, the reason, and the regulator's authorization where the profile requires it) or **Withdraw this COA** (a reason code and an explanation, recorded on the blockchain). Both ask for a fresh code. The original record never changes; the verifier shows it as replaced or withdrawn.

## Running it

The console needs an API with a lab behind it. The quickest is `pnpm present`, which serves the built console at http://localhost:8801 with a demo login printed in the terminal. To work on the console with hot reload, keep `pnpm present` running and start the dev server, which sends `/api` to port 8801 (or to `VCOA_API`):

```sh
pnpm present                          # terminal 1
pnpm --filter @vcoa/console dev       # terminal 2: http://localhost:5173
```

## Tests

- `pnpm --filter @vcoa/console test`: the API client, roles, routes, the step-up rule, and rendering, in Node.
- [tests/e2e/specs/console.spec.ts](../../tests/e2e/specs/console.spec.ts): the console in a desktop Chromium against the whole local stack ([tests/e2e/lab.ts](../../tests/e2e/lab.ts)), with accessibility and CSP checks. Run with `pnpm --filter @vcoa/e2e test`.
