# Accessibility audit

The audit for plan P10.5, held to WCAG 2.2 level AA. Spec 9.4 requires that level of the public verifier, in English and Spanish, and spec 9.1 of the lab console, in English. The console's requirement was added on 2026-11-18, after this audit found it met it. Labs that buy this employ people who use assistive technology, and a state regulator buying state mode (spec 14.1) will ask for a conformance report.

- **Date:** 2026-11-18.
- **Scope:** the public verifier ([apps/verifier](../apps/verifier)) in both languages, and the lab console ([apps/console](../apps/console)), in Chromium at a phone and a desktop size.
- **Out of scope:** the PDFs labs upload, which are the lab's own documents; `coa-verify` and `pyverify`, which print plain text to a terminal; and `coa-agent`, which has no interface.

## How it was checked

1. **Automated scan.** axe-core 4.14 runs on every page of both apps in every browser test, with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, and `wcag22aa`; any violation fails the build. The scan covers the verifier in both languages, the bale page (`/bale`), and every verdict, and the console in light and dark mode. See [verifier-helpers.ts](../tests/e2e/specs/verifier-helpers.ts) and [console-helpers.ts](../tests/e2e/specs/console-helpers.ts).
2. **Browser tests for what a scan cannot see.**
   - [verifier-a11y.spec.ts](../tests/e2e/specs/verifier-a11y.spec.ts):
     - titles, first-level headings, and the page language on every page, in both languages;
     - reflow at 320 CSS pixels for every verdict, with every section open and the PDF drawn;
     - WCAG's text-spacing override;
     - a whole check done with the keyboard alone, with a visible focus ring at every stop;
     - focus on a new page's heading, and kept when "View the PDF" goes;
     - the verdict announced to screen readers;
     - a mistyped ID's error tied to its field.
   - [console-a11y.spec.ts](../tests/e2e/specs/console-a11y.spec.ts):
     - axe in dark mode and reflow at 320 pixels on every page;
     - focus on a new page's heading;
     - focus kept when a button is replaced by a form and comes back;
     - the editor's errors tied to their fields;
     - a session that ends mid-work, signed into again without losing the page.
   - Unit tests in [pages.test.tsx](../apps/verifier/test/pages.test.tsx): what a screen reader hears for every verdict vector in both languages, every link that opens a new tab saying so, and a first-level heading on the QR landing and the missing page.
3. **Code review against each success criterion.** Every component of both apps was read against the criteria below. The console had a second, independent read, so the review was not anchored on the first.
4. **Not done: assistive technology in use.** Nobody has yet used the apps with a screen reader, nor has anyone who relies on one. That is the next step; see [Before launch](#before-launch).

## What the audit found and fixed

### Verifier

| Found | Criterion | Fix |
|---|---|---|
| Every page had the same title, in English, whatever the page or language | 2.4.2, 3.1.2 | Each page's own title, then the site's, in the reader's language; on a result page the verdict |
| The QR landing, the page most readers see, had no first-level heading; the missing page had no heading | 1.3.1, 2.4.6 | A first-level heading on every page: hidden on the landing, where the verdict stays the first visible heading |
| The verdict was not reliably announced: its live region was created with its text, which screen readers skip | 4.1.3 | Two status regions that exist before there is anything to say: the verdict, then the number of warnings |
| Moving to a new page without a reload left focus where it was, or on nothing | 2.4.3 | Focus on the new page's heading, at the top |
| "View the PDF" disappeared once pressed, dropping focus to the start of the page | 2.4.3 | Focus moves to the download link beside it |
| A mistyped ID's error was not tied to the field or announced | 3.3.1, 4.1.3 | `aria-invalid`, `aria-describedby`, and `role="alert"` |
| The navigation's name was in English on Spanish pages | 3.1.2 | In the reader's language |
| A 64-character hash could widen the page past a phone's width | 1.4.10 | Long code breaks anywhere |
| No skip link; the browser's focus ring was faint on the verdict colours | 2.4.1, 2.4.7 | A skip link; a 3-pixel ring with at least 5.3:1 contrast on every background the page uses |
| Links that open a new tab did not say so | 3.2.5 (AAA, advisory) | Said to screen readers |
| The PDF preview is drawn as images, each named only "Page 1 of 2" | 1.1.1 | A note to screen readers that the pages are images and the PDF can be downloaded to read |

### Console

| Found | Criterion | Fix |
|---|---|---|
| Focus dropped to the start of the page whenever the control that had it was replaced or disabled. This happened in more than twenty places: "Correct…" becoming a form, its Cancel, a row's Remove, "Submit for approval" once submitted, the step-up prompt closing over a disabled button, polling replacing a section | 2.4.3 | [focus.ts](../apps/console/src/focus.ts): focus goes to what now stands where the control was, or back to it once it is enabled. One mechanism, so new pages get it too. The step-up prompt gives focus back to the button that asked. The VRF key forms focus their heading when they open and give focus back when they close. |
| A new page left focus on the link that was pressed | 2.4.3 | Focus on the new page's heading. A settings tab, which stays where it is, keeps focus. |
| The editor's messages were not tied to their fields, and an error differed from a warning only by colour | 1.3.1, 1.4.1, 3.3.1 | Every control has `aria-invalid` and is described by its hint and messages. Each message starts "Error:" or "Warning:". Analyte rows show their own messages. |
| Errors named rows from 0, where the form numbers them from 1 | 3.3.1, 3.3.3 | Rows numbered from 1, named by their column ("Row 2, Name"). Each item in the checks list is a link to its field. |
| A list's label, "(optional)", and hint did not reach its table or inputs; a quantity's name dropped "(optional)" | 1.3.1 | Tables labelled and described by them; quantities named by their visible label |
| A session that ended (after a fixed 12 hours) threw the user back to sign-in, losing unsaved work | 2.2.1 | A sign-in-again dialog over the page, which stays as it was. A different user gets a fresh console. |
| Filter results, the editor's error count after a save, an upload in progress, a copied value, a key change confirmed by the chain, and a repeated save were not announced | 4.1.3 | Status regions that exist before their text changes |
| At 320 pixels several pages scrolled sideways. The filter rows on the COAs, Evidence, and Audit pages never collapsed. The main column and a COA's panels could not shrink below a table or a long verification link. Edit tables widened the page. A table's screen-reader-only header text, positioned absolutely, sat outside the table's scrolling and widened the page to 761 pixels. | 1.4.10 | The filter rows collapse. The columns can shrink, and long values break. Edit tables scroll inside themselves, and scrolling tables contain their hidden text. The browser test names any element that reaches past the window. |
| Revoking an API key was one click and cannot be undone | 3.3.4 | Asked twice |
| A signer's gas runway was "about 2 days" in red: the urgency was only in the colour | 1.4.1 | "Top up now:" or "Top up soon:" in words |
| A hash's full value was only in a mouse tooltip | 1.3.1 | Screen readers hear the whole value, and copying takes it |
| The import toggle did not say whether it was open; the copy button's name did not change to match its "Copied" text | 4.1.2, 2.5.3 | `aria-expanded`; the name starts with the visible words |

## Every success criterion

For each WCAG 2.2 A and AA criterion: **Supports**, **Partially supports**, or **Not applicable**, as in a conformance report, with where it is shown.

| Criterion | Verifier | Console | Notes and evidence |
|---|---|---|---|
| 1.1.1 Non-text content (A) | Supports | Supports | Verdict icons are hidden beside their words. The PDF preview's pages are named, with a note that the text is in the download. QR images have alt text. |
| 1.2.1–1.2.5 Time-based media (A, AA) | Not applicable | Not applicable | No audio or video |
| 1.3.1 Info and relationships (A) | Supports | Supports | Headings, lists, `dl`, tables with header cells, `fieldset` and `legend`, and tables labelled by their list's label. Errors are tied to their fields. Checked by axe and by the browser tests. |
| 1.3.2 Meaningful sequence (A) | Supports | Supports | The DOM order is the reading order; nothing is reordered by CSS |
| 1.3.3 Sensory characteristics (A) | Supports | Supports | No instruction depends on shape, place, or sound |
| 1.3.4 Orientation (AA) | Supports | Supports | Nothing locks orientation |
| 1.3.5 Identify input purpose (AA) | Not applicable | Supports | Sign-in fields carry `autocomplete` (organization, username, current-password, one-time-code). The verifier asks nothing about the reader. |
| 1.4.1 Use of colour (A) | Supports | Supports | A verdict is told in words and an icon as well as colour. Errors and warnings are named in words, and so is gas urgency. |
| 1.4.2 Audio control (A) | Not applicable | Not applicable | No audio |
| 1.4.3 Contrast, minimum (AA) | Supports | Supports | axe in light mode for both apps, and in dark mode for the console (the verifier has no dark mode) |
| 1.4.4 Resize text (AA) | Supports | Supports | Relative units throughout. 200% zoom is the 640-pixel case, inside the 320-pixel reflow test. |
| 1.4.5 Images of text (AA) | Supports | Supports | The only image of text is the PDF preview. Showing the lab's document as issued is its purpose (the essential exception), and the text is in the download. |
| 1.4.10 Reflow (AA) | Supports | Supports | No sideways scroll at 320 CSS pixels on any page. Wide data tables scroll inside themselves, which the criterion allows. Covered by the browser tests. |
| 1.4.11 Non-text contrast (AA) | Supports | Supports | Field borders are about 7.5:1. The focus ring is at least 5.3:1 against every verifier background. |
| 1.4.12 Text spacing (AA) | Supports | Supports | Verifier: the browser test applies the override and finds nothing clipped or pushed sideways. Console: no fixed heights in its styles. |
| 1.4.13 Content on hover or focus (AA) | Supports | Supports | No custom tooltips; the browser's `title` tooltip is outside the criterion |
| 2.1.1 Keyboard (A) | Supports | Supports | Native controls only, and no click handler on a non-interactive element. The verifier's whole check is done by keyboard in a browser test. A dropped file has the file field as its keyboard alternative. |
| 2.1.2 No keyboard trap (A) | Supports | Supports | The console's dialogs are native modal dialogs. The sign-in-again dialog keeps the user until they sign in or choose "Sign out instead". |
| 2.1.4 Character key shortcuts (A) | Not applicable | Not applicable | None |
| 2.2.1 Timing adjustable (A) | Not applicable | Supports | A console session ends 12 hours after sign-in, for security (spec 9.1, `sessionHours`). Five minutes before, an alert dialog says how long is left and offers "Stay signed in", which extends the session after a fresh second-factor check, up to 24 hours in all (`sessionMaxHours`); at that limit it says so. Signing in again over the page keeps unsaved work (the technique of 2.2.5, AAA). Covered by a browser test (the warning, its focus, the code prompt, signing out); not yet checked with a screen reader; see [Open](#open). |
| 2.2.2 Pause, stop, hide (A) | Not applicable | Supports | Nothing moves or blinks. The lab settings page polls only while it waits for a transaction the user sent, and stops when the transaction is recorded. |
| 2.3.1 Three flashes (A) | Supports | Supports | Nothing flashes |
| 2.4.1 Bypass blocks (A) | Supports | Supports | A skip link and a `main` landmark in both apps |
| 2.4.2 Page titled (A) | Supports | Supports | Each page's own title. In the verifier it follows the language, and on a result page it is the verdict. Covered by the browser tests. |
| 2.4.3 Focus order (A) | Supports | Supports | DOM order; focus on a new page's heading; focus kept when a control is replaced ([focus.ts](../apps/console/src/focus.ts)). Covered by the browser tests. |
| 2.4.4 Link purpose, in context (A) | Supports | Supports | "(look up)" sits beside the licence it looks up. Links that open a new tab say so. |
| 2.4.5 Multiple ways (AA) | Supports | Supports | Verifier: navigation, and a result page is the end of a process (exempt). Console: section navigation, the dashboard's links, and search on every list. |
| 2.4.6 Headings and labels (AA) | Supports | Supports | One first-level heading per page; descriptive labels |
| 2.4.7 Focus visible (AA) | Supports | Supports | A 3-pixel `:focus-visible` ring in both apps, checked at every stop of the keyboard test |
| 2.4.11 Focus not obscured, minimum (AA) | Supports | Supports | No sticky or fixed content over the page |
| 2.5.1 Pointer gestures (A) | Supports | Supports | No path-based or multipoint gestures |
| 2.5.2 Pointer cancellation (A) | Supports | Supports | Native buttons act on release |
| 2.5.3 Label in name (A) | Supports | Supports | Accessible names start with the visible words, the copy button included |
| 2.5.4 Motion actuation (A) | Not applicable | Not applicable | None |
| 2.5.7 Dragging movements (AA) | Supports | Not applicable | Dropping a file on the verifier has the file field as its alternative |
| 2.5.8 Target size, minimum (AA) | Supports | Supports | axe's `target-size` rule on every page; the smallest console buttons are about 31 pixels tall |
| 3.1.1 Language of page (A) | Supports | Supports | `lang` follows the reader's language in the verifier; the console is English |
| 3.1.2 Language of parts (AA) | Partially supports | Supports | The language switch is marked in the other language. A COA's own text (product names, a correction's reason) is shown as the lab wrote it, and the record does not say its language, so it cannot be marked. Product names are mostly brand names. |
| 3.2.1 On focus (A) | Supports | Supports | Nothing changes on focus |
| 3.2.2 On input (A) | Supports | Supports | Choosing a file starts its check, which is what the field says it does. Nothing else acts on input. |
| 3.2.3 Consistent navigation (AA) | Supports | Supports | The same header and navigation on every page |
| 3.2.4 Consistent identification (AA) | Supports | Supports | One name per function across pages |
| 3.2.6 Consistent help (A) | Supports | Not applicable | Verifier: "What this proves" is in the same place on every page. The console offers no help mechanism yet. |
| 3.3.1 Error identification (A) | Supports | Supports | Errors in words, tied to their fields, and announced |
| 3.3.2 Labels or instructions (A) | Supports | Supports | Every field labelled, with hints where a format matters |
| 3.3.3 Error suggestion (AA) | Supports | Supports | Messages say what to change, and the checks list leads to the field |
| 3.3.4 Error prevention, legal, financial, data (AA) | Not applicable | Supports | Approving, correcting, withdrawing, and changing settings need a fresh code (spec 9.1). Correcting and withdrawing are a form with a reason before anything happens. Revoking an API key is asked twice. Declaring a key lost needs its ID typed. |
| 3.3.7 Redundant entry (A) | Not applicable | Supports | A COA draft starts from its intake, and a correction from the COA it corrects. Signing in again fills in the organization. |
| 3.3.8 Accessible authentication, minimum (AA) | Not applicable | Supports | Password managers and pasting work, and the code field takes the authenticator's code with `one-time-code`. Nothing asks the user to solve or recall anything else. |
| 4.1.2 Name, role, value (A) | Supports | Supports | Native elements; `aria-expanded`, `aria-current`, `aria-invalid` where they apply; checked by axe |
| 4.1.3 Status messages (AA) | Supports | Supports | Status regions for the verdict, warnings, list counts, saves, uploads, copies, and chain confirmations |

## Open

- **2.2.1 in the console.** The warning and "Stay signed in" have a browser test ([console-session-warning.spec.ts](../tests/e2e/specs/console-session-warning.spec.ts): the dialog opens five minutes before the end, takes focus, ignores Escape, extends the session, asks for a code when the last check is old, and signs out). A screen-reader pass over the dialog (does the alert dialog read, and does focus return?) is still to do.
- **3.1.2 in the verifier.** A COA record can now say the language of the lab's own text (`report.language`, spec 6.2.1), and the verifier marks the product name, batch number, and correction reason with it. Records issued without it, and the lab's other text (the lab's name, signatories), carry no tag; a lab that writes in Spanish should set it, and the console has the field. The issuer document has no such member yet.- **Separators in the batch timeline.** The "·" between a record's kind, purpose, and status may be read aloud as "dot" by some screen readers. This is cosmetic; a screen reader test will tell.
- **The console is in English only.** Spec 9.4 asks for Spanish in the verifier only.

## Before launch

- **[OWNER] Spanish review by a fluent speaker.** [spanish-review.md](spanish-review.md) has every string in both languages and the questions to settle. It is generated from the strings, and the verifier's tests fail if it is out of date. Four grammar and consistency fixes were made before the review: the subjunctive in two "does not prove" sentences, *la blockchain* used consistently, a redundant plural removed, and gender agreement for a sample in the batch history.
- **A screen reader pass.** About an hour, by anyone, preferably by someone who uses one daily:
  - NVDA (free) with Chrome on Windows, and VoiceOver with Safari on an iPhone.
  - In the verifier: open a COA's link and listen for the verdict. Move by headings through the result, and open the technical details. Switch to Spanish. Check a file from the home page.
  - In the console: sign in, record an intake, start a COA, save it with errors and follow the checks list to a field, and correct a COA.
  - Note anything confusing. A professional audit with users of assistive technology is the stronger version, and worth it before selling to a state agency (spec 14.1), which will ask for a conformance report: the table above is most of one.
- **Keep it so.** The axe scan and the tests above run on every change, in CI. A new page gets the scan by being visited in a browser test. A new form gets focus keeping from [focus.ts](../apps/console/src/focus.ts) without doing anything.
