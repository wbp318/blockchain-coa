# The qualification run

How a lab shows that the system, as deployed for it, does what its requirements say ([requirements.md](requirements.md)): an operational qualification the lab runs itself, on its own deployment, which writes a dated report for the lab to review, sign, and keep. ISO/IEC 17025:2017, 7.11.2 asks a lab to validate the systems in its reporting path before use; this is the part of that validation done where the system runs. The automated tests in the validation pack show the software meets the requirements; this shows that the lab's deployment does.

The run is `coa-agent qualify`, a command of the lab agent ([apps/agent/README.md](../../apps/agent/README.md)), one executable that needs nothing else installed. [SOP-01](procedures/SOP-01-validation-and-change-control.md) says when to run it: before first use, after a release whose change log entry asks for it ([CHANGELOG.md](../../CHANGELOG.md)), and after a change to the lab's deployment.

## What it does to the lab's records

It makes real records on the public chain, under the lab's issuer, as any COA would: an intake, a COA, a correction of it, and a withdrawal. Each has the purpose QA, and its lab sample ID, report number, tracking ID, and PDF all say it is a qualification run (`QUAL-` and the date and time). The PDF says on its face that it is not a certificate of analysis. The COA is withdrawn at the end, even when a step before has failed, so no test COA is left that verifies as current.

These records stay on the chain, as every record does, and count in what anyone can read from it about the lab: one more QA sample and two more QA reports for each run. They appear in the console's lists and the audit log like any other. They cost a few cents of the gas balance on Base.

## What it needs

- `coa-agent.exe` from the release being qualified. Check its SHA-256 against the release notes before running it.
- A member of staff with the receiver, publisher, approver, and auditor roles and a second factor set up. A dedicated account for qualification, disabled between runs, keeps these roles away from day-to-day users ([SOP-02](procedures/SOP-02-user-access.md)).
- The authenticator app for that account: the run asks for a code when it signs in, and again if an approval comes more than five minutes after the last code.
- The console's address, and the organization ID used to sign in.
- Two chain endpoints (RPC) for the records chain, from two providers the lab chooses, neither of them the operator. The checks read the chain through both and stop if they disagree. Without `--rpc` the run uses the endpoints the deployment suggests, which is weaker evidence: it then checks the deployment against endpoints the deployment chose. The report says which were used.
- The verifier build hash from the release notes, given with `--verifier-hash`, so the run can show the deployed verifier is the release's.
- About five minutes, mostly waiting for records to reach the chain.

## Running it

In PowerShell, from the folder where the report should go:

```
.\coa-agent.exe qualify --api https://console.example-lab.com --organization example-lab `
  --email qa@example-lab.com --name "Jane Doe" --title "Quality Manager" `
  --rpc https://base.provider-one.example/KEY --rpc https://base.provider-two.example/KEY `
  --verifier-hash <the verifier build hash in the release notes>
```

It asks for the password (or reads `COA_QUALIFY_PASSWORD`) and for codes from the authenticator, prints each step as it goes, and writes two files: `qualification-QUAL-<date>-<time>.md`, the report for people, and `.json`, the record of the run, which the report names by its SHA-256. It exits 0 when every step passed and 1 otherwise. `--jurisdiction` gives the tracking ID's jurisdiction when neither the lab's profile nor its licences name one; `--out` writes the report elsewhere; `--record-timeout` changes how long it waits for a record to reach the chain (default 600 seconds).

## The steps

Each step gives evidence for the requirements named; [requirements.md](requirements.md) names the same steps under each requirement, and `pnpm test` fails if the two disagree. A step that depends on one that failed is reported as not run.

| Step | Title | What it checks | Requirements |
|---|---|---|---|
| Q1 | Sign-in and access | Signs in with the password and a second-factor code. The API refuses a request with no session, and one made before the second factor is confirmed; it refuses a change sent without the console's header. The user has the receiver, publisher, approver, and auditor roles. | UR-28 |
| Q2 | The lab's identity | Reserves the test COA's link, which names the verification host. coa-verify's issuer check passes: the issuer document on that host is the one whose hash the lab's issuer has on the chain. The deployment's chain, registry, and issuer are those the document names. | UR-14 |
| Q3 | Intake | Records a test sample, purpose QA, under a tracking ID used by this run alone, and waits until it is recorded on the chain. | UR-01 |
| Q4 | COA | Uploads a PDF that prints the reserved link, with data the lab's profile accepts, naming the intake; submits it; approves it with a fresh second factor; and times it until it is recorded on the chain. Until then the verdict must be PENDING. Over 60 seconds is a warning. | UR-02, UR-08, UR-17 |
| Q5 | Verify by link | coa-verify on the verification link, reading the chain from the endpoints given, which must agree: VALID, no check failed, and the batch history holds this run's intake and COA. | UR-14, UR-18, UR-19, UR-20 |
| Q6 | Verify a file | coa-verify on the PDF alone finds it on the chain and runs every check: VALID. The same PDF with one byte changed is NOT_FOUND. | UR-15, UR-16 |
| Q7 | The public verifier | The verification link opens the verifier with a Content Security Policy that allows no inline script, no-referrer, and noindex, and sets no cookie; its scripts and styles carry Subresource Integrity. Every file of the build is fetched and hashed: each matches the build's manifest, the build hash is recomputed, and it equals the release's published hash when one is given. | UR-21, UR-24 |
| Q8 | Correction | Corrects the COA with a reason (and an authorization where the profile requires one), approves the correction, and waits until it is recorded. The old COA then verifies as VALID_SUPERSEDED and the new one as VALID. | UR-10 |
| Q9 | Withdrawal | Withdraws the current test COA with a reason and waits until it verifies as REVOKED. It runs whenever a test COA was approved, even after an earlier step failed, so that none is left current. | UR-11 |
| Q10 | Audit package | Builds an audit package for the test sample and checks it with coa-verify audit: VALID. | UR-34 |
| Q11 | Audit trail | Reads the audit log since the run began: each action of the run is there, by this user, in order; the service reports the whole hash chain intact; and every entry read is re-hashed here and linked to the one before. | UR-32, UR-33 |

The checks in Q2, Q5, Q6, and Q10 are `coa-verify`'s own, the same code an auditor runs, reading the chain directly: they do not take the lab's servers' word for anything they can check on the chain.

## Checks a person makes

Some things only a person can judge. Make these checks after the run, and record each result on the report, under deviations, as done or not:

| Check | What to do | Expect |
|---|---|---|
| M1 | Print the QR artwork of the run's correction from the console (**COAs**, the COA, **QR artwork**) and scan it with a phone. | The verifier opens on the phone and shows the COA as withdrawn, with the reason, in words as well as colour. |
| M2 | Open the original test COA's link. | It shows that the COA was replaced, with a link to the correction. |
| M3 | In the console, open the run's intake and both COAs, and the **Audit** page. | The states match the report; the audit log's hash chain is shown intact. |
| M4 | Look at the dashboard. | No alert was raised by the run. A low-balance or other alert already standing is assessed on its own. |
| M5 | Only if the lab uses the lab agent for raw data: notarize a test folder ([SOP-06](procedures/SOP-06-raw-data-evidence-and-lab-agent.md)) and wait for the next evidence batch. | Its leaf appears on the **Evidence** page, recorded on the chain. |

## Reading the report

The outcome is **PASS** only when every step passed. Then:

- **A step that failed** is a deviation ([SOP-01](procedures/SOP-01-validation-and-change-control.md)). The report says what was expected and what happened. Find and fix the cause, record both, and run the whole qualification again; do not use the system for COAs until a run passes.
- **A warning** does not fail the run, but each needs a decision recorded on the report. Recording over 60 seconds once is not a failure of the target (95% within 60 seconds), but repeated slowness is a matter for the operator. A check's warning, such as a record not yet final, is explained in the verifier's technical details. A missing `--verifier-hash` means the build hash in the report must be compared with the release notes by hand.
- **The records made** are listed with their IDs and record hashes, so an auditor can find them on the chain and in the audit log.

Sign the report's review and approval section, and keep the report, its JSON, and any deviation records with the lab's validation records for the retention period ([SOP-01](procedures/SOP-01-validation-and-change-control.md)).

## How the run is itself tested

Every CI build runs the qualification against the whole system on a local chain ([tests/e2e/qualify.test.ts](../../tests/e2e/qualify.test.ts)), and every step must pass. That run's report is in the validation pack as a sample of what a lab's run produces. On a local chain the run uses one chain endpoint and plain HTTP, which `--dev` allows; a lab's run never needs it.
